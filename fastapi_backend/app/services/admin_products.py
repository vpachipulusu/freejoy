"""Admin review and publication for imported products."""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Protocol
from urllib.parse import urlsplit

from app.core.affiliate_hosts import host_matches
from app.core.catalogue_urls import InvalidUrl, validate_https_url
from app.core.permissions import AdminContext
from app.core.url_probe import ProbeStatus, UrlProbe
from app.models.platform.product import ProductStatus
from app.repositories.products import ProductPage, ProductRecord
from app.services.admin_catalogue_common import (
    AuditRecorder,
    Committer,
    clamp_page,
)
from app.services.admin_catalogue_errors import (
    CatalogueNotFound,
    IllegalTransition,
    InvalidInput,
    OfferChanged,
    PublishBlocked,
)
from app.services.offer_reachability import CheckTarget, TargetKind, probe_targets
from app.services.product_fingerprint import product_review_token

EDITABLE_FIELDS = frozenset(
    {
        "title",
        "description",
        "brand",
        "price_minor",
        "currency",
        "availability",
        "condition",
        "source_url",
        "image_url",
        "tracking_url",
        "join_url",
        "category_id",
    }
)
URL_FIELDS = frozenset({"source_url", "image_url", "tracking_url", "join_url"})
MAX_PAGE_SIZE = 100


class ProductStore(Protocol):
    async def get(
        self, product_id: str, *, lock: bool = False
    ) -> ProductRecord | None: ...

    async def list_products(
        self,
        *,
        status: ProductStatus | None,
        locale: str | None,
        query: str | None,
        limit: int,
        offset: int,
        public_only: bool = False,
    ) -> ProductPage: ...

    async def update(
        self, product_id: str, values: dict[str, Any]
    ) -> ProductRecord: ...

    async def enabled_category_slug(self, category_id: str) -> str | None: ...


@dataclass(frozen=True)
class AdminProductDetail:
    product: ProductRecord
    review_token: str


