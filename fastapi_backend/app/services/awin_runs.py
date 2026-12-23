from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import AdminContext, effective_permissions
from app.models.platform.awin_run import (
    AwinCursor,
    AwinImportRun,
    AwinRunStatus,
    AwinSelection,
    AwinSource,
)
from app.repositories.admin import AdminRepository
from app.repositories.awin_runs import AwinRunRepository
from app.services.admin_catalogue_common import AuditRecorder

SOURCES: tuple[AwinSource, ...] = ("offers", "products")
LEASE = timedelta(minutes=14)
MAX_ATTEMPTS = 2
MAX_OUTSTANDING = 3
SYSTEM_ACTOR = "system:awin"


class AwinRequestConflict(Exception):
    """The same operator request key was reused with different options."""


class AwinQueueFull(Exception):
    """The operator already has the maximum number of outstanding runs."""


def sources_for(selection: AwinSelection) -> tuple[AwinSource, ...]:
    return SOURCES if selection == "all" else (selection,)


def result_status(statuses: list[str]) -> AwinRunStatus:
    if statuses and all(status == "succeeded" for status in statuses):
        return "succeeded"
    if any(status in ("succeeded", "partial") for status in statuses):
        return "partial"
    return "failed"


@dataclass(frozen=True)
class Claim:
    id: str
    attempt: int
    exhausted: bool = False


class AwinRunService:
    def __init__(
        self,
        session: AsyncSession,
        auditor: AuditRecorder | None = None,
        *,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.session = session
        self.store = AwinRunRepository(session)
        self.auditor = auditor
        self.clock = clock

    async def enqueue_operator(
        self,
        admin: AdminContext,
        source: AwinSelection,
        dry_run: bool,
        request_key: str | None,
    ) -> tuple[str, AwinRunStatus]:
        key = request_key or str(uuid4())
        await self.store.lock_operator_queue(admin.user_id)
        run = await self.store.request(admin.user_id, key)
        inserted = False
        if run is None:
            if await self.store.outstanding(admin.user_id) >= MAX_OUTSTANDING:
                raise AwinQueueFull
            run, inserted = await self.store.enqueue(
                admin.user_id, key, source, dry_run
            )
        if (run.source, run.dry_run) != (source, dry_run):
            raise AwinRequestConflict
        if inserted:
            assert self.auditor is not None
            await self.auditor.record(
                admin,
                action="admin.awin.enqueue",
                resource="awin_import_runs",
                resource_id=run.id,
                details={"source": source, "dry_run": dry_run},
            )
        result = run.id, run.status
        await self.session.commit()
        return result

    async def daily(self, *, dry_run: bool) -> None:
        await self.store.enqueue(
            SYSTEM_ACTOR, self.clock().date().isoformat(), "all", dry_run
        )
        await self.session.commit()

    async def claim(self) -> Claim | None:
        now = self.clock()
        async with self.session.begin():
            run = await self.store.claim_candidate(now, SYSTEM_ACTOR)
            if run is None:
                return None
            if run.attempts >= MAX_ATTEMPTS:
                self._fail(run, "interrupted")
                return Claim(run.id, run.attempts, exhausted=True)
            run.status = "running"
            run.attempts += 1
            run.started_at = run.started_at or now
            run.lease_until = now + LEASE
            return Claim(run.id, run.attempts)

    async def process(
        self,
        claim: Claim,
        process_source: Callable[
            [AwinImportRun, AwinSource, AwinCursor], Awaitable[dict[str, object]]
        ],
    ) -> AwinRunStatus | None:
        async with self.session.begin():
            run = await self.store.lock_claim(claim.id, claim.attempt, self.clock())
            if run is None:
                return None
            await self.store.bound_execution_statements()
            if run.requested_by != SYSTEM_ACTOR:
                required = (
                    {"offers.write"}
                    if run.dry_run
                    else {"offers.write", "offers.publish"}
                )
                grant = await AdminRepository(self.session).get_grant_by_user_id(
                    run.requested_by
                )
                if grant is None or not required <= effective_permissions(
                    grant.role, grant.permissions
                ):
                    self._fail(run, "authorization_revoked")
                    return run.status
            results: dict[str, dict[str, object]] = {}
            cursors: dict[str, AwinCursor] = {}
            for source in sources_for(run.source):
                cursor = None if run.dry_run else await self.store.cursor(source)
                result = await process_source(run, source, cursor)
                has_checkpoint = "next_cursor" in result
                next_cursor = result.pop("next_cursor", None)
                if (
                    not run.dry_run
                    and has_checkpoint
                    and (
                        next_cursor is None
                        or isinstance(next_cursor, str)
                        or type(next_cursor) is int
                    )
                ):
                    cursors[source] = next_cursor
                results[source] = result
            run.results = results
            run.cursors = cursors
            run.status = result_status(
                [str(result["status"]) for result in results.values()]
            )
            run.finished_at = self.clock()
            run.lease_until = None
            return run.status

    def _fail(self, run: AwinImportRun, reason: str) -> None:
        run.status = "failed"
        run.lease_until = None
        run.finished_at = self.clock()
        run.results = {
            source: {"status": "failed", "reason": reason, "counts": {}}
            for source in sources_for(run.source)
        }
