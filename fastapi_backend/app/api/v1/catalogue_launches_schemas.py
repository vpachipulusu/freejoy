"""Response schemas for the public ``/v1/catalogue/launches`` endpoints."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel

from app.models.platform.product_launch import LaunchStage
from app.repositories.catalogue_launches import (
    LaunchMerchantFacet,
    PublicLaunchPage,
    PublicLaunchRecord,
)
from app.services.catalogue_launches import PublicLaunchDetail


class PublicLaunchFeature(BaseModel):
    title: str
    detail: str


class PublicLaunchSpec(BaseModel):
    label: str
    value: str


class PublicLaunchImage(BaseModel):
    url: str
    alt: str


class PublicLaunchMerchant(BaseModel):
    id: str
    name: str
    slug: str
    website: str | None
    logo_url: str | None


class PublicLaunchCategory(BaseModel):
    id: str
    name: str
    slug: str
    short_name: str


class PublicLaunchData(BaseModel):
    id: str
    title: str
    slug: str
    tagline: str
    description: list[str]
    merchant: PublicLaunchMerchant
    category: PublicLaunchCategory | None
    launch_stage: LaunchStage
    launch_date: date | None
    key_features: list[PublicLaunchFeature]
    specs: list[PublicLaunchSpec]
    price_minor: int | None
    currency: str | None
    hero_image_url: str | None
    hero_image_alt: str | None
    gallery_images: list[PublicLaunchImage]
    cta_url: str
    cta_label: str
    is_sponsored: bool
    featured: bool
    promote_in_banner: bool
    published_at: datetime | None
    updated_at: datetime


class PublicLaunchMerchantFacet(BaseModel):
    slug: str
    name: str


class PublicLaunchListData(BaseModel):
    launches: list[PublicLaunchData]
    total_count: int
    limit: int
    offset: int
    merchants: list[PublicLaunchMerchantFacet]


class PublicLaunchListResponse(BaseModel):
    success: Literal[True] = True
    data: PublicLaunchListData


class PublicLaunchDetailData(BaseModel):
    launch: PublicLaunchData
    related: list[PublicLaunchData]


class PublicLaunchDetailResponse(BaseModel):
    success: Literal[True] = True
    data: PublicLaunchDetailData


def public_launch_data(record: PublicLaunchRecord) -> PublicLaunchData:
    return PublicLaunchData(
        id=record.id,
        title=record.title,
        slug=record.slug,
        tagline=record.tagline,
        description=list(record.description),
        merchant=PublicLaunchMerchant(
            id=record.merchant.id,
            name=record.merchant.name,
            slug=record.merchant.slug,
            website=record.merchant.website,
            logo_url=record.merchant.logo_url,
        ),
        category=(
            PublicLaunchCategory(
                id=record.category.id,
                name=record.category.name,
                slug=record.category.slug,
                short_name=record.category.short_name,
            )
            if record.category is not None
            else None
        ),
        launch_stage=record.launch_stage,
        launch_date=record.launch_date,
        key_features=[PublicLaunchFeature(**item) for item in record.key_features],
        specs=[PublicLaunchSpec(**item) for item in record.specs],
        price_minor=record.price_minor,
        currency=record.currency,
        hero_image_url=record.hero_image_url,
        hero_image_alt=record.hero_image_alt,
        gallery_images=[PublicLaunchImage(**item) for item in record.gallery_images],
        cta_url=record.cta_url,
        cta_label=record.cta_label,
        is_sponsored=record.is_sponsored,
        featured=record.featured,
        promote_in_banner=record.promote_in_banner,
        published_at=record.published_at,
        updated_at=record.updated_at,
    )


def _merchant_facet(facet: LaunchMerchantFacet) -> PublicLaunchMerchantFacet:
    return PublicLaunchMerchantFacet(slug=facet.slug, name=facet.name)


def launch_list_response(
    page: PublicLaunchPage, limit: int, offset: int
) -> PublicLaunchListResponse:
    return PublicLaunchListResponse(
        data=PublicLaunchListData(
            launches=[public_launch_data(item) for item in page.launches],
            total_count=page.total_count,
            limit=limit,
            offset=offset,
            merchants=[_merchant_facet(m) for m in page.merchants],
        )
    )


def launch_detail_response(detail: PublicLaunchDetail) -> PublicLaunchDetailResponse:
    return PublicLaunchDetailResponse(
        data=PublicLaunchDetailData(
            launch=public_launch_data(detail.launch),
            related=[public_launch_data(item) for item in detail.related],
        )
    )
