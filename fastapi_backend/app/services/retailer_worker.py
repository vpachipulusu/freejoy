import asyncio
from collections import Counter
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from urllib.parse import urlsplit

from sqlalchemy import text

from app.core.retailer_sources import (
    RETAILERS,
    CollectionFailure,
    SourcePage,
    collect_retailer_page,
)
from app.models.platform.retailer_run import RetailerImportRun, RetailerImportSetting
from app.services.retailer_catalogue import (
    Candidate,
    CatalogueResult,
    ValidationEvidence,
    ValidationSnapshot,
    apply_discovery,
    apply_validation,
    snapshot_validation,
)
from app.services.retailer_runs import (
    Claim,
    RetailerRunService,
    approved_selection,
    result_status,
)

VALIDATION_BATCH = 30
PAGE_TIMEOUT = 12
RUN_TIMEOUT = 480
MAX_OBSERVATIONS = 100


@dataclass(frozen=True)
class PageEvidence:
    candidates: tuple[Candidate, ...] = ()
    validations: tuple[ValidationEvidence, ...] = ()
    skipped: int = 0


@dataclass(frozen=True)
class CollectedPage:
    retailer_id: str
    page_id: str
    url: str
    observed_at: datetime
    evidence: PageEvidence


type Collector = Callable[[str, str], Awaitable[CollectedPage | CollectionFailure]]


async def isolated_collection(
    retailer_id: str, page_id: str
) -> CollectedPage | CollectionFailure:
    result = await collect_retailer_page(retailer_id, page_id)
    # The catalogue process must never parse a raw response.
    return (
        result
        if isinstance(result, CollectionFailure)
        else CollectionFailure("isolation_unavailable")
    )


@dataclass(frozen=True)
class Work:
    settings_id: str
    settings_version: int
    pages: tuple[SourcePage, ...]
    snapshots: tuple[ValidationSnapshot, ...]


