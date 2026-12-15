"""Import Awin publisher products as drafts and reconcile later source changes safely."""

import asyncio
import logging
from collections.abc import Callable, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Any, Protocol

from app.core.awin_client import (
    MAX_PRODUCT_PAGE_SIZE,
    AwinError,
    AwinProductClient,
    ProductFilters,
    ProductsPage,
)
from app.models.platform.product import ProductStatus
from app.repositories.products import ProductRecord
from app.services.admin_catalogue_common import Clock, utc_now
from app.services.awin_offer_import import SystemAuditor
from app.services.awin_products import (
    PROVIDER,
    Product,
    ProductSkipReason,
    Rejected,
    parse_product,
    source_hash,
)
from app.services.product_fingerprint import product_content_hash

SOURCE = "commands.import_awin_products"
DEFAULT_LIMIT = 500
MAX_LIMIT = 5000
DEFAULT_MAX_PAGES = 20
MAX_MAX_PAGES = 100
DEFAULT_MAX_SECONDS = 1200
MAX_MAX_SECONDS = 86_400
BATCH_SIZE = 50
RUN_DEADLINE = "run_deadline"
STAGE_FETCH = "while fetching products"
STAGE_WRITE = "while writing products"
logger = logging.getLogger("freejoy.awin_import")


class ProductStore(Protocol):
    async def lock_import_run(self) -> None: ...

    async def get_by_external_id(
        self, external_id: str, *, lock: bool = False
    ) -> ProductRecord | None: ...

    async def insert(self, values: dict[str, Any]) -> ProductRecord: ...

    async def update(
        self, product_id: str, values: dict[str, Any]
    ) -> ProductRecord: ...


class Committer(Protocol):
    async def commit(self) -> None: ...


@dataclass(frozen=True)
class ProductUnit:
    store: ProductStore
    session: Committer
    auditor: SystemAuditor


UnitOpener = Callable[[], AbstractAsyncContextManager[ProductUnit]]


@dataclass(frozen=True)
class ImportOptions:
    locale: str
    dry_run: bool = False
    limit: int = DEFAULT_LIMIT
    max_pages: int = DEFAULT_MAX_PAGES
    max_seconds: float = DEFAULT_MAX_SECONDS

    def __post_init__(self) -> None:
        if not 1 <= self.limit <= MAX_LIMIT:
            raise ValueError(f"limit must be between 1 and {MAX_LIMIT}")
        if not 1 <= self.max_pages <= MAX_MAX_PAGES:
            raise ValueError(f"max_pages must be between 1 and {MAX_MAX_PAGES}")
        if not 1 <= self.max_seconds <= MAX_MAX_SECONDS:
            raise ValueError(f"max_seconds must be between 1 and {MAX_MAX_SECONDS}")
        ProductFilters(locale=self.locale)


@dataclass(frozen=True)
class ImportReport:
    created: int = 0
    updated: int = 0
    unchanged: int = 0
    source_changed: int = 0
    skipped: dict[str, int] = field(default_factory=dict)
    received: int = 0
    valid: int = 0
    pages: int = 0
    stopped_early: str | None = None


class ProductImportFailed(Exception):
    def __init__(self, report: ImportReport, stage: str, cause: str) -> None:
        super().__init__(stage, cause)
        self.report, self.stage, self.cause = report, stage, cause


@dataclass(frozen=True)
class _Outcome:
    created: int = 0
    updated: int = 0
    unchanged: int = 0
    source_changed: int = 0


def _values(product: Product) -> dict[str, Any]:
    return {
        "provider": PROVIDER,
        "external_id": product.unique_product_id,
        "locale": product.locale,
        "product_id": product.product_id,
        "title": product.title,
        "description": product.description,
        "brand": product.brand,
        "gtin": product.gtin,
        "mpn": product.mpn,
        "price_minor": product.price_minor,
        "currency": product.currency,
        "availability": product.availability,
        "condition": product.condition,
        "source_url": product.source_url,
        "image_url": product.image_url,
        "google_product_category": product.google_product_category,
        "product_type": product.product_type,
        "age_group": product.age_group,
        "gender": product.gender,
        "advertiser_ids": list(product.advertiser_ids),
        "tracking_url": product.tracking_url,
        "join_url": product.join_url,
    }


