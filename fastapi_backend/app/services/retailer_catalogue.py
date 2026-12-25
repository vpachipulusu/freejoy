"""Apply structured retailer observations; no network, commits, or reachability semantics."""

import hashlib
import json
import re
import unicodedata
from collections import Counter
from collections.abc import Collection, Mapping, Sequence
from dataclasses import asdict, dataclass, fields
from datetime import UTC, date, datetime
from typing import Literal, Protocol
from urllib.parse import urlsplit, urlunsplit

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.catalogue_urls import InvalidUrl, validate_https_url
from app.core.ids import new_id
from app.core.offer_content import IMAGE_ALT, IMAGE_LABEL_LENGTH, IMAGE_TINT
from app.core.slugs import InvalidSlug, slugify
from app.models.platform.offer import (
    CommercialBasis,
    Offer,
    OfferStatus,
    OfferType,
    PostageKind,
)
from app.models.platform.product_launch import LaunchStage, LaunchStatus, ProductLaunch
from app.models.platform.retailer_provenance import RetailerProvenance, ValidationStatus
from app.repositories.audit import AuditRepository
from app.repositories.retailer_catalogue import (
    CatalogueTarget,
    RetailerCatalogueRepository,
)
from app.services.audit import AuditService
from app.services.offer_expiry import AUDIT_ACTION, AUDIT_RESOURCE, SystemAuditor
from app.services.offer_lifecycle import OfferAction, next_status

INCONCLUSIVE_REVIEW_THRESHOLD = 3
SOURCE = "retailer_catalogue.validate"
CONTRADICTION_REASON = "retailer_source_contradiction"
_SOURCE_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}")


@dataclass(frozen=True)
class ApprovedMapping:
    merchant_id: str
    commercial_basis: CommercialBasis
    category_id: str


# Source approval, a commercial basis, and catalogue references must be reviewed explicitly.
APPROVED_MAPPINGS: Mapping[tuple[str, str], ApprovedMapping] = {}


@dataclass(frozen=True)
class OfferEvidence:
    source_key: str
    source_url: str
    title: str
    summary: str
    offer_type: OfferType
    end_at: datetime | None = None
    eligibility: str = ""
    availability: str = ""
    requires_card: bool | None = None
    subscription_terms: str | None = None


@dataclass(frozen=True)
class LaunchEvidence:
    source_key: str
    source_url: str
    title: str
    tagline: str
    launch_stage: LaunchStage
    launch_date: date


type Candidate = OfferEvidence | LaunchEvidence
type ValidationOutcome = Literal["active", "changed", "ended", "inconclusive"]


@dataclass(frozen=True)
class ValidationEvidence:
    outcome: ValidationOutcome
    source_key: str
    source_url: str
    candidate: Candidate | None = None


@dataclass(frozen=True)
class ValidationSnapshot:
    id: str
    retailer_id: str
    adapter_key: str
    source_key: str
    source_url: str
    target_id: str
    provenance_token: str
    content_token: str


@dataclass(frozen=True)
class CatalogueResult:
    created: int = 0
    matched: int = 0
    ambiguous: int = 0
    active: int = 0
    changed: int = 0
    inconclusive: int = 0
    flagged: int = 0
    expired: int = 0
    skipped: int = 0
    stale: int = 0
    not_checked: int = 0

    def __add__(self, other: "CatalogueResult") -> "CatalogueResult":
        return CatalogueResult(
            **{
                field.name: getattr(self, field.name) + getattr(other, field.name)
                for field in fields(self)
            }
        )


class CatalogueStore(Protocol):
    async def find_provenance(
        self, retailer_id: str, adapter_key: str, source_key: str
    ) -> RetailerProvenance | None: ...
    async def get_provenance(
        self, provenance_id: str, *, lock: bool = False
    ) -> RetailerProvenance | None: ...
    async def find_matches(
        self, merchant_id: str, urls: Collection[str]
    ) -> list[CatalogueTarget]: ...
    async def lock_match(self, target: CatalogueTarget) -> None: ...
    async def get_target(
        self, row: RetailerProvenance, *, lock: bool = False
    ) -> CatalogueTarget | None: ...
    async def content_token(self, target: CatalogueTarget) -> str: ...
    async def valid_references(self, merchant_id: str, category_id: str) -> bool: ...
    async def insert_target(self, target: CatalogueTarget) -> None: ...
    async def insert_provenance(self, row: RetailerProvenance) -> None: ...


