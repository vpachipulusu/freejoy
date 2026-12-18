"""Public catalogue product launches: ``/v1/catalogue/launches`` and ``/{slug}``."""

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, Path, Query, Response

from app.api.auth import require_internal_key
from app.api.deps import SessionDep
from app.api.http_cache import etag_for, matches
from app.api.rate_limit import RATE_LIMIT_RESPONSES, limit_by_client_ip
from app.api.v1.catalogue_launches_schemas import (
    PublicLaunchDetailResponse,
    PublicLaunchListResponse,
    launch_detail_response,
    launch_list_response,
)
from app.core.errors import CodedHTTPException, ErrorResponse
from app.core.rate_limit import PUBLIC_CATALOGUE_POLICY
from app.models.platform.product_launch import LaunchStage
from app.repositories.catalogue import MAX_PAGE_SIZE
from app.repositories.catalogue_launches import (
    CatalogueLaunchRepository,
    PublicLaunchFilters,
)
from app.services.catalogue_launches import CatalogueLaunchService

CACHE_CONTROL = "private, max-age=60"
LAUNCH_NOT_FOUND = "launch_not_found"
DEFAULT_PAGE_SIZE = 12
MAX_OFFSET = 10_000
MAX_TEXT_LENGTH = 100

router = APIRouter(
    prefix="/v1/catalogue/launches",
    tags=["catalogue launches"],
    dependencies=[
        Depends(require_internal_key),
        Depends(limit_by_client_ip(PUBLIC_CATALOGUE_POLICY)),
    ],
    responses={**RATE_LIMIT_RESPONSES, 401: {"model": ErrorResponse}},
)


def get_launch_service(session: SessionDep) -> CatalogueLaunchService:
    return CatalogueLaunchService(CatalogueLaunchRepository(session))


ServiceDep = Annotated[CatalogueLaunchService, Depends(get_launch_service)]
IfNoneMatch = Annotated[str | None, Header(description="ETag from an earlier response")]
NOT_MODIFIED: dict[int | str, dict[str, Any]] = {
    304: {"description": "Not modified (If-None-Match matched)"}
}


def _cached_json(content: str, if_none_match: str | None) -> Response:
    etag = etag_for(content.encode())
    headers = {"Cache-Control": CACHE_CONTROL, "ETag": etag}
    if matches(if_none_match, etag):
        return Response(status_code=304, headers=headers)
    return Response(content, media_type="application/json", headers=headers)


@router.get(
    "",
    response_model=PublicLaunchListResponse,
    summary="List published product launches",
    responses=NOT_MODIFIED,
)
async def list_launches(
    service: ServiceDep,
    if_none_match: IfNoneMatch = None,
    merchant: Annotated[
        str | None, Query(max_length=MAX_TEXT_LENGTH, description="Merchant slug")
    ] = None,
    category: Annotated[
        str | None, Query(max_length=MAX_TEXT_LENGTH, description="Category slug")
    ] = None,
    stage: LaunchStage | None = None,
    featured: bool | None = None,
    banner: bool | None = None,
    q: Annotated[
        str | None,
        Query(
            max_length=MAX_TEXT_LENGTH,
            description="Matches title, tagline or merchant",
        ),
    ] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
    offset: Annotated[int, Query(ge=0, le=MAX_OFFSET)] = 0,
) -> Response:
    filters = PublicLaunchFilters(
        merchant_slug=merchant or None,
        category_slug=category or None,
        stage=stage,
        featured=featured,
        banner=banner,
        query=(q or "").strip() or None,
    )
    page = await service.list_launches(filters, limit, offset)
    body = launch_list_response(page, limit, offset)
    return _cached_json(body.model_dump_json(), if_none_match)


@router.get(
    "/{slug}",
    response_model=PublicLaunchDetailResponse,
    summary="Read one published product launch",
    responses={
        **NOT_MODIFIED,
        404: {"model": ErrorResponse, "description": "Not published or unknown"},
    },
)
async def read_launch(
    slug: Annotated[str, Path(min_length=1, max_length=MAX_TEXT_LENGTH)],
    service: ServiceDep,
    if_none_match: IfNoneMatch = None,
) -> Response:
    detail = await service.get_launch(slug)
    if detail is None:
        raise CodedHTTPException(404, "Product launch not found", LAUNCH_NOT_FOUND)
    body = launch_detail_response(detail)
    return _cached_json(body.model_dump_json(), if_none_match)