class ProductImporter:
    def __init__(
        self,
        store: ProductStore,
        session: Committer,
        auditor: SystemAuditor,
        clock: Clock = utc_now,
    ) -> None:
        self.store, self.session, self.auditor, self.clock = (
            store,
            session,
            auditor,
            clock,
        )

    async def import_batch(self, products: Sequence[Product]) -> _Outcome:
        await self.store.lock_import_run()
        totals = _Outcome()
        for product in products:
            totals = _sum(totals, await self._import_one(product))
        await self.session.commit()
        return totals

    async def _import_one(self, product: Product) -> _Outcome:
        digest = source_hash(product)
        known = await self.store.get_by_external_id(product.unique_product_id)
        if known is None:
            values = _values(product)
            content_hash = product_content_hash(values)
            created = await self.store.insert(
                {
                    **values,
                    "source_hash": digest,
                    "applied_source_hash": digest,
                    "applied_content_hash": content_hash,
                    "source_changed_at": None,
                }
            )
            await self.auditor.record_system_action(
                SOURCE,
                action="admin.products.import",
                resource="catalogue_products",
                resource_id=created.id,
                after={"status": ProductStatus.DRAFT.value},
                details={
                    "provider": PROVIDER,
                    "external_id": product.unique_product_id,
                    "reason": "imported",
                },
            )
            return _Outcome(created=1)

        known = await self.store.get_by_external_id(
            product.unique_product_id, lock=True
        )
        if known is None:  # pragma: no cover - import lock serializes importer deletes
            raise LookupError(product.unique_product_id)
        if known.source_hash == digest and known.source_changed_at is None:
            return _Outcome(unchanged=1)
        if digest == known.applied_source_hash:
            await self.store.update(
                known.id, {"source_hash": digest, "source_changed_at": None}
            )
            return _Outcome(unchanged=1)

        desired = _values(product)
        first_tracking_link = (
            known.tracking_url is None
            and desired["tracking_url"] is not None
            and known.join_url is not None
            and desired["join_url"] is None
        )
        untouched = (
            known.status is ProductStatus.DRAFT
            and product_content_hash(known) == known.applied_content_hash
            and (
                first_tracking_link
                or (
                    known.tracking_url == desired["tracking_url"]
                    and known.source_url == desired["source_url"]
                    and known.join_url == desired["join_url"]
                )
            )
        )
        if untouched:
            changes = {
                name: value
                for name, value in desired.items()
                if getattr(known, name) != value
            }
            refreshed = await self.store.update(
                known.id,
                {
                    **changes,
                    "source_hash": digest,
                    "applied_source_hash": digest,
                    "applied_content_hash": product_content_hash(desired),
                    "source_changed_at": None,
                },
            )
            if changes:
                await self.auditor.record_system_action(
                    SOURCE,
                    action="admin.products.update",
                    resource="catalogue_products",
                    resource_id=refreshed.id,
                    details={
                        "provider": PROVIDER,
                        "external_id": product.unique_product_id,
                        "fields": sorted(changes),
                        "reason": "source_refreshed",
                    },
                )
                return _Outcome(updated=1)
            return _Outcome(unchanged=1)

        changed_at = known.source_changed_at or self.clock()
        await self.store.update(
            known.id, {"source_hash": digest, "source_changed_at": changed_at}
        )
        if known.source_changed_at != changed_at:
            await self.auditor.record_system_action(
                SOURCE,
                action="admin.products.source_changed",
                resource="catalogue_products",
                resource_id=known.id,
                details={
                    "provider": PROVIDER,
                    "external_id": product.unique_product_id,
                },
            )
        return _Outcome(source_changed=1)


def _sum(left: _Outcome, right: _Outcome) -> _Outcome:
    return _Outcome(
        created=left.created + right.created,
        updated=left.updated + right.updated,
        unchanged=left.unchanged + right.unchanged,
        source_changed=left.source_changed + right.source_changed,
    )


async def run_product_import(
    client: AwinProductClient,
    units: UnitOpener | None,
    options: ImportOptions,
    now: datetime,
) -> ImportReport:
    if not options.dry_run and units is None:
        raise ValueError("database units are required unless this is a dry run")
    report, seen_ids, seen_tokens = ImportReport(), set[str](), set[str]()
    stage = STAGE_FETCH
    deadline = asyncio.timeout(options.max_seconds)
    try:
        async with deadline:
            token: str | None = None
            for page_no in range(1, options.max_pages + 1):
                requested = min(MAX_PRODUCT_PAGE_SIZE, options.limit - report.received)
                page: ProductsPage = await client.fetch_products(
                    ProductFilters(options.locale), limit=requested, page_token=token
                )
                raw_items = page.items[:requested]
                valid: list[Product] = []
                skipped = dict(report.skipped)
                for item in raw_items:
                    product = parse_product(item, expected_locale=options.locale)
                    if isinstance(product, Rejected):
                        skipped[product.reason.value] = (
                            skipped.get(product.reason.value, 0) + 1
                        )
                        continue
                    if product.unique_product_id in seen_ids:
                        skipped[ProductSkipReason.DUPLICATE_IN_FEED.value] = (
                            skipped.get(ProductSkipReason.DUPLICATE_IN_FEED.value, 0)
                            + 1
                        )
                        continue
                    seen_ids.add(product.unique_product_id)
                    valid.append(product)
                report = ImportReport(
                    received=report.received + len(raw_items),
                    valid=report.valid + len(valid),
                    pages=page_no,
                    stopped_early=report.stopped_early,
                    skipped=skipped,
                    created=report.created,
                    updated=report.updated,
                    unchanged=report.unchanged,
                    source_changed=report.source_changed,
                )
                for start in range(0, len(valid), BATCH_SIZE):
                    if options.dry_run:
                        break
                    assert units is not None
                    stage = STAGE_WRITE
                    async with units() as unit:
                        outcome = await ProductImporter(
                            unit.store, unit.session, unit.auditor, lambda: now
                        ).import_batch(valid[start : start + BATCH_SIZE])
                    report = replace(
                        report,
                        created=report.created + outcome.created,
                        updated=report.updated + outcome.updated,
                        unchanged=report.unchanged + outcome.unchanged,
                        source_changed=report.source_changed + outcome.source_changed,
                    )
                stage = STAGE_FETCH
                if report.received >= options.limit and (
                    len(page.items) > requested or page.next_page_token is not None
                ):
                    return replace(report, stopped_early="limit")
                if page.next_page_token is None:
                    return report
                if page.next_page_token in seen_tokens:
                    raise ValueError("pagination_repeat")
                seen_tokens.add(page.next_page_token)
                token = page.next_page_token
                if report.received >= options.limit:
                    return replace(report, stopped_early="limit")
            if token is not None:
                return replace(report, stopped_early="max_pages")
            return report
    except AwinError as error:
        raise ProductImportFailed(report, stage, error.reason.value) from None
    except Exception as error:  # noqa: BLE001 - expose only a safe failure code
        cause = RUN_DEADLINE if deadline.expired() else type(error).__name__
        if isinstance(error, ValueError) and str(error) == "pagination_repeat":
            cause = "pagination_repeat"
        raise ProductImportFailed(report, stage, cause) from None