def _url(raw: str | None) -> str | None:
    try:
        parts = urlsplit(validate_https_url(raw))
    except InvalidUrl:
        return None
    return urlunsplit(
        ("https", parts.hostname or "", parts.path or "/", parts.query, parts.fragment)
    )


def _exact_url_variants(url: str) -> set[str]:
    parts = urlsplit(url)
    paths = (parts.path, "") if parts.path == "/" else (parts.path,)
    return {
        urlunsplit(("https", authority, path, parts.query, parts.fragment))
        for authority in (parts.netloc, f"{parts.netloc}:443")
        for path in paths
    }


def _hash(value: object) -> str:
    data = json.dumps(value, separators=(",", ":"), sort_keys=True, default=str)
    return hashlib.sha256(data.encode()).hexdigest()


def _text_clean(value: str | None, limit: int, *, mandatory: bool = False) -> bool:
    if value is None:
        return not mandatory
    return (
        len(value) <= limit
        and (not mandatory or bool(value.strip()))
        and not any(unicodedata.category(char) in {"Cc", "Cs"} for char in value)
    )


def _prepare(item: Candidate) -> tuple[str, str] | None:
    url = _url(item.source_url)
    if (
        url is None
        or not _SOURCE_KEY.fullmatch(item.source_key)
        or not _text_clean(item.title, 200, mandatory=True)
    ):
        return None
    data = asdict(item)
    if isinstance(item, OfferEvidence):
        if (
            not isinstance(item.offer_type, OfferType)
            or not _text_clean(item.summary, 400, mandatory=True)
            or not _text_clean(item.eligibility, 500)
            or not _text_clean(item.availability, 500)
            or not _text_clean(item.subscription_terms, 1000)
            or (item.offer_type == OfferType.FREE_TRIAL and item.requires_card is None)
        ):
            return None
        if item.end_at is not None:
            if item.end_at.utcoffset() is None:
                return None
            data["end_at"] = item.end_at.astimezone(UTC).isoformat()
    elif (
        not isinstance(item.launch_stage, LaunchStage)
        or type(item.launch_date) is not date
        or not _text_clean(item.tagline, 400, mandatory=True)
    ):
        return None
    data["source_url"] = url
    return url, _hash([type(item).__name__, data])


def _target_url(target: CatalogueTarget) -> str | None:
    return _url(target.source_url if isinstance(target, Offer) else target.cta_url)


def _identity_matches(item: Candidate, target: CatalogueTarget) -> bool:
    def title(value: str) -> str:
        return " ".join(unicodedata.normalize("NFKC", value).casefold().split())

    if title(item.title) != title(target.title):
        return False
    if isinstance(item, OfferEvidence) and isinstance(target, Offer):
        return target.offer_type == item.offer_type and (
            target.source_url is None or _target_url(target) == _url(item.source_url)
        )
    return (
        isinstance(item, LaunchEvidence)
        and isinstance(target, ProductLaunch)
        and target.launch_date == item.launch_date
    )


def _offer_terms_hash(offer: Offer) -> str:
    return _hash(
        [
            offer.title,
            offer.summary,
            offer.description,
            offer.offer_type,
            offer.merchant_id,
            offer.commercial_basis,
            offer.source_url,
            offer.postage_kind,
            offer.postage_amount_minor,
            offer.postage_currency,
            offer.requires_card,
            offer.subscription_terms,
            offer.eligibility,
            offer.availability,
            offer.steps,
            offer.start_at.astimezone(UTC) if offer.start_at else None,
            offer.end_at.astimezone(UTC) if offer.end_at else None,
        ]
    )


