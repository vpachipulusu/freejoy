"""Public response contracts for the published product catalogue."""

from typing import Literal

from pydantic import BaseModel

from app.repositories.products import ProductRecord


class ProductData(BaseModel):
    id: str
    locale: str
    product_id: str
    title: str
    description: str | None
    brand: str | None
    price_minor: int | None
    currency: str | None
    availability: str | None
    image_url: str | None
    earns_commission: Literal[True] = True


class ProductListData(BaseModel):
    items: list[ProductData]
    total: int
    limit: int
    offset: int


class ProductListResponse(BaseModel):
    success: Literal[True] = True
    data: ProductListData


class ProductDestinationData(BaseModel):
    destination_url: str


class ProductDestinationResponse(BaseModel):
    success: Literal[True] = True
    data: ProductDestinationData


def product_data(product: ProductRecord) -> ProductData:
    if product.tracking_url is None:  # public query excludes this state
        raise ValueError("published product has no affiliate link")
    return ProductData(
        id=product.id,
        locale=product.locale,
        product_id=product.product_id,
        title=product.title,
        description=product.description,
        brand=product.brand,
        price_minor=product.price_minor,
        currency=product.currency,
        availability=product.availability,
        image_url=product.image_url,
    )


def product_list_response(
    products: list[ProductRecord], total: int, limit: int, offset: int
) -> ProductListResponse:
    return ProductListResponse(
        data=ProductListData(
            items=[product_data(product) for product in products],
            total=total,
            limit=limit,
            offset=offset,
        )
    )
