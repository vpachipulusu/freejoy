"""Published Awin products for the public website."""

from typing import Annotated, Any
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Response

from app.api.auth import require_internal_key
from app.api.deps import SessionDep
from app.api.http_cache import etag_for, matches
from app.api.rate_limit import RATE_LIMIT_RESPONSES, limit_by_client_ip
from app.api.v1.catalogue_products_schemas import (
    ProductDestinationData,
    ProductDestinationResponse,
    ProductListResponse,
    product_list_response,
)
from app.core.affiliate_hosts import host_matches
from app.core.catalogue_urls import InvalidUrl, validate_https_url
from app.core.errors import ErrorResponse
from app.core.rate_limit import PUBLIC_CATALOGUE_POLICY
from app.repositories.catalogue import MAX_PAGE_SIZE
from app.repositories.products import ProductRepository
from app.services.catalogue_products import CatalogueProductService

CACHE_CONTROL = "private, max-age=60"
DEFAULT_PRODUCT_PAGE_SIZE = 24
NOT_MODIFIED: dict[int | str, dict[str, Any]] = {
    304: {"description": "Not modified (If-None-Match matched)"}
}

router = APIRouter(
    prefix="/v1/catalogue/products",
    tags=["catalogue products"],
    dependencies=[
        Depends(require_internal_key),
        Depends(limit_by_client_ip(PUBLIC_CATALOGUE_POLICY)),
    ],
    responses={**RATE_LIMIT_RESPONSES, 401: {"model": ErrorResponse}},
)


def get_product_service(session: SessionDep) -> CatalogueProductService:
    return CatalogueProductService(ProductRepository(session))


ServiceDep = Annotated[CatalogueProductService, Depends(get_product_service)]
IfNoneMatch = Annotated[str | None, Header(description="ETag from an earlier response")]
ProductIdPath = Annotated[str, Path(pattern=r"^[A-Za-z0-9_-]{1,64}$")]


@router.get(
    "",
    response_model=ProductListResponse,
    summary="List published products",
    responses=NOT_MODIFIED,
)
async def list_products(
    service: ServiceDep,
    if_none_match: IfNoneMatch = None,
    locale: Annotated[
        str | None,
        Query(min_length=5, max_length=5, pattern=r"^[a-z]{2}_[A-Z]{2}$"),
    ] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PRODUCT_PAGE_SIZE,
    offset: Annotated[int, Query(ge=0, le=10_000)] = 0,
) -> Response:
    page = await service.list_products(locale, limit, offset)
    body = product_list_response(page.products, page.total_count, limit, offset)
    content = body.model_dump_json()
    etag = etag_for(content.encode())
    headers = {"Cache-Control": CACHE_CONTROL, "ETag": etag}
    if matches(if_none_match, etag):
        return Response(status_code=304, headers=headers)
    return Response(
        content,
        media_type="application/json",
        headers=headers,
    )


@router.get(
    "/{product_id}/destination",
    response_model=ProductDestinationResponse,
    summary="Resolve a published product's affiliate destination",
    responses={404: {"model": ErrorResponse}},
)
async def product_destination(
    product_id: ProductIdPath,
    service: ServiceDep,
) -> Response:
    """Return a destination only for a published item, for the first-party redirect route."""
    product = await service.get_product(product_id)
    if product is None or product.tracking_url is None:
        raise HTTPException(
            404, "Product not found", headers={"Cache-Control": "no-store"}
        )
    try:
        destination = validate_https_url(product.tracking_url)
    except InvalidUrl:
        raise HTTPException(
            404, "Product not found", headers={"Cache-Control": "no-store"}
        ) from None
    host = urlsplit(destination).hostname or ""
    if not host_matches(host, frozenset({"awin1.com"})):
        raise HTTPException(
            404, "Product not found", headers={"Cache-Control": "no-store"}
        )
    body = ProductDestinationResponse(
        data=ProductDestinationData(destination_url=destination)
    )
    return Response(
        body.model_dump_json(),
        media_type="application/json",
        headers={"Cache-Control": "no-store"},
    )