class AdminProductService:
    def __init__(
        self, store: ProductStore, session: Committer, auditor: AuditRecorder
    ) -> None:
        self._store, self._session, self._auditor = store, session, auditor

    async def list_products(
        self,
        status: ProductStatus | None,
        locale: str | None,
        query: str | None,
        limit: int,
        offset: int,
    ) -> ProductPage:
        page_limit, page_offset = clamp_page(limit, offset)
        return await self._store.list_products(
            status=status,
            locale=locale,
            query=(query or "").strip() or None,
            limit=page_limit,
            offset=page_offset,
        )

    async def get_product(self, product_id: str) -> AdminProductDetail:
        product = await self._store.get(product_id)
        if product is None:
            raise CatalogueNotFound("product")
        return AdminProductDetail(product, product_review_token(product))

    async def update_product(
        self,
        admin: AdminContext,
        product_id: str,
        changes: Mapping[str, Any],
        review_token: str,
    ) -> AdminProductDetail:
        product = await self._store.get(product_id, lock=True)
        if product is None:
            raise CatalogueNotFound("product")
        if product_review_token(product) != review_token:
            raise OfferChanged()
        if not changes or changes.keys() - EDITABLE_FIELDS:
            raise InvalidInput("invalid_product_fields")
        cleaned = dict(changes)
        if "category_id" in cleaned:
            category_id = cleaned["category_id"]
            if not isinstance(category_id, str) or not category_id:
                raise InvalidInput("unknown_category")
            category_slug = await self._store.enabled_category_slug(category_id)
            if category_slug is None:
                raise InvalidInput("unknown_category")
            cleaned["category_auto_assigned"] = False
            cleaned["category_review_required"] = category_slug == "other"
        for field in URL_FIELDS & cleaned.keys():
            if cleaned[field] is not None:
                try:
                    cleaned[field] = validate_https_url(cleaned[field])
                except InvalidUrl:
                    raise InvalidInput("invalid_url") from None
                host = urlsplit(cleaned[field]).hostname or ""
                expected_hosts = (
                    frozenset({"awin1.com"})
                    if field == "tracking_url"
                    else frozenset({"awin.com"})
                    if field == "join_url"
                    else None
                )
                if expected_hosts is not None and not host_matches(
                    host, expected_hosts
                ):
                    raise InvalidInput("invalid_url")
        tracking_url = cleaned.get("tracking_url", product.tracking_url)
        join_url = cleaned.get("join_url", product.join_url)
        if (tracking_url is None) == (join_url is None):
            raise InvalidInput("invalid_awin_links")
        price = cleaned.get("price_minor", product.price_minor)
        currency = cleaned.get("currency", product.currency)
        if (price is None) != (currency is None):
            raise InvalidInput("invalid_product_price")
        if price is not None and price < 0:
            raise InvalidInput("invalid_product_price")
        if currency is not None and (
            not isinstance(currency, str)
            or len(currency) != 3
            or not currency.isascii()
            or not currency.isupper()
            or not currency.isalpha()
        ):
            raise InvalidInput("invalid_product_price")
        updated = await self._store.update(product.id, cleaned)
        await self._auditor.record(
            admin,
            action="admin.products.update",
            resource="catalogue_products",
            resource_id=product.id,
            details={"fields": sorted(cleaned)},
        )
        await self._session.commit()
        return AdminProductDetail(updated, product_review_token(updated))

    async def publish_product(
        self, admin: AdminContext, product_id: str, review_token: str
    ) -> AdminProductDetail:
        product = await self._reviewed_product(product_id, review_token)
        if product.status is not ProductStatus.DRAFT:
            raise IllegalTransition(product.status.value, "publish")
        if product.category_review_required:
            raise PublishBlocked(["category_review_required"])
        if product.tracking_url is None:
            raise PublishBlocked(["no_destination"])
        updated = await self._store.update(
            product.id, {"status": ProductStatus.PUBLISHED}
        )
        await self._auditor.record(
            admin,
            action="admin.products.publish",
            resource="catalogue_products",
            resource_id=product.id,
            before={"status": product.status.value},
            after={"status": updated.status.value},
        )
        await self._session.commit()
        return AdminProductDetail(updated, product_review_token(updated))

    async def publish_product_checked(
        self,
        admin: AdminContext,
        product_id: str,
        review_token: str,
        probe: UrlProbe,
    ) -> AdminProductDetail:
        """Check a product's source URL, then publish with the usual token guard and audit."""
        product = await self._store.get(product_id)
        if product is None:
            raise CatalogueNotFound("product")
        if product_review_token(product) != review_token:
            raise OfferChanged()
        if product.status is not ProductStatus.DRAFT:
            raise IllegalTransition(product.status.value, "publish")
        if product.category_review_required:
            raise PublishBlocked(["category_review_required"])
        if product.tracking_url is None:
            raise PublishBlocked(["no_destination"])

        findings = (
            await probe_targets(
                probe,
                [
                    CheckTarget(
                        TargetKind.SOURCE_URL,
                        product.id,
                        None,
                        product.source_url,
                        None,
                    )
                ],
                max_seconds=30,
            )
            if product.source_url
            else []
        )
        blocked = {
            "destination_unreachable"
            if finding.status is ProbeStatus.UNREACHABLE
            else "destination_refused"
            if finding.status is ProbeStatus.REFUSED
            else "destination_inconclusive"
            for finding in findings
            if finding.status is not ProbeStatus.REACHABLE
        }
        if blocked:
            raise PublishBlocked(sorted(blocked))
        try:
            return await self.publish_product(admin, product_id, review_token)
        except Exception:
            await self._session.rollback()
            raise

    async def archive_product(
        self, admin: AdminContext, product_id: str, review_token: str
    ) -> AdminProductDetail:
        product = await self._reviewed_product(product_id, review_token)
        if product.status is ProductStatus.ARCHIVED:
            raise IllegalTransition(product.status.value, "archive")
        updated = await self._store.update(
            product.id, {"status": ProductStatus.ARCHIVED}
        )
        await self._auditor.record(
            admin,
            action="admin.products.archive",
            resource="catalogue_products",
            resource_id=product.id,
            before={"status": product.status.value},
            after={"status": updated.status.value},
        )
        await self._session.commit()
        return AdminProductDetail(updated, product_review_token(updated))

    async def dismiss_source_change(
        self, admin: AdminContext, product_id: str, review_token: str
    ) -> AdminProductDetail:
        product = await self._reviewed_product(product_id, review_token)
        if product.source_changed_at is None:
            raise IllegalTransition(product.status.value, "dismiss_source_change")
        updated = await self._store.update(product.id, {"source_changed_at": None})
        await self._auditor.record(
            admin,
            action="admin.products.dismiss_source_change",
            resource="catalogue_products",
            resource_id=product.id,
            details={"source_changed_at": product.source_changed_at.isoformat()},
        )
        await self._session.commit()
        return AdminProductDetail(updated, product_review_token(updated))

    async def _reviewed_product(
        self, product_id: str, review_token: str
    ) -> ProductRecord:
        product = await self._store.get(product_id, lock=True)
        if product is None:
            raise CatalogueNotFound("product")
        if product_review_token(product) != review_token:
            raise OfferChanged()
        return product
