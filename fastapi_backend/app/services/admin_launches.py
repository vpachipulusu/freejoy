"""Admin product launches: create, edit and publish lifecycle."""

from collections.abc import Awaitable, Callable, Mapping
from typing import Any, Protocol

from sqlalchemy.exc import IntegrityError

from app.core.catalogue_urls import InvalidUrl, validate_http_or_https_url
from app.core.permissions import AdminContext
from app.models.platform.product_launch import LaunchStatus
from app.repositories.admin_launches import LaunchFilters, LaunchPage, LaunchRecord
from app.services.admin_catalogue_common import (
    AuditRecorder,
    Clock,
    Committer,
    changed_values,
    clamp_page,
    resolve_slug,
    slug_conflict,
    utc_now,
)
from app.services.admin_catalogue_errors import (
    CatalogueNotFound,
    IllegalTransition,
    InvalidInput,
    PublishBlocked,
    SlugTaken,
)
from app.services.retailer_catalogue import CONTRADICTION_REASON

RESOURCE = "product_launches"

EDITABLE_FIELDS = frozenset(
    {
        "title",
        "tagline",
        "description",
        "merchant_id",
        "category_id",
        "launch_stage",
        "launch_date",
        "key_features",
        "specs",
        "price_minor",
        "currency",
        "hero_image_url",
        "hero_image_alt",
        "gallery_images",
        "cta_url",
        "cta_label",
        "commercial_basis",
        "featured",
        "promote_in_banner",
    }
)

AUDITED_FIELDS = frozenset(
    {
        "merchant_id",
        "category_id",
        "launch_stage",
        "commercial_basis",
        "status",
        "featured",
        "promote_in_banner",
    }
)


class LaunchStore(Protocol):
    async def list_launches(
        self, filters: LaunchFilters, limit: int, offset: int
    ) -> LaunchPage: ...
    async def get(
        self, launch_id: str, *, lock: bool = False
    ) -> LaunchRecord | None: ...
    async def slug_exists(self, slug: str) -> bool: ...
    async def merchant_active(self, merchant_id: str) -> bool | None: ...
    async def category_enabled(self, category_id: str) -> bool | None: ...
    async def insert(self, values: dict[str, Any]) -> LaunchRecord: ...
    async def update(self, launch_id: str, values: dict[str, Any]) -> LaunchRecord: ...


def _http_or_https_url(value: str) -> str:
    try:
        return validate_http_or_https_url(value)
    except InvalidUrl:
        raise InvalidInput("invalid_http_url") from None


def _clean_launch_urls(values: Mapping[str, Any]) -> dict[str, Any]:
    cleaned = dict(values)
    for field in ("cta_url", "hero_image_url"):
        if field in cleaned and cleaned[field] is not None:
            cleaned[field] = _http_or_https_url(cleaned[field])
    if "gallery_images" in cleaned and cleaned["gallery_images"] is not None:
        cleaned["gallery_images"] = [
            {"url": _http_or_https_url(item["url"]), "alt": item["alt"]}
            for item in cleaned["gallery_images"]
        ]
    return cleaned


def _validate_price_pair(
    price_minor: int | None, currency: str | None
) -> tuple[int | None, str | None]:
    if price_minor is None and currency is None:
        return None, None
    if price_minor is None or currency is None:
        raise InvalidInput("invalid_launch_price")
    normalised = currency.strip().upper()
    if price_minor < 0 or len(normalised) != 3 or not normalised.isalpha():
        raise InvalidInput("invalid_launch_price")
    return price_minor, normalised


