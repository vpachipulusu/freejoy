"""Stage Awin product drafts and reconcile changes; the worker can supply a publication policy."""

import asyncio
import logging
from collections.abc import Awaitable, Callable, Sequence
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
from app.services.awin_import_run import failure_cause
from app.services.awin_offer_import import ImportAborted, SystemAuditor
from app.services.awin_product_categories import assign_product_category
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

    async def category_id_for_slug(self, slug: str) -> str | None: ...

    async def get_by_external_id(
        self, external_id: str, *, lock: bool = False
    ) -> ProductRecord | None: ...

    async def insert(self, values: dict[str, Any]) -> ProductRecord: ...

    async def update(
        self, product_id: str, values: dict[str, Any]
    ) -> ProductRecord: ...


class Committer(Protocol):
    async def commit(self) -> None: ...


ProductPublisher = Callable[[Product, ProductRecord], Awaitable[str]]


@dataclass(frozen=True)
class ProductUnit:
    store: ProductStore
    session: Committer | None
    auditor: SystemAuditor
    publish: ProductPublisher | None = None


UnitOpener = Callable[[], AbstractAsyncContextManager[ProductUnit]]


@dataclass(frozen=True)
class ImportOptions:
    locale: str
    dry_run: bool = False
    limit: int = DEFAULT_LIMIT
    max_pages: int = DEFAULT_MAX_PAGES
    max_seconds: float = DEFAULT_MAX_SECONDS
    page_token: str | None = field(default=None, repr=False)
    require_complete_pages: bool = False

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
    next_page_token: str | None = field(default=None, repr=False)
    publication: dict[str, int] = field(default_factory=dict)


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
    publication: dict[str, int] = field(default_factory=dict)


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
        session: Committer | None,
        auditor: SystemAuditor,
        clock: Clock = utc_now,
        *,
        publish: ProductPublisher | None = None,
    ) -> None:
        self.store, self.session, self.auditor, self.clock = (
            store,
            session,
            auditor,
            clock,
        )
        self.publish = publish

    async def import_batch(self, products: Sequence[Product]) -> _Outcome:
        await self.store.lock_import_run()
        totals = _Outcome()
        for product in products:
            totals = _sum(totals, await self._import_one(product))
        if self.session is not None:
            await self.session.commit()
        return totals

    async def _publish_if_enabled(
        self, product: Product, record: ProductRecord, outcome: _Outcome
    ) -> _Outcome:
        if (
            self.publish is None
            or record.status is not ProductStatus.DRAFT
            or record.category_review_required
        ):
            return outcome
        reason = await self.publish(product, record)
        return replace(outcome, publication={reason: 1})

    async def _category_values(self, product: Product) -> dict[str, Any]:
        assignment = assign_product_category(
            product.product_type, product.google_product_category
        )
        category_id = await self.store.category_id_for_slug(assignment.slug)
        if category_id is None:
            raise LookupError(f"required category is missing: {assignment.slug}")
        return {
            "category_id": category_id,
            "category_auto_assigned": True,
            "category_review_required": assignment.review_required,
        }

    async def _record_category_refresh(
        self, product: Product, updated: ProductRecord
    ) -> None:
        await self.auditor.record_system_action(
            SOURCE,
            action="admin.products.update",
            resource="catalogue_products",
            resource_id=updated.id,
            details={
                "provider": PROVIDER,
                "external_id": product.unique_product_id,
                "fields": ["category_id", "category_review_required"],
                "reason": "source_category_assigned",
            },
        )

    async def _import_one(self, product: Product) -> _Outcome:
        digest = source_hash(product)
        known = await self.store.get_by_external_id(product.unique_product_id)
        if known is None:
            values = _values(product)
            category_values = await self._category_values(product)
            content_hash = product_content_hash(values)
            created = await self.store.insert(
                {
                    **values,
                    **category_values,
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
            return await self._publish_if_enabled(product, created, _Outcome(created=1))

        known = await self.store.get_by_external_id(
            product.unique_product_id, lock=True
        )
        if known is None:  # pragma: no cover - import lock serializes importer deletes
            raise LookupError(product.unique_product_id)
        if known.source_hash == digest and known.source_changed_at is None:
            if (
                known.applied_source_hash == digest
                and product_content_hash(known) == known.applied_content_hash
            ):
                if known.status is ProductStatus.DRAFT and known.category_auto_assigned:
                    category_values = await self._category_values(product)
                    category_changes = {
                        key: value
                        for key, value in category_values.items()
                        if getattr(known, key) != value
                    }
                    if category_changes:
                        updated = await self.store.update(known.id, category_changes)
                        await self._record_category_refresh(product, updated)
                        return await self._publish_if_enabled(
                            product, updated, _Outcome(updated=1)
                        )
                return await self._publish_if_enabled(
                    product, known, _Outcome(unchanged=1)
                )
            return _Outcome(unchanged=1)
        if digest == known.applied_source_hash:
            changes: dict[str, Any] = {
                "source_hash": digest,
                "source_changed_at": None,
            }
            if (
                known.status is ProductStatus.DRAFT
                and known.category_auto_assigned
                and product_content_hash(known) == known.applied_content_hash
            ):
                category_values = await self._category_values(product)
                changes.update(
                    {
                        key: value
                        for key, value in category_values.items()
                        if getattr(known, key) != value
                    }
                )
            updated = await self.store.update(known.id, changes)
            if any(
                key in changes for key in ("category_id", "category_review_required")
            ):
                await self._record_category_refresh(product, updated)
                return _Outcome(updated=1)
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
            if known.category_auto_assigned:
                category_values = await self._category_values(product)
                changes.update(
                    {
                        key: value
                        for key, value in category_values.items()
                        if getattr(known, key) != value
                    }
                )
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
                return await self._publish_if_enabled(
                    product, refreshed, _Outcome(updated=1)
                )
            return await self._publish_if_enabled(
                product, refreshed, _Outcome(unchanged=1)
            )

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


def _merge_counts(left: dict[str, int], right: dict[str, int]) -> dict[str, int]:
    merged = dict(left)
    for reason, count in right.items():
        merged[reason] = merged.get(reason, 0) + count
    return merged


def _sum(left: _Outcome, right: _Outcome) -> _Outcome:
    return _Outcome(
        created=left.created + right.created,
        updated=left.updated + right.updated,
        unchanged=left.unchanged + right.unchanged,
        source_changed=left.source_changed + right.source_changed,
        publication=_merge_counts(left.publication, right.publication),
    )


async def run_product_import(
    client: AwinProductClient,
    units: UnitOpener | None,
    options: ImportOptions,
    now: datetime,
) -> ImportReport:
    if not options.dry_run and units is None:
        raise ValueError("database units are required unless this is a dry run")
    token = options.page_token
    report = ImportReport(next_page_token=token)
    seen_ids, seen_tokens = set[str](), {token} if token is not None else set[str]()
    stage = STAGE_FETCH
    deadline = asyncio.timeout(options.max_seconds)
    try:
        async with deadline:
            for page_no in range(1, options.max_pages + 1):
                requested = min(MAX_PRODUCT_PAGE_SIZE, options.limit - report.received)
                page: ProductsPage = await client.fetch_products(
                    ProductFilters(options.locale), limit=requested, page_token=token
                )
                if (
                    options.require_complete_pages
                    and page.next_page_token in seen_tokens
                ):
                    raise ImportAborted("pagination_repeat")
                if options.require_complete_pages and len(page.items) > requested:
                    raise ImportAborted("unrecognised_response")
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
                report = replace(
                    report,
                    received=report.received + len(raw_items),
                    valid=report.valid + len(valid),
                    pages=page_no,
                    skipped=skipped,
                )
                for start in range(0, len(valid), BATCH_SIZE):
                    if options.dry_run:
                        break
                    assert units is not None
                    stage = STAGE_WRITE
                    async with units() as unit:
                        outcome = await ProductImporter(
                            unit.store,
                            unit.session,
                            unit.auditor,
                            lambda: now,
                            publish=unit.publish,
                        ).import_batch(valid[start : start + BATCH_SIZE])
                    report = replace(
                        report,
                        created=report.created + outcome.created,
                        updated=report.updated + outcome.updated,
                        unchanged=report.unchanged + outcome.unchanged,
                        source_changed=report.source_changed + outcome.source_changed,
                        publication=_merge_counts(
                            report.publication, outcome.publication
                        ),
                    )
                stage = STAGE_FETCH
                if len(raw_items) == len(page.items):
                    report = replace(report, next_page_token=page.next_page_token)
                if report.received >= options.limit and (
                    len(page.items) > requested or page.next_page_token is not None
                ):
                    return replace(report, stopped_early="limit")
                if page.next_page_token is None:
                    return report
                if page.next_page_token in seen_tokens:
                    raise ImportAborted("pagination_repeat")
                seen_tokens.add(page.next_page_token)
                token = page.next_page_token
                if report.received >= options.limit:
                    return replace(report, stopped_early="limit")
            if token is not None:
                return replace(report, stopped_early="max_pages")
            return report
    except AwinError as error:
        raise ProductImportFailed(report, stage, error.reason.value) from None
    except ImportAborted as error:
        raise ProductImportFailed(report, stage, error.reason) from None
    except Exception as error:  # noqa: BLE001 - expose only a safe failure code
        cause = RUN_DEADLINE if deadline.expired() else failure_cause(error)
        raise ProductImportFailed(report, stage, cause) from None