def _row_token(row: RetailerProvenance) -> str:
    return _hash([getattr(row, column.key) for column in row.__table__.columns])


async def make_snapshot(
    store: CatalogueStore, row: RetailerProvenance, target: CatalogueTarget
) -> ValidationSnapshot:
    return ValidationSnapshot(
        row.id,
        row.retailer_id,
        row.adapter_key,
        row.source_key,
        row.source_url,
        target.id,
        _row_token(row),
        await store.content_token(target),
    )


def _draft(item: Candidate, url: str, mapping: ApprovedMapping) -> CatalogueTarget:
    target_id = new_id()
    try:
        title_slug = slugify(item.title, 52)
    except InvalidSlug:
        title_slug = "retailer"
    slug = f"{title_slug}-{target_id}"
    if isinstance(item, OfferEvidence):
        return Offer(
            id=target_id,
            title=item.title,
            slug=slug,
            summary=item.summary,
            category_id=mapping.category_id,
            merchant_id=mapping.merchant_id,
            offer_type=item.offer_type,
            commercial_basis=mapping.commercial_basis,
            status=OfferStatus.DRAFT,
            image_tint=IMAGE_TINT,
            image_label=item.title[:IMAGE_LABEL_LENGTH],
            image_alt=IMAGE_ALT,
            source_url=url,
            postage_kind=PostageKind.CHECK_TERMS,
            requires_card=bool(item.requires_card),
            subscription_terms=item.subscription_terms,
            eligibility=item.eligibility,
            availability=item.availability,
            end_at=item.end_at,
        )
    return ProductLaunch(
        id=target_id,
        title=item.title,
        slug=slug,
        tagline=item.tagline,
        merchant_id=mapping.merchant_id,
        category_id=mapping.category_id,
        launch_stage=item.launch_stage,
        launch_date=item.launch_date,
        cta_url=url,
        commercial_basis=mapping.commercial_basis,
        status=LaunchStatus.DRAFT,
    )


