"""Queries behind the admin product launches API. No business rules live here."""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from sqlalchemy import ColumnElement, func, or_, select, update

from app.models.platform.category import Category
from app.models.platform.merchant import Merchant
from app.models.platform.offer import CommercialBasis
from app.models.platform.product_launch import (
    LaunchStage,
    LaunchStatus,
    ProductLaunch,
)
from app.repositories.base import BaseRepository
from app.repositories.catalogue import escape_like


@dataclass(frozen=True)
class LaunchRecord:
    id: str
    title: str
    slug: str
    tagline: str
    description: list[str]
    merchant_id: str
    merchant_name: str
    merchant_slug: str
    category_id: str | None
    category_name: str | None
    category_slug: str | None
    launch_stage: LaunchStage
    launch_date: date | None
    key_features: list[dict[str, str]]
    specs: list[dict[str, str]]
    price_minor: int | None
    currency: str | None
    hero_image_url: str | None
    hero_image_alt: str | None
    gallery_images: list[dict[str, str]]
    cta_url: str
    cta_label: str
    commercial_basis: CommercialBasis
    status: LaunchStatus
    featured: bool
    promote_in_banner: bool
    published_at: datetime | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class LaunchFilters:
    search: str | None = None
    status: LaunchStatus | None = None
    merchant_id: str | None = None
    featured: bool | None = None


@dataclass(frozen=True)
class LaunchPage:
    launches: list[LaunchRecord]
    total_count: int


def _to_record(
    row: ProductLaunch,
    merchant_name: str,
    merchant_slug: str,
    category_name: str | None,
    category_slug: str | None,
) -> LaunchRecord:
    return LaunchRecord(
        id=row.id,
        title=row.title,
        slug=row.slug,
        tagline=row.tagline,
        description=list(row.description or []),
        merchant_id=row.merchant_id,
        merchant_name=merchant_name,
        merchant_slug=merchant_slug,
        category_id=row.category_id,
        category_name=category_name,
        category_slug=category_slug,
        launch_stage=row.launch_stage,
        launch_date=row.launch_date,
        key_features=list(row.key_features or []),
        specs=list(row.specs or []),
        price_minor=row.price_minor,
        currency=row.currency,
        hero_image_url=row.hero_image_url,
        hero_image_alt=row.hero_image_alt,
        gallery_images=list(row.gallery_images or []),
        cta_url=row.cta_url,
        cta_label=row.cta_label,
        commercial_basis=row.commercial_basis,
        status=row.status,
        featured=row.featured,
        promote_in_banner=row.promote_in_banner,
        published_at=row.published_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _predicates(filters: LaunchFilters) -> list[ColumnElement[bool]]:
    predicates: list[ColumnElement[bool]] = []
    if filters.status is not None:
        predicates.append(ProductLaunch.status == filters.status)
    if filters.merchant_id is not None:
        predicates.append(ProductLaunch.merchant_id == filters.merchant_id)
    if filters.featured is not None:
        predicates.append(ProductLaunch.featured.is_(filters.featured))
    if filters.search:
        pattern = f"%{escape_like(filters.search.strip())}%"
        predicates.append(
            or_(
                ProductLaunch.title.ilike(pattern, escape="\\"),
                ProductLaunch.tagline.ilike(pattern, escape="\\"),
                ProductLaunch.slug.ilike(pattern, escape="\\"),
                Merchant.name.ilike(pattern, escape="\\"),
            )
        )
    return predicates


class AdminLaunchRepository(BaseRepository):
    async def list_launches(
        self, filters: LaunchFilters, limit: int, offset: int
    ) -> LaunchPage:
        predicates = _predicates(filters)
        count_stmt = (
            select(func.count(ProductLaunch.id))
            .join(Merchant, Merchant.id == ProductLaunch.merchant_id)
            .where(*predicates)
        )
        total_count = int((await self._session.execute(count_stmt)).scalar_one())
        if total_count == 0:
            return LaunchPage(launches=[], total_count=0)

        stmt = (
            select(
                ProductLaunch,
                Merchant.name,
                Merchant.slug,
                Category.name,
                Category.slug,
            )
            .join(Merchant, Merchant.id == ProductLaunch.merchant_id)
            .outerjoin(Category, Category.id == ProductLaunch.category_id)
            .where(*predicates)
            .order_by(ProductLaunch.updated_at.desc(), ProductLaunch.id.desc())
            .limit(limit)
            .offset(offset)
        )
        rows = (await self._session.execute(stmt)).all()
        launches = [
            _to_record(row, m_name, m_slug, c_name, c_slug)
            for row, m_name, m_slug, c_name, c_slug in rows
        ]
        return LaunchPage(launches=launches, total_count=total_count)

    async def get(self, launch_id: str, *, lock: bool = False) -> LaunchRecord | None:
        if lock:
            locked = (
                await self._session.execute(
                    select(ProductLaunch)
                    .where(ProductLaunch.id == launch_id)
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if locked is None:
                return None

        stmt = (
            select(
                ProductLaunch,
                Merchant.name,
                Merchant.slug,
                Category.name,
                Category.slug,
            )
            .join(Merchant, Merchant.id == ProductLaunch.merchant_id)
            .outerjoin(Category, Category.id == ProductLaunch.category_id)
            .where(ProductLaunch.id == launch_id)
        )
        result = (await self._session.execute(stmt)).one_or_none()
        if result is None:
            return None
        row, m_name, m_slug, c_name, c_slug = result
        return _to_record(row, m_name, m_slug, c_name, c_slug)

    async def slug_exists(self, slug: str) -> bool:
        stmt = select(ProductLaunch.id).where(ProductLaunch.slug == slug).limit(1)
        return (await self._session.execute(stmt)).scalar_one_or_none() is not None

    async def merchant_active(self, merchant_id: str) -> bool | None:
        stmt = select(Merchant.active).where(Merchant.id == merchant_id)
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def category_enabled(self, category_id: str) -> bool | None:
        stmt = select(Category.enabled).where(Category.id == category_id)
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def insert(self, values: dict[str, Any]) -> LaunchRecord:
        row = ProductLaunch(**values)
        self._session.add(row)
        await self._session.flush()
        record = await self.get(row.id)
        assert record is not None
        return record

    async def update(self, launch_id: str, values: dict[str, Any]) -> LaunchRecord:
        await self._session.execute(
            update(ProductLaunch).where(ProductLaunch.id == launch_id).values(**values)
        )
        await self._session.flush()
        record = await self.get(launch_id)
        assert record is not None
        return record