class RetailerWorker:
    def __init__(
        self,
        service: RetailerRunService,
        *,
        collect: Collector = isolated_collection,
    ) -> None:
        self.service, self.collect = service, collect

    async def _lock_run(
        self, claim: Claim, *, lock_grant: bool = False
    ) -> RetailerImportRun | None:
        now = self.service.clock()
        run = await self.service.store.lock_claim(claim.id, claim.attempt, now)
        if run is not None and not await self.service.authorized(run, lock=lock_grant):
            run.status = "partial" if run.results else "failed"
            run.reason = "authorization_revoked"
            run.finished_at = now
            run.lease_until = None
            return None
        return run

    async def _setting(
        self, retailer_id: str, *, lock: bool = False
    ) -> RetailerImportSetting | None:
        row = await self.service.store.setting(retailer_id, lock=lock)
        if (
            row
            and row.enabled
            and row.page_ids
            and approved_selection(retailer_id, row.page_ids)
        ):
            return row
        return None

    async def _prepare(self, claim: Claim, retailer_id: str) -> Work | None:
        session = self.service.session
        async with session.begin():
            run = await self._lock_run(claim)
            if run is None or retailer_id in run.results:
                return None
            row = await self._setting(retailer_id)
            if row is None:
                run.results = {
                    **run.results,
                    retailer_id: _result("skipped", "retailer_paused_or_unapproved"),
                }
                return None
            snapshots = (
                await snapshot_validation(
                    session,
                    row.id,
                    after_id=row.validation_cursor,
                    limit=VALIDATION_BATCH + 1,
                )
                if claim.mode == "validate_published"
                else []
            )
            pages = tuple(RETAILERS[retailer_id].pages[key] for key in row.page_ids)
            if claim.mode == "validate_published":
                start = next(
                    (
                        i
                        for i, page in enumerate(pages)
                        if page.id == row.validation_next_page
                    ),
                    0,
                )
                pages = pages[start:] + pages[:start]
            return Work(
                row.id,
                row.version,
                pages,
                tuple(snapshots),
            )

    async def _still_enabled(self, claim: Claim, retailer_id: str, work: Work) -> bool:
        async with self.service.session.begin():
            run = await self._lock_run(claim)
            setting = await self._setting(retailer_id) if run is not None else None
            return setting is not None and setting.version == work.settings_version

    async def _collect(self, retailer_id: str, page: SourcePage) -> PageEvidence | str:
        try:
            async with asyncio.timeout(PAGE_TIMEOUT):
                raw = await self.collect(retailer_id, page.id)
        except TimeoutError:
            return "timeout"
        if isinstance(raw, CollectionFailure):
            return raw.reason
        now = self.service.clock()
        if (
            (raw.retailer_id, raw.page_id, raw.url) != (retailer_id, page.id, page.url)
            or raw.observed_at.tzinfo is None
            or not now - timedelta(seconds=PAGE_TIMEOUT * 2) <= raw.observed_at <= now
        ):
            return "invalid_observation"
        evidence = raw.evidence
        if len(evidence.candidates) + len(evidence.validations) > MAX_OBSERVATIONS:
            return "parser_output_limit"
        host = urlsplit(page.url).hostname
        return PageEvidence(
            candidates=tuple(
                item for item in evidence.candidates if _owned(item.source_url, host)
            ),
            validations=tuple(
                item for item in evidence.validations if _owned(item.source_url, host)
            ),
            skipped=evidence.skipped
            + sum(not _owned(item.source_url, host) for item in evidence.candidates),
        )

    async def _apply(
        self,
        claim: Claim,
        retailer_id: str,
        work: Work,
        evidence: Mapping[str, PageEvidence],
        errors: Counter[str],
        attempted_pages: set[str],
    ) -> None:
        session = self.service.session
        async with session.begin():
            run = await self._lock_run(claim, lock_grant=True)
            if run is None:
                return
            await session.execute(text("SET LOCAL statement_timeout = '15s'"))
            row = await self._setting(retailer_id, lock=True)
            if row is None or row.version != work.settings_version:
                run.results = {
                    **run.results,
                    retailer_id: _result("skipped", "retailer_setting_changed"),
                }
                return
            now = self.service.clock()
            if claim.mode == "discover":
                counts = CatalogueResult(
                    skipped=sum(page.skipped for page in evidence.values())
                )
                for key, page in evidence.items():
                    counts += await apply_discovery(
                        session,
                        row.id,
                        key,
                        page.candidates,
                        dry_run=claim.dry_run,
                        now=now,
                        registry_id=retailer_id,
                    )
            else:
                counts = await self._validate(
                    claim, row, work, evidence, attempted_pages, now
                )
            counts_dict = asdict(counts)
            counts_dict.update({f"pages_{key}": count for key, count in errors.items()})
            if errors:
                status = "partial" if evidence else "failed"
                reason = next(iter(errors)) if len(errors) == 1 else "collection_failed"
            else:
                status, reason = "succeeded", None
            run.results = {
                **run.results,
                retailer_id: _result(status, reason, counts_dict),
            }

    async def _validate(
        self,
        claim: Claim,
        row: RetailerImportSetting,
        work: Work,
        evidence: Mapping[str, PageEvidence],
        attempted_pages: set[str],
        now: datetime,
    ) -> CatalogueResult:
        counts = CatalogueResult()
        batch = work.snapshots[:VALIDATION_BATCH]
        for snapshot in batch:
            if snapshot.adapter_key not in row.page_ids:
                counts += CatalogueResult(skipped=1)
                continue
            if snapshot.adapter_key not in attempted_pages:
                counts += CatalogueResult(not_checked=1)
                continue
            page = evidence.get(snapshot.adapter_key)
            matches = (
                [
                    item
                    for item in page.validations
                    if item.source_key == snapshot.source_key
                ]
                if page is not None
                else []
            )
            statement = (
                matches[0]
                if len(matches) == 1
                else ValidationEvidence(
                    "inconclusive", snapshot.source_key, snapshot.source_url
                )
            )
            counts += await apply_validation(
                self.service.session,
                snapshot,
                statement,
                now=now,
                dry_run=claim.dry_run,
            )
        if not claim.dry_run:
            row.validation_cursor = (
                batch[-1].id if len(work.snapshots) > VALIDATION_BATCH else None
            )
            first_attempt = next(
                (i for i, page in enumerate(work.pages) if page.id in attempted_pages),
                None,
            )
            if first_attempt is not None:
                row.validation_next_page = work.pages[
                    (first_attempt + 1) % len(work.pages)
                ].id
        return counts

    async def _process(self, claim: Claim, retailer_id: str) -> None:
        work = await self._prepare(claim, retailer_id)
        if work is None:
            return
        evidence: dict[str, PageEvidence] = {}
        errors: Counter[str] = Counter()
        attempted: set[str] = set()
        required = (
            {entry.adapter_key for entry in work.snapshots[:VALIDATION_BATCH]}
            if claim.mode == "validate_published"
            else {page.id for page in work.pages}
        )
        for page in work.pages:
            if page.id not in required:
                continue
            if not await self._still_enabled(claim, retailer_id, work):
                break
            attempted.add(page.id)
            collected = await self._collect(retailer_id, page)
            if isinstance(collected, str):
                errors[collected] += 1
                # With no trusted result, do not send further requests to this retailer.
                break
            evidence[page.id] = collected
        await self._apply(claim, retailer_id, work, evidence, errors, attempted)

    async def process(self, claim: Claim) -> str | None:
        deadline = False
        try:
            async with asyncio.timeout(RUN_TIMEOUT):
                for retailer_id in claim.retailer_ids:
                    await self._process(claim, retailer_id)
        except TimeoutError:
            deadline = True
        async with self.service.session.begin():
            run = await self._lock_run(claim)
            if run is None:
                return None
            pending = set(claim.retailer_ids) - run.results.keys()
            if pending:
                run.results = {
                    **run.results,
                    **{
                        key: _result("failed", "run_deadline")
                        for key in sorted(pending)
                    },
                }
            run.status = result_status(
                [entry["status"] for entry in run.results.values()]
            )
            run.reason = (
                "run_deadline"
                if deadline
                else "no_enabled_retailers"
                if not run.results
                else None
            )
            run.finished_at = self.service.clock()
            run.lease_until = None
            return run.status


def _owned(url: str, host: str | None) -> bool:
    try:
        parsed = urlsplit(url)
        return (
            host is not None
            and parsed.scheme == "https"
            and parsed.netloc == host
            and not parsed.query
            and not parsed.fragment
        )
    except ValueError:
        return False


def _result(
    status: str,
    reason: str | None = None,
    counts: dict[str, int] | None = None,
) -> dict[str, object]:
    return {"status": status, "reason": reason, "counts": counts or {}}