class CatalogueService:
    def __init__(
        self,
        store: CatalogueStore,
        auditor: SystemAuditor,
        mappings: Mapping[tuple[str, str], ApprovedMapping] = APPROVED_MAPPINGS,
    ) -> None:
        self.store, self.auditor, self.mappings = store, auditor, mappings

    async def apply_discovery(
        self,
        retailer_id: str,
        adapter_key: str,
        items: Sequence[Candidate],
        *,
        registry_id: str | None = None,
        dry_run: bool = False,
        now: datetime,
    ) -> CatalogueResult:
        mapping = self.mappings.get((registry_id or retailer_id, adapter_key))
        if (
            mapping is None
            or mapping.category_id is None
            or not await self.store.valid_references(
                mapping.merchant_id, mapping.category_id
            )
        ):
            return CatalogueResult(skipped=len(items))

        prepared: dict[str, dict[str, tuple[Candidate, str]]] = {}
        result = CatalogueResult()
        for item in items:
            entry = _prepare(item)
            if entry is None:
                result += CatalogueResult(skipped=1)
                continue
            url, digest = entry
            prepared.setdefault(item.source_key, {})[digest] = item, url
        url_counts = Counter(
            url
            for entries in prepared.values()
            for url in {url for _, url in entries.values()}
        )
        for source_key, entries in prepared.items():
            digest, (item, url) = next(iter(entries.items()))
            row = await self.store.find_provenance(retailer_id, adapter_key, source_key)
            if len(entries) > 1 or url_counts[url] > 1:
                if row is not None:
                    await self._observe_discovery(
                        row, now, status="ambiguous", dry_run=dry_run
                    )
                result += CatalogueResult(ambiguous=1)
            elif row is not None and (
                row.managed or row.validation_status != "ambiguous"
            ):
                same = (
                    row.evidence_hash == digest
                    and row.merchant_id == mapping.merchant_id
                )
                result += await self._observe_discovery(
                    row, now, status="active" if same else "changed", dry_run=dry_run
                )
            else:
                result += await self._reconcile(
                    retailer_id,
                    adapter_key,
                    item,
                    url,
                    digest,
                    mapping,
                    row,
                    dry_run,
                    now,
                )
        return result

    async def _observe_discovery(
        self,
        row: RetailerProvenance,
        now: datetime,
        *,
        status: ValidationStatus,
        dry_run: bool,
    ) -> CatalogueResult:
        # All changes to managed provenance use the target lock first, including discoveries.
        await self.store.get_target(row, lock=True)
        locked = await self.store.get_provenance(row.id, lock=True)
        if locked is None:
            return CatalogueResult(stale=1)
        contradiction = locked.contradictory or status != "active"
        if not dry_run:
            locked.last_seen_at = now
            locked.validation_status = status
            locked.needs_review = locked.contradictory = contradiction
            locked.inconclusive_count = 0
        return (
            CatalogueResult(matched=1, flagged=int(contradiction))
            if status == "active"
            else CatalogueResult(changed=1, flagged=1)
        )

    async def _reconcile(
        self,
        retailer_id: str,
        adapter_key: str,
        item: Candidate,
        url: str,
        digest: str,
        mapping: ApprovedMapping,
        pending: RetailerProvenance | None,
        dry_run: bool,
        now: datetime,
    ) -> CatalogueResult:
        matches = await self.store.find_matches(
            mapping.merchant_id, _exact_url_variants(url)
        )
        target = (
            matches[0]
            if len(matches) == 1 and _identity_matches(item, matches[0])
            else None
        )
        ambiguous = target is None and (bool(matches) or pending is not None)
        managed = False
        if ambiguous:
            result = CatalogueResult(ambiguous=1)
        elif target is not None:
            if not dry_run:
                await self.store.lock_match(target)
                current = await self.store.find_matches(
                    mapping.merchant_id, _exact_url_variants(url)
                )
                if (
                    len(current) != 1
                    or not _identity_matches(item, current[0])
                    or current[0].id != target.id
                ):
                    return CatalogueResult(stale=1)
            result = CatalogueResult(matched=1)
        elif (
            isinstance(item, OfferEvidence)
            and item.end_at is not None
            and item.end_at <= now
        ):
            return CatalogueResult(skipped=1)
        else:
            result = CatalogueResult(created=1)
            managed = True
            if not dry_run:
                target = _draft(item, url, mapping)
                await self.store.insert_target(target)
        if not dry_run:
            row = (
                pending
                if pending is not None
                else RetailerProvenance(
                    id=new_id(),
                    retailer_id=retailer_id,
                    adapter_key=adapter_key,
                    source_key=item.source_key,
                    last_checked_at=None,
                )
            )
            row.merchant_id = mapping.merchant_id
            row.source_url = url
            row.evidence_hash = digest
            row.offer_terms_hash = (
                _offer_terms_hash(target)
                if managed and isinstance(target, Offer)
                else None
            )
            row.offer_id = target.id if isinstance(target, Offer) else None
            row.launch_id = target.id if isinstance(target, ProductLaunch) else None
            row.managed = managed
            row.validation_status = "ambiguous" if ambiguous else "active"
            row.needs_review = ambiguous
            row.contradictory = False
            row.inconclusive_count = 0
            row.last_seen_at = now
            if pending is None:
                await self.store.insert_provenance(row)
        return result

    async def apply_validation(
        self,
        snapshot: ValidationSnapshot,
        evidence: ValidationEvidence,
        *,
        now: datetime,
        dry_run: bool = False,
    ) -> CatalogueResult:
        previous = await self.store.get_provenance(snapshot.id)
        if previous is None:
            return CatalogueResult(stale=1)
        target = await self.store.get_target(previous, lock=True)
        row = await self.store.get_provenance(snapshot.id, lock=True)
        if (
            target is None
            or row is None
            or not row.managed
            or await make_snapshot(self.store, row, target) != snapshot
            or target.merchant_id != row.merchant_id
            or _target_url(target) != row.source_url
        ):
            return CatalogueResult(stale=1)
        if row.validation_status == "ambiguous":
            return CatalogueResult(ambiguous=1, flagged=1)

        status = self._evidence_status(row, evidence)
        if (
            status == "ended"
            and isinstance(target, Offer)
            and (row.contradictory or row.offer_terms_hash != _offer_terms_hash(target))
        ):
            status = "changed"
        return await self._record_validation(row, target, status, now, dry_run)

    @staticmethod
    def _evidence_status(
        row: RetailerProvenance, evidence: ValidationEvidence
    ) -> ValidationStatus:
        if (evidence.source_key, _url(evidence.source_url)) != (
            row.source_key,
            row.source_url,
        ):
            return "inconclusive"
        if evidence.outcome != "active":
            return evidence.outcome
        candidate = evidence.candidate
        comparable = _prepare(candidate) if candidate is not None else None
        if (
            candidate is None
            or comparable is None
            or candidate.source_key != row.source_key
            or comparable[0] != row.source_url
        ):
            return "inconclusive"
        return "active" if comparable[1] == row.evidence_hash else "changed"

    async def _record_validation(
        self,
        row: RetailerProvenance,
        target: CatalogueTarget,
        status: ValidationStatus,
        now: datetime,
        dry_run: bool,
    ) -> CatalogueResult:
        count = (
            min(row.inconclusive_count + 1, INCONCLUSIVE_REVIEW_THRESHOLD)
            if (status == "inconclusive")
            else 0
        )
        contradiction = row.contradictory or status in ("changed", "ended")
        needs_review = contradiction or count >= INCONCLUSIVE_REVIEW_THRESHOLD
        expire = (
            status == "ended"
            and isinstance(target, Offer)
            and target.status == OfferStatus.PUBLISHED
        )
        if not dry_run:
            row.last_checked_at = now
            row.validation_status = status
            row.inconclusive_count = count
            row.needs_review = needs_review
            row.contradictory = contradiction
            if status == "active":
                row.last_seen_at = now
            if expire and isinstance(target, Offer):
                target.status = next_status(target.status, OfferAction.EXPIRE)
                await self.auditor.record_system_action(
                    SOURCE,
                    action=AUDIT_ACTION,
                    resource=AUDIT_RESOURCE,
                    resource_id=target.id,
                    before={"status": OfferStatus.PUBLISHED.value},
                    after={"status": target.status.value},
                    details={
                        "reason": "retailer_confirmed_ended",
                        "provenance_id": row.id,
                    },
                )
        return CatalogueResult(
            active=int(status == "active"),
            changed=int(status == "changed"),
            inconclusive=int(status == "inconclusive"),
            flagged=int(needs_review),
            expired=int(expire),
        )


