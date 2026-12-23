"""Admin product review, edits and explicit publish/archive actions."""

from typing import Annotated

from fastapi import Depends, Query, Response

from app.api.admin import AuditorDep, require_admin
from app.api.deps import SessionDep, UrlProbeDep
from app.api.v1.admin_catalogue_common import (
    ResourceId,
    admin_router,
    catalogue_http_error,
    no_store,
)
from app.api.v1.admin_products_schemas import (
    BulkPublishProductFailure,
    BulkPublishProductResult,
    BulkPublishProductsData,
    BulkPublishProductsRequest,
    BulkPublishProductsResponse,
    BulkPublishProductSuccess,
    ProductAdminResponse,
    ProductsAdminPage,
    ProductsAdminPageResponse,
    ProductTransitionRequest,
    UpdateProductRequest,
    product_admin_data,
)
from app.core.permissions import AdminContext
from app.models.platform.product import ProductStatus
from app.repositories.products import ProductRepository
from app.services.admin_catalogue_common import MAX_PAGE_SIZE
from app.services.admin_catalogue_errors import CatalogueError
from app.services.admin_products import AdminProductService
from app.services.product_fingerprint import product_review_token

router = admin_router("/v1/admin/products", "admin-products")
ReadAdmin = Annotated[AdminContext, Depends(require_admin("offers.read"))]
WriteAdmin = Annotated[AdminContext, Depends(require_admin("offers.write"))]
PublishAdmin = Annotated[AdminContext, Depends(require_admin("offers.publish"))]


def get_product_service(
    session: SessionDep, auditor: AuditorDep
) -> AdminProductService:
    return AdminProductService(ProductRepository(session), session, auditor)


ServiceDep = Annotated[AdminProductService, Depends(get_product_service)]


@router.get("", response_model=ProductsAdminPageResponse)
async def admin_list_products(
    response: Response,
    _admin: ReadAdmin,
    service: ServiceDep,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = 20,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
    status: ProductStatus | None = None,
    locale: Annotated[
        str | None,
        Query(min_length=5, max_length=5, pattern=r"^[a-z]{2}_[A-Z]{2}$"),
    ] = None,
    q: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
) -> ProductsAdminPageResponse:
    no_store(response)
    page = await service.list_products(status, locale, q, limit, offset)
    return ProductsAdminPageResponse(
        data=ProductsAdminPage(
            items=[
                product_admin_data(item, product_review_token(item))
                for item in page.products
            ],
            total_count=page.total_count,
            limit=limit,
            offset=offset,
        )
    )


@router.post("/bulk-publish", response_model=BulkPublishProductsResponse)
async def admin_bulk_publish_products(
    body: BulkPublishProductsRequest,
    response: Response,
    admin: PublishAdmin,
    service: ServiceDep,
    probe: UrlProbeDep,
) -> BulkPublishProductsResponse:
    no_store(response)
    results: list[BulkPublishProductResult] = []
    for item in body.items:
        try:
            detail = await service.publish_product_checked(
                admin, item.product_id, item.review_token, probe
            )
        except CatalogueError as exc:
            error = catalogue_http_error(exc)
            results.append(
                BulkPublishProductFailure(
                    product_id=item.product_id,
                    code=getattr(error, "code", exc.code),
                    error=str(error.detail),
                )
            )
        else:
            results.append(
                BulkPublishProductSuccess(
                    product_id=item.product_id,
                    data=product_admin_data(detail.product, detail.review_token),
                )
            )
    return BulkPublishProductsResponse(data=BulkPublishProductsData(items=results))


@router.get("/{product_id}", response_model=ProductAdminResponse)
async def admin_read_product(
    product_id: ResourceId,
    response: Response,
    _admin: ReadAdmin,
    service: ServiceDep,
) -> ProductAdminResponse:
    no_store(response)
    try:
        detail = await service.get_product(product_id)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return ProductAdminResponse(
        data=product_admin_data(detail.product, detail.review_token)
    )


@router.patch("/{product_id}", response_model=ProductAdminResponse)
async def admin_update_product(
    product_id: ResourceId,
    body: UpdateProductRequest,
    response: Response,
    admin: WriteAdmin,
    service: ServiceDep,
) -> ProductAdminResponse:
    no_store(response)
    try:
        changes = body.model_dump(exclude_unset=True, exclude={"review_token"})
        detail = await service.update_product(
            admin, product_id, changes, body.review_token
        )
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return ProductAdminResponse(
        data=product_admin_data(detail.product, detail.review_token)
    )


@router.post("/{product_id}/publish", response_model=ProductAdminResponse)
async def admin_publish_product(
    product_id: ResourceId,
    body: ProductTransitionRequest,
    response: Response,
    admin: PublishAdmin,
    service: ServiceDep,
) -> ProductAdminResponse:
    no_store(response)
    try:
        detail = await service.publish_product(admin, product_id, body.review_token)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return ProductAdminResponse(
        data=product_admin_data(detail.product, detail.review_token)
    )


@router.post("/{product_id}/archive", response_model=ProductAdminResponse)
async def admin_archive_product(
    product_id: ResourceId,
    body: ProductTransitionRequest,
    response: Response,
    admin: PublishAdmin,
    service: ServiceDep,
) -> ProductAdminResponse:
    no_store(response)
    try:
        detail = await service.archive_product(admin, product_id, body.review_token)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return ProductAdminResponse(
        data=product_admin_data(detail.product, detail.review_token)
    )


@router.post("/{product_id}/dismiss-source-change", response_model=ProductAdminResponse)
async def admin_dismiss_product_source_change(
    product_id: ResourceId,
    body: ProductTransitionRequest,
    response: Response,
    admin: PublishAdmin,
    service: ServiceDep,
) -> ProductAdminResponse:
    no_store(response)
    try:
        detail = await service.dismiss_source_change(
            admin, product_id, body.review_token
        )
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return ProductAdminResponse(
        data=product_admin_data(detail.product, detail.review_token)
    )
