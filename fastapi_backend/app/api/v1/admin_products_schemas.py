"""Admin response and write contracts for product review."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.api.v1.admin_catalogue_common import LINE_PATTERN, PARAGRAPH_PATTERN
from app.models.platform.product import ProductStatus
from app.repositories.products import ProductRecord

ReviewToken = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
Availability = Literal["IN_STOCK", "OUT_OF_STOCK", "PREORDER", "BACKORDER"]


class ProductAdminData(BaseModel):
    id: str
    external_id: str
    category_id: str
    category_review_required: bool
    google_product_category: str | None
    product_type: str | None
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
    advertiser_ids: list[str]
    tracking_url: str | None
    join_url: str | None
    status: ProductStatus
    source_changed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    review_token: ReviewToken


class ProductAdminResponse(BaseModel):
    success: Literal[True] = True
    data: ProductAdminData


class ProductsAdminPage(BaseModel):
    items: list[ProductAdminData]
    total_count: int
    limit: int
    offset: int


class ProductsAdminPageResponse(BaseModel):
    success: Literal[True] = True
    data: ProductsAdminPage


class UpdateProductRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    review_token: ReviewToken
    category_id: (
        Annotated[
            str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)
        ]
        | None
    ) = None

    @field_validator("category_id", mode="before")
    @classmethod
    def reject_null_category(cls, value: object) -> object:
        if value is None:
            raise ValueError("category_id cannot be null")
        return value

    title: Annotated[
        str | None,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=150,
            pattern=LINE_PATTERN,
        ),
    ] = None

    @field_validator("title", mode="before")
    @classmethod
    def reject_null_title(cls, value: object) -> object:
        if value is None:
            raise ValueError("title cannot be null")
        return value

    description: Annotated[
        str | None, StringConstraints(max_length=5000, pattern=PARAGRAPH_PATTERN)
    ] = None
    brand: Annotated[
        str | None, StringConstraints(max_length=500, pattern=LINE_PATTERN)
    ] = None
    price_minor: int | None = Field(default=None, ge=0)
    currency: Annotated[str | None, StringConstraints(pattern=r"^[A-Z]{3}$")] = None
    availability: Availability | None = None
    condition: Annotated[
        str | None, StringConstraints(max_length=500, pattern=LINE_PATTERN)
    ] = None
    source_url: Annotated[str | None, StringConstraints(max_length=2048)] = None
    image_url: Annotated[str | None, StringConstraints(max_length=2048)] = None
    tracking_url: Annotated[str | None, StringConstraints(max_length=2048)] = None
    join_url: Annotated[str | None, StringConstraints(max_length=2048)] = None


class ProductTransitionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    review_token: ReviewToken


class BulkPublishProductItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_id: Annotated[
        str,
        StringConstraints(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_-]+$"),
    ]
    review_token: ReviewToken


class BulkPublishProductsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[BulkPublishProductItem] = Field(min_length=1, max_length=20)

    @field_validator("items")
    @classmethod
    def unique_product_ids(
        cls, items: list[BulkPublishProductItem]
    ) -> list[BulkPublishProductItem]:
        ids = [item.product_id for item in items]
        if len(set(ids)) != len(ids):
            raise ValueError("Product ids must be unique")
        return items


class BulkPublishProductSuccess(BaseModel):
    product_id: str
    success: Literal[True] = True
    data: ProductAdminData


class BulkPublishProductFailure(BaseModel):
    product_id: str
    success: Literal[False] = False
    code: str
    error: str


BulkPublishProductResult = Annotated[
    BulkPublishProductSuccess | BulkPublishProductFailure,
    Field(discriminator="success"),
]


class BulkPublishProductsData(BaseModel):
    items: list[BulkPublishProductResult]


class BulkPublishProductsResponse(BaseModel):
    success: Literal[True] = True
    data: BulkPublishProductsData


def product_admin_data(product: ProductRecord, review_token: str) -> ProductAdminData:
    return ProductAdminData(
        id=product.id,
        external_id=product.external_id,
        category_id=product.category_id,
        category_review_required=product.category_review_required,
        google_product_category=product.google_product_category,
        product_type=product.product_type,
        locale=product.locale,
        product_id=product.product_id,
        title=product.title,
        description=product.description,
        brand=product.brand,
        gtin=product.gtin,
        mpn=product.mpn,
        price_minor=product.price_minor,
        currency=product.currency,
        availability=product.availability,
        condition=product.condition,
        source_url=product.source_url,
        image_url=product.image_url,
        advertiser_ids=product.advertiser_ids,
        tracking_url=product.tracking_url,
        join_url=product.join_url,
        status=product.status,
        source_changed_at=product.source_changed_at,
        created_at=product.created_at,
        updated_at=product.updated_at,
        review_token=review_token,
    )