def _service(session: AsyncSession) -> CatalogueService:
    return CatalogueService(
        RetailerCatalogueRepository(session), AuditService(AuditRepository(session))
    )


async def snapshot_validation(
    session: AsyncSession,
    retailer_id: str,
    *,
    after_id: str | None = None,
    limit: int = 50,
) -> list[ValidationSnapshot]:
    store = RetailerCatalogueRepository(session)
    snapshots = []
    for row in await store.validation_rows(retailer_id, after_id, limit):
        target = await store.get_target(row)
        if target is not None:
            snapshots.append(await make_snapshot(store, row, target))
    return snapshots


async def apply_discovery(
    session: AsyncSession,
    retailer_id: str,
    adapter_key: str,
    items: Sequence[Candidate],
    *,
    registry_id: str | None = None,
    dry_run: bool = False,
    now: datetime | None = None,
) -> CatalogueResult:
    return await _service(session).apply_discovery(
        retailer_id,
        adapter_key,
        items,
        registry_id=registry_id,
        dry_run=dry_run,
        now=now or datetime.now(UTC),
    )


async def apply_validation(
    session: AsyncSession,
    snapshot: ValidationSnapshot,
    evidence: ValidationEvidence,
    *,
    now: datetime | None = None,
    dry_run: bool = False,
) -> CatalogueResult:
    return await _service(session).apply_validation(
        snapshot, evidence, dry_run=dry_run, now=now or datetime.now(UTC)
    )
