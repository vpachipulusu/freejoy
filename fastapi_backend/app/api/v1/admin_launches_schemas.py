"""Request and response schemas for ``/v1/admin/launches``."""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.api.v1.admin_catalogue_common import (
    IdText,
    SlugText,
    UrlText,
    line,
    paragraph,
)
from app.models.platform.offer import CommercialBasis
from app.models.platform.product_launch import LaunchStage, LaunchStatus
from app.repositories.admin_launches import LaunchRecord

CurrencyText = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=3, max_length=3, pattern=r"^[A-Za-z]{3}$"
    ),
]
ParagraphText = Annotated[str, paragraph(2000)]


class FeatureItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, line(120)]
    detail: Annotated[str, paragraph(500)]


class SpecItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: Annotated[str, line(80)]
    value: Annotated[str, line(200)]


class GalleryImageItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: UrlText
    alt: Annotated[str, line(200)]


class CreateLaunchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, line(150)]
    slug: SlugText | None = None
    tagline: Annotated[str, line(240)]
    description: list[ParagraphText] = Field(default_factory=list, max_length=20)
    merchant_id: IdText
    category_id: IdText | None = None
    launch_stage: LaunchStage = LaunchStage.JUST_LAUNCHED
    launch_date: date | None = None
    key_features: list[FeatureItem] = Field(default_factory=list, max_length=20)
    specs: list[SpecItem] = Field(default_factory=list, max_length=30)
    price_minor: int | None = Field(default=None, ge=0, le=100_000_000_000)
    currency: CurrencyText | None = None
    hero_image_url: UrlText | None = None
    hero_image_alt: Annotated[str, line(200)] | None = None
    gallery_images: list[GalleryImageItem] = Field(default_factory=list, max_length=12)
    cta_url: UrlText
    cta_label: Annotated[str, line(60)] = "Learn more"
    commercial_basis: CommercialBasis
    featured: bool = False
    promote_in_banner: bool = False


class UpdateLaunchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, line(150)] | None = None
    tagline: Annotated[str, line(240)] | None = None
    description: list[ParagraphText] | None = Field(default=None, max_length=20)
    merchant_id: IdText | None = None
    category_id: IdText | None = None
    launch_stage: LaunchStage | None = None
    launch_date: date | None = None
    key_features: list[FeatureItem] | None = Field(default=None, max_length=20)
    specs: list[SpecItem] | None = Field(default=None, max_length=30)
    price_minor: int | None = Field(default=None, ge=0, le=100_000_000_000)
    currency: CurrencyText | None = None
    hero_image_url: UrlText | None = None
    hero_image_alt: Annotated[str, line(200)] | None = None
    gallery_images: list[GalleryImageItem] | None = Field(default=None, max_length=12)
    cta_url: UrlText | None = None
    cta_label: Annotated[str, line(60)] | None = None
    commercial_basis: CommercialBasis | None = None
    featured: bool | None = None
    promote_in_banner: bool | None = None


class LaunchAdminData(BaseModel):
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
    key_features: list[FeatureItem]
    specs: list[SpecItem]
    price_minor: int | None
    currency: str | None
    hero_image_url: str | None
    hero_image_alt: str | None
    gallery_images: list[GalleryImageItem]
    cta_url: str
    cta_label: str
    commercial_basis: CommercialBasis
    status: LaunchStatus
    featured: bool
    promote_in_banner: bool
    published_at: datetime | None
    created_at: datetime
    updated_at: datetime


class LaunchAdminResponse(BaseModel):
    success: Literal[True] = True
    data: LaunchAdminData


class LaunchesAdminPage(BaseModel):
    launches: list[LaunchAdminData]
    total_count: int
    limit: int
    offset: int


class LaunchesAdminPageResponse(BaseModel):
    success: Literal[True] = True
    data: LaunchesAdminPage


def launch_admin_out(record: LaunchRecord) -> LaunchAdminData:
    return LaunchAdminData(
        id=record.id,
        title=record.title,
        slug=record.slug,
        tagline=record.tagline,
        description=list(record.description),
        merchant_id=record.merchant_id,
        merchant_name=record.merchant_name,
        merchant_slug=record.merchant_slug,
        category_id=record.category_id,
        category_name=record.category_name,
        category_slug=record.category_slug,
        launch_stage=record.launch_stage,
        launch_date=record.launch_date,
        key_features=[FeatureItem(**item) for item in record.key_features],
        specs=[SpecItem(**item) for item in record.specs],
        price_minor=record.price_minor,
        currency=record.currency,
        hero_image_url=record.hero_image_url,
        hero_image_alt=record.hero_image_alt,
        gallery_images=[GalleryImageItem(**item) for item in record.gallery_images],
        cta_url=record.cta_url,
        cta_label=record.cta_label,
        commercial_basis=record.commercial_basis,
        status=record.status,
        featured=record.featured,
        promote_in_banner=record.promote_in_banner,
        published_at=record.published_at,
        created_at=record.created_at,
        updated_at=record.updated_at,
    )