class AdminLaunchService:
    def __init__(
        self,
        store: LaunchStore,
        committer: Committer,
        auditor: AuditRecorder,
        now: Clock = utc_now,
        *,
        retailer_contradiction: Callable[[str], Awaitable[bool]] | None = None,
    ) -> None:
        self._store = store
        self._committer = committer
        self._auditor = auditor
        self._now = now
        self._retailer_contradiction = retailer_contradiction

    async def list_launches(
        self, filters: LaunchFilters, limit: int, offset: int
    ) -> LaunchPage:
        clamped_limit, clamped_offset = clamp_page(limit, offset)
        return await self._store.list_launches(filters, clamped_limit, clamped_offset)

    async def get_launch(self, launch_id: str) -> LaunchRecord:
        record = await self._store.get(launch_id)
        if record is None:
            raise CatalogueNotFound("launch")
        return record

    async def create_launch(
        self, admin: AdminContext, payload: Mapping[str, Any]
    ) -> LaunchRecord:
        values = _clean_launch_urls(payload)
        slug = resolve_slug(values.get("slug"), values["title"])
        if await self._store.slug_exists(slug):
            raise SlugTaken

        merchant_active = await self._store.merchant_active(values["merchant_id"])
        if merchant_active is None:
            raise InvalidInput("unknown_merchant")

        category_id = values.get("category_id")
        if category_id is not None:
            category_enabled = await self._store.category_enabled(category_id)
            if category_enabled is None:
                raise InvalidInput("unknown_category")

        price_minor, currency = _validate_price_pair(
            values.get("price_minor"), values.get("currency")
        )
        values["slug"] = slug
        values["price_minor"] = price_minor
        values["currency"] = currency
        values["status"] = LaunchStatus.DRAFT
        values["published_at"] = None

        try:
            created = await self._store.insert(values)
        except IntegrityError as exc:
            raise slug_conflict(exc) from None

        await self._auditor.record(
            admin,
            action="create",
            resource=RESOURCE,
            resource_id=created.id,
            after={
                "slug": created.slug,
                "merchant_id": created.merchant_id,
                "category_id": created.category_id,
                "launch_stage": created.launch_stage.value,
                "commercial_basis": created.commercial_basis.value,
                "status": created.status.value,
                "featured": created.featured,
                "promote_in_banner": created.promote_in_banner,
            },
        )
        await self._committer.commit()
        return created

    async def update_launch(
        self,
        admin: AdminContext,
        launch_id: str,
        raw_changes: Mapping[str, Any],
    ) -> LaunchRecord:
        current = await self._store.get(launch_id, lock=True)
        if current is None:
            raise CatalogueNotFound("launch")
        if current.status == LaunchStatus.ARCHIVED:
            raise IllegalTransition(current.status.value, "update")

        filtered = {k: v for k, v in raw_changes.items() if k in EDITABLE_FIELDS}
        if not filtered:
            return current

        changes = _clean_launch_urls(filtered)

        if "merchant_id" in changes:
            merchant_active = await self._store.merchant_active(changes["merchant_id"])
            if merchant_active is None:
                raise InvalidInput("unknown_merchant")
            if current.status == LaunchStatus.PUBLISHED and not merchant_active:
                raise PublishBlocked(["merchant_inactive"])

        if "category_id" in changes and changes["category_id"] is not None:
            category_enabled = await self._store.category_enabled(
                changes["category_id"]
            )
            if category_enabled is None:
                raise InvalidInput("unknown_category")
            if current.status == LaunchStatus.PUBLISHED and not category_enabled:
                raise PublishBlocked(["category_disabled"])

        if "price_minor" in changes or "currency" in changes:
            next_price = changes.get("price_minor", current.price_minor)
            next_currency = changes.get("currency", current.currency)
            price_minor, currency = _validate_price_pair(next_price, next_currency)
            changes["price_minor"] = price_minor
            changes["currency"] = currency

        before, after = changed_values(current, changes, AUDITED_FIELDS)
        updated = await self._store.update(launch_id, changes)
        await self._auditor.record(
            admin,
            action="update",
            resource=RESOURCE,
            resource_id=launch_id,
            before=before or None,
            after=after or None,
            details={"fields": sorted(changes.keys())},
        )
        await self._committer.commit()
        return updated

    async def publish_launch(self, admin: AdminContext, launch_id: str) -> LaunchRecord:
        current = await self._store.get(launch_id, lock=True)
        if current is None:
            raise CatalogueNotFound("launch")
        if current.status != LaunchStatus.DRAFT:
            raise IllegalTransition(current.status.value, "publish")

        blockers: list[str] = []
        if (
            self._retailer_contradiction is not None
            and await self._retailer_contradiction(launch_id)
        ):
            blockers.append(CONTRADICTION_REASON)
        merchant_active = await self._store.merchant_active(current.merchant_id)
        if not merchant_active:
            blockers.append("merchant_inactive")
        if current.category_id is not None:
            category_enabled = await self._store.category_enabled(current.category_id)
            if not category_enabled:
                blockers.append("category_disabled")
        if blockers:
            raise PublishBlocked(blockers)

        published_at = current.published_at or self._now()
        updated = await self._store.update(
            launch_id,
            {"status": LaunchStatus.PUBLISHED, "published_at": published_at},
        )
        await self._auditor.record(
            admin,
            action="publish",
            resource=RESOURCE,
            resource_id=launch_id,
            before={"status": current.status.value},
            after={"status": LaunchStatus.PUBLISHED.value},
        )
        await self._committer.commit()
        return updated

    async def unpublish_launch(
        self, admin: AdminContext, launch_id: str
    ) -> LaunchRecord:
        current = await self._store.get(launch_id, lock=True)
        if current is None:
            raise CatalogueNotFound("launch")
        if current.status != LaunchStatus.PUBLISHED:
            raise IllegalTransition(current.status.value, "unpublish")

        updated = await self._store.update(launch_id, {"status": LaunchStatus.DRAFT})
        await self._auditor.record(
            admin,
            action="unpublish",
            resource=RESOURCE,
            resource_id=launch_id,
            before={"status": current.status.value},
            after={"status": LaunchStatus.DRAFT.value},
        )
        await self._committer.commit()
        return updated

    async def archive_launch(self, admin: AdminContext, launch_id: str) -> LaunchRecord:
        current = await self._store.get(launch_id, lock=True)
        if current is None:
            raise CatalogueNotFound("launch")
        if current.status == LaunchStatus.ARCHIVED:
            raise IllegalTransition(current.status.value, "archive")

        updated = await self._store.update(
            launch_id,
            {
                "status": LaunchStatus.ARCHIVED,
                "featured": False,
                "promote_in_banner": False,
            },
        )
        await self._auditor.record(
            admin,
            action="archive",
            resource=RESOURCE,
            resource_id=launch_id,
            before={"status": current.status.value},
            after={"status": LaunchStatus.ARCHIVED.value},
        )
        await self._committer.commit()
        return updated
