"""Public catalogue queries for published product launches."""

from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy import ColumnElement, case, func, or_, select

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
class PublicMerchantInfo:
    id: str
    name: str
    slug: str
    website: str | None
    logo_url: str | None


@dataclass(frozen=True)
class PublicCategoryInfo:
    id: str
    name: str
    slug: str
    short_name: str


@dataclass(frozen=True)
class PublicLaunchRecord:
    id: str
    title: str
    slug: str
    tagline: str
    description: list[str]
    merchant: PublicMerchantInfo
    category: PublicCategoryInfo | None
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
    is_sponsored: bool
    featured: bool
    promote_in_banner: bool
    published_at: datetime | None
    updated_at: datetime


@dataclass(frozen=True)
class LaunchMerchantFacet:
    slug: str
    name: str


@dataclass(frozen=True)
class PublicLaunchFilters:
    merchant_slug: str | None = None
    category_slug: str | None = None
    stage: LaunchStage | None = None
    featured: bool | None = None
    banner: bool | None = None
    query: str | None = None


@dataclass(frozen=True)
class PublicLaunchPage:
    launches: list[PublicLaunchRecord]
    total_count: int
    merchants: list[LaunchMerchantFacet]


def _to_public_record(
    row: ProductLaunch,
    merchant: Merchant,
    category: Category | None,
) -> PublicLaunchRecord:
    return PublicLaunchRecord(
        id=row.id,
        title=row.title,
        slug=row.slug,
        tagline=row.tagline,
        description=list(row.description or []),
        merchant=PublicMerchantInfo(
            id=merchant.id,
            name=merchant.name,
            slug=merchant.slug,
            website=merchant.website,
            logo_url=merchant.logo_url,
        ),
        category=(
            PublicCategoryInfo(
                id=category.id,
                name=category.name,
                slug=category.slug,
                short_name=category.short_name,
            )
            if category is not None and category.enabled
            else None
        ),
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
        is_sponsored=row.commercial_basis == CommercialBasis.SPONSORED,
        featured=row.featured,
        promote_in_banner=row.promote_in_banner,
        published_at=row.published_at,
        updated_at=row.updated_at,
    )


def _live_predicates() -> list[ColumnElement[bool]]:
    return [
        ProductLaunch.status == LaunchStatus.PUBLISHED,
        Merchant.active.is_(True),
    ]


class CatalogueLaunchRepository(BaseRepository):
    async def list_launches(
        self, filters: PublicLaunchFilters, limit: int, offset: int
    ) -> PublicLaunchPage:
        predicates = _live_predicates()
        if filters.merchant_slug:
            predicates.append(Merchant.slug == filters.merchant_slug)
        if filters.category_slug:
            predicates.append(Category.slug == filters.category_slug)
            predicates.append(Category.enabled.is_(True))
        if filters.stage is not None:
            predicates.append(ProductLaunch.launch_stage == filters.stage)
        if filters.featured is not None:
            predicates.append(ProductLaunch.featured.is_(filters.featured))
        if filters.banner is not None:
            predicates.append(ProductLaunch.promote_in_banner.is_(filters.banner))
        if filters.query:
            pattern = f"%{escape_like(filters.query.strip())}%"
            predicates.append(
                or_(
                    ProductLaunch.title.ilike(pattern, escape="\\"),
                    ProductLaunch.tagline.ilike(pattern, escape="\\"),
                    Merchant.name.ilike(pattern, escape="\\"),
                )
            )

        count_stmt = (
            select(func.count(ProductLaunch.id))
            .join(Merchant, Merchant.id == ProductLaunch.merchant_id)
            .outerjoin(Category, Category.id == ProductLaunch.category_id)
            .where(*predicates)
        )
        total_count = int((await self._session.execute(count_stmt)).scalar_one())

        merchants_stmt = (
            select(Merchant.slug, Merchant.name)
            .join(ProductLaunch, ProductLaunch.merchant_id == Merchant.id)
            .where(*_live_predicates())
            .distinct()
            .order_by(Merchant.name.asc())
        )
        merchant_rows = (await self._session.execute(merchants_stmt)).all()
        merchants = [
            LaunchMerchantFacet(slug=m_slug, name=m_name)
            for m_slug, m_name in merchant_rows
        ]

        if total_count == 0:
            return PublicLaunchPage(launches=[], total_count=0, merchants=merchants)

        stmt = (
            select(ProductLaunch, Merchant, Category)
            .join(Merchant, Merchant.id == ProductLaunch.merchant_id)
            .outerjoin(Category, Category.id == ProductLaunch.category_id)
            .where(*predicates)
            .order_by(
                ProductLaunch.featured.desc(),
                ProductLaunch.published_at.desc().nullslast(),
                ProductLaunch.created_at.desc(),
                ProductLaunch.id.desc(),
            )
            .limit(limit)
            .offset(offset)
        )
        rows = (await self._session.execute(stmt)).all()
        launches = [
            _to_public_record(row, merchant, category)
            for row, merchant, category in rows
        ]
        return PublicLaunchPage(
            launches=launches, total_count=total_count, merchants=merchants
        )

    async def get_by_slug(self, slug: str) -> PublicLaunchRecord | None:
        stmt = (
            select(ProductLaunch, Merchant, Category)
            .join(Merchant, Merchant.id == ProductLaunch.merchant_id)
            .outerjoin(Category, Category.id == ProductLaunch.category_id)
            .where(*_live_predicates(), ProductLaunch.slug == slug)
        )
        result = (await self._session.execute(stmt)).one_or_none()
        if result is None:
            return None
        row, merchant, category = result
        return _to_public_record(row, merchant, category)

    async def list_related(
        self,
        launch_id: str,
        merchant_id: str,
        category_id: str | None,
        limit: int = 3,
    ) -> list[PublicLaunchRecord]:
        rank = case(
            (
                ProductLaunch.category_id == category_id
                if category_id is not None
                else ProductLaunch.id == "",
                0,
            ),
            (ProductLaunch.merchant_id == merchant_id, 1),
            else_=2,
        )
        stmt = (
            select(ProductLaunch, Merchant, Category)
            .join(Merchant, Merchant.id == ProductLaunch.merchant_id)
            .outerjoin(Category, Category.id == ProductLaunch.category_id)
            .where(*_live_predicates(), ProductLaunch.id != launch_id)
            .order_by(
                rank.asc(),
                ProductLaunch.featured.desc(),
                ProductLaunch.published_at.desc().nullslast(),
                ProductLaunch.created_at.desc(),
            )
            .limit(limit)
        )
        rows = (await self._session.execute(stmt)).all()
        return [
            _to_public_record(row, merchant, category)
            for row, merchant, category in rows
        ]
