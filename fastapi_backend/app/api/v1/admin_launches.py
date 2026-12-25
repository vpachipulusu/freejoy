"""Admin product launches API: list, create, read, update and publish lifecycle."""

from typing import Annotated

from fastapi import Depends, Query, Response

from app.api.admin import AuditorDep, require_admin
from app.api.deps import SessionDep
from app.api.v1.admin_catalogue_common import (
    IdText,
    ResourceId,
    admin_router,
    catalogue_http_error,
    no_store,
)
from app.api.v1.admin_launches_schemas import (
    CreateLaunchRequest,
    LaunchAdminResponse,
    LaunchesAdminPage,
    LaunchesAdminPageResponse,
    UpdateLaunchRequest,
    launch_admin_out,
)
from app.core.permissions import AdminContext
from app.models.platform.product_launch import LaunchStatus
from app.repositories.admin_launches import AdminLaunchRepository, LaunchFilters
from app.repositories.retailer_catalogue import RetailerCatalogueRepository
from app.services.admin_catalogue_common import MAX_PAGE_SIZE
from app.services.admin_catalogue_errors import CatalogueError
from app.services.admin_launches import AdminLaunchService

router = admin_router("/v1/admin/launches", "admin-launches")

ReadAdmin = Annotated[AdminContext, Depends(require_admin("offers.read"))]
WriteAdmin = Annotated[AdminContext, Depends(require_admin("offers.write"))]
PublishAdmin = Annotated[AdminContext, Depends(require_admin("offers.publish"))]


def get_launch_service(session: SessionDep, auditor: AuditorDep) -> AdminLaunchService:
    return AdminLaunchService(
        AdminLaunchRepository(session),
        session,
        auditor,
        retailer_contradiction=RetailerCatalogueRepository(
            session
        ).launch_has_contradiction,
    )


ServiceDep = Annotated[AdminLaunchService, Depends(get_launch_service)]


@router.get("", response_model=LaunchesAdminPageResponse)
async def admin_list_launches(
    response: Response,
    _admin: ReadAdmin,
    service: ServiceDep,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = 20,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
    search: Annotated[str | None, Query(min_length=1, max_length=100)] = None,
    status: LaunchStatus | None = None,
    merchant_id: Annotated[IdText | None, Query()] = None,
    featured: bool | None = None,
) -> LaunchesAdminPageResponse:
    no_store(response)
    page = await service.list_launches(
        LaunchFilters(search, status, merchant_id, featured), limit, offset
    )
    return LaunchesAdminPageResponse(
        data=LaunchesAdminPage(
            launches=[launch_admin_out(item) for item in page.launches],
            total_count=page.total_count,
            limit=limit,
            offset=offset,
        )
    )


@router.post("", response_model=LaunchAdminResponse, status_code=201)
async def admin_create_launch(
    body: CreateLaunchRequest,
    response: Response,
    admin: WriteAdmin,
    service: ServiceDep,
) -> LaunchAdminResponse:
    no_store(response)
    try:
        record = await service.create_launch(admin, body.model_dump())
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return LaunchAdminResponse(data=launch_admin_out(record))


@router.get("/{launch_id}", response_model=LaunchAdminResponse)
async def admin_read_launch(
    launch_id: ResourceId,
    response: Response,
    _admin: ReadAdmin,
    service: ServiceDep,
) -> LaunchAdminResponse:
    no_store(response)
    try:
        record = await service.get_launch(launch_id)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return LaunchAdminResponse(data=launch_admin_out(record))


@router.patch("/{launch_id}", response_model=LaunchAdminResponse)
async def admin_update_launch(
    launch_id: ResourceId,
    body: UpdateLaunchRequest,
    response: Response,
    admin: WriteAdmin,
    service: ServiceDep,
) -> LaunchAdminResponse:
    no_store(response)
    try:
        changes = body.model_dump(exclude_unset=True)
        record = await service.update_launch(admin, launch_id, changes)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return LaunchAdminResponse(data=launch_admin_out(record))


@router.post("/{launch_id}/publish", response_model=LaunchAdminResponse)
async def admin_publish_launch(
    launch_id: ResourceId,
    response: Response,
    admin: PublishAdmin,
    service: ServiceDep,
) -> LaunchAdminResponse:
    no_store(response)
    try:
        record = await service.publish_launch(admin, launch_id)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return LaunchAdminResponse(data=launch_admin_out(record))


@router.post("/{launch_id}/unpublish", response_model=LaunchAdminResponse)
async def admin_unpublish_launch(
    launch_id: ResourceId,
    response: Response,
    admin: PublishAdmin,
    service: ServiceDep,
) -> LaunchAdminResponse:
    no_store(response)
    try:
        record = await service.unpublish_launch(admin, launch_id)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return LaunchAdminResponse(data=launch_admin_out(record))


@router.post("/{launch_id}/archive", response_model=LaunchAdminResponse)
async def admin_archive_launch(
    launch_id: ResourceId,
    response: Response,
    admin: PublishAdmin,
    service: ServiceDep,
) -> LaunchAdminResponse:
    no_store(response)
    try:
        record = await service.archive_launch(admin, launch_id)
    except CatalogueError as exc:
        raise catalogue_http_error(exc) from None
    return LaunchAdminResponse(data=launch_admin_out(record))
