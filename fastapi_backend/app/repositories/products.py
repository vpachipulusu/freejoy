"""Persistence for the product catalogue aggregate."""

from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.platform.category import Category
from app.models.platform.product import CatalogueProduct, ProductStatus
from app.repositories.base import BaseRepository
from app.repositories.catalogue import escape_like

PRODUCT_IMPORT_LOCK_KEY = 7_460_046_002
DEFAULT_LOCK_TIMEOUT_MS = 30_000


@dataclass(frozen=True)
class ProductRecord:
    id: str
    provider: str
    external_id: str
    category_id: str
    category_auto_assigned: bool
    category_review_required: bool
    locale: str
    product_id: str
    title: str
    description: str | None
    brand: str | None
    gtin: str | None
    mpn: str | None
    price_minor: int | None
    currency: str | None
    availability: str | None
    condition: str | None
    source_url: str | None
    image_url: str | None
    google_product_category: str | None
    product_type: str | None
    age_group: str | None
    gender: str | None
    advertiser_ids: list[str]
    tracking_url: str | None
    join_url: str | None
    status: ProductStatus
    source_hash: str
    applied_source_hash: str
    applied_content_hash: str
    source_changed_at: datetime | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class ProductPage:
    products: list[ProductRecord]
    total_count: int


def _record(row: CatalogueProduct) -> ProductRecord:
    return ProductRecord(
        id=row.id,
        provider=row.provider,
        external_id=row.external_id,
        category_id=row.category_id,
        category_auto_assigned=row.category_auto_assigned,
        category_review_required=row.category_review_required,
        locale=row.locale,
        product_id=row.product_id,
        title=row.title,
        description=row.description,
        brand=row.brand,
        gtin=row.gtin,
        mpn=row.mpn,
        price_minor=row.price_minor,
        currency=row.currency,
        availability=row.availability,
        condition=row.condition,
        source_url=row.source_url,
        image_url=row.image_url,
        google_product_category=row.google_product_category,
        product_type=row.product_type,
        age_group=row.age_group,
        gender=row.gender,
        advertiser_ids=list(row.advertiser_ids),
        tracking_url=row.tracking_url,
        join_url=row.join_url,
        status=row.status,
        source_hash=row.source_hash,
        applied_source_hash=row.applied_source_hash,
        applied_content_hash=row.applied_content_hash,
        source_changed_at=row.source_changed_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


class ProductRepository(BaseRepository):
    def __init__(
        self, session: AsyncSession, lock_timeout_ms: int = DEFAULT_LOCK_TIMEOUT_MS
    ) -> None:
        super().__init__(session)
        self._lock_timeout_ms = lock_timeout_ms

    async def lock_import_run(self) -> None:
        await self._session.execute(
            text("SELECT set_config('lock_timeout', :ms, true)"),
            {"ms": str(self._lock_timeout_ms)},
        )
        await self._session.execute(
            text("SELECT pg_advisory_xact_lock(:key)"),
            {"key": PRODUCT_IMPORT_LOCK_KEY},
        )

    async def category_id_for_slug(self, slug: str) -> str | None:
        return await self._session.scalar(
            select(Category.id).where(Category.slug == slug, Category.enabled.is_(True))
        )

    async def enabled_category_slug(self, category_id: str) -> str | None:
        return await self._session.scalar(
            select(Category.slug).where(
                Category.id == category_id, Category.enabled.is_(True)
            )
        )

    async def get_by_external_id(
        self, external_id: str, *, lock: bool = False
    ) -> ProductRecord | None:
        query = select(CatalogueProduct).where(
            CatalogueProduct.provider == "awin",
            CatalogueProduct.external_id == external_id,
        )
        if lock:
            query = query.with_for_update()
        row = await self._session.scalar(query)
        return _record(row) if row else None

    async def get(self, product_id: str, *, lock: bool = False) -> ProductRecord | None:
        row = await self._session.get(
            CatalogueProduct, product_id, with_for_update=lock
        )
        return _record(row) if row else None

    async def list_products(
        self,
        *,
        status: ProductStatus | None,
        locale: str | None,
        query: str | None,
        limit: int,
        offset: int,
        public_only: bool = False,
    ) -> ProductPage:
        conditions = []
        if status is not None:
            conditions.append(CatalogueProduct.status == status)
        if public_only:
            conditions.extend(
                [
                    CatalogueProduct.status == ProductStatus.PUBLISHED,
                    CatalogueProduct.tracking_url.is_not(None),
                    CatalogueProduct.category_review_required.is_(False),
                ]
            )
        if locale is not None:
            conditions.append(CatalogueProduct.locale == locale)
        if query:
            pattern = f"%{escape_like(query)}%"
            conditions.append(
                or_(
                    CatalogueProduct.title.ilike(pattern, escape="\\"),
                    CatalogueProduct.brand.ilike(pattern, escape="\\"),
                    CatalogueProduct.product_id.ilike(pattern, escape="\\"),
                )
            )
        statement = (
            select(CatalogueProduct)
            .where(*conditions)
            .order_by(CatalogueProduct.updated_at.desc(), CatalogueProduct.id)
            .limit(limit)
            .offset(offset)
        )
        rows = await self._session.scalars(statement)
        total = await self._session.scalar(
            select(func.count()).select_from(CatalogueProduct).where(*conditions)
        )
        return ProductPage([_record(row) for row in rows], total or 0)

    async def insert(self, values: dict[str, Any]) -> ProductRecord:
        row = CatalogueProduct(**values)
        self._session.add(row)
        await self._session.flush()
        await self._session.refresh(row)
        return _record(row)

    async def update(self, product_id: str, values: dict[str, Any]) -> ProductRecord:
        row = await self._session.get(
            CatalogueProduct, product_id, with_for_update=True
        )
        if row is None:  # pragma: no cover - caller holds the import lock
            raise LookupError(product_id)
        for field, value in values.items():
            setattr(row, field, value)
        await self._session.flush()
        await self._session.refresh(row)
        return _record(row)
