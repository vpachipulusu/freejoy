from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from app.api.admin import AuditorDep, require_admin
from app.api.deps import SessionDep
from app.api.rate_limit import limit_by_subject
from app.api.v1.admin_catalogue_common import IdText, ResourceId, admin_router, no_store
from app.api.v1.auth import current_subject
from app.core.config import settings
from app.core.errors import ErrorResponse
from app.core.permissions import AdminContext
from app.core.rate_limit import ADMIN_RETAILER_DISCOVERY_POLICY
from app.core.retailer_sources import RETAILERS
from app.models.platform.retailer_discovery_candidate import (
    RetailerDiscoveryStatus,
)
from app.models.platform.retailer_run import (
    RetailerImportSetting,
    RetailerMode,
    RetailerRunStatus,
)
from app.repositories.retailer_discovery import RetailerDiscoveryRepository
from app.services.retailer_discovery import (
    BraveSearchClient,
    RetailerDiscoveryService,
    RetailerSearchError,
)
from app.services.retailer_runs import (
    MAX_RETAILERS,
    RetailerRequestError,
    RetailerRunService,
)

PREFIX = "/v1/admin/retailer-imports"
router = admin_router(PREFIX, "admin-retailer-imports")
ReadAdmin = Annotated[AdminContext, Depends(require_admin("offers.read"))]
WriteAdmin = Annotated[AdminContext, Depends(require_admin("offers.write"))]


class ApprovedRetailerPage(BaseModel):
    id: str
    label: str


class RetailerView(BaseModel):
    id: str
    name: str
    enabled: bool
    page_ids: list[str]
    approved_pages: list[ApprovedRetailerPage]
    last_success: datetime | None


class RetailerSettingsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = Field(strict=True)
    page_ids: list[IdText] = Field(max_length=20)


class RetailerRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: RetailerMode = "discover"
    dry_run: bool = Field(default=True, strict=True)
    retailer_ids: list[IdText] | None = Field(default=None, max_length=MAX_RETAILERS)
    request_id: UUID | None = None


class RetailerRunResult(BaseModel):
    status: Literal["succeeded", "partial", "failed", "skipped"]
    reason: str | None = None
    counts: dict[str, int]


class RetailerRun(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    mode: RetailerMode
    dry_run: bool
    retailer_ids: list[str]
    status: RetailerRunStatus
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    reason: str | None
    results: dict[str, RetailerRunResult]


class RetailerQueuedRun(BaseModel):
    id: str
    status: RetailerRunStatus
    status_url: str


class RetailerRunPage(BaseModel):
    items: list[RetailerRun]
    total: int


class RetailerResponse[T](BaseModel):
    success: Literal[True] = True
    data: T


def get_retailer_run_service(
    session: SessionDep, auditor: AuditorDep
) -> RetailerRunService:
    return RetailerRunService(session, auditor)


ServiceDep = Annotated[RetailerRunService, Depends(get_retailer_run_service)]


class RetailerDiscoveryCandidateView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    domain: str
    source_url: str
    title: str
    snippet: str | None
    query: str
    status: RetailerDiscoveryStatus
    first_seen_at: datetime
    last_seen_at: datetime
    reviewed_at: datetime | None


class RetailerDiscoveryPage(BaseModel):
    items: list[RetailerDiscoveryCandidateView]
    total: int
    limit: int
    offset: int


class RetailerDiscoverySearchData(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    results_seen: int
    unique_candidates: int
    new_candidates: int
    invalid_results: int
    storage_limit_reached: int


def get_retailer_discovery_service(
    session: SessionDep, auditor: AuditorDep
) -> RetailerDiscoveryService:
    return RetailerDiscoveryService(
        RetailerDiscoveryRepository(session),
        BraveSearchClient(settings.BRAVE_SEARCH_API_KEY),
        auditor,
    )


DiscoveryServiceDep = Annotated[
    RetailerDiscoveryService, Depends(get_retailer_discovery_service)
]

ERRORS = {
    "retailer_unknown": (404, "Retailer is not approved"),
    "invalid_pages": (422, "Choose approved page IDs; enabled retailers need a page"),
    "invalid_retailers": (422, "Choose a valid set of retailers"),
    "retailer_not_enabled": (422, "Choose enabled retailers with approved pages"),
    "request_conflict": (409, "Request ID already used with different options"),
    "queue_full": (429, "Too many outstanding retailer import runs"),
}


def _http_error(error: RetailerRequestError) -> HTTPException:
    status, message = ERRORS[error.reason]
    return HTTPException(status, message)


def _discovery_http_error(error: RetailerSearchError) -> HTTPException:
    errors = {
        "search_unconfigured": (503, "Retailer discovery is not configured"),
        "search_provider_unavailable": (
            502,
            "Retailer search is temporarily unavailable",
        ),
        "candidate_not_found": (404, "Retailer candidate not found"),
    }
    status, message = errors[error.code]
    return HTTPException(status, message)


@router.post(
    "/discovery/search",
    dependencies=[
        Depends(limit_by_subject(ADMIN_RETAILER_DISCOVERY_POLICY, current_subject))
    ],
    responses={
        429: {"model": ErrorResponse, "description": "Search limit reached"},
        502: {"model": ErrorResponse, "description": "Search provider unavailable"},
        503: {"model": ErrorResponse, "description": "Search is not configured"},
    },
)
async def admin_retailer_search_candidates(
    response: Response, admin: WriteAdmin, service: DiscoveryServiceDep
) -> RetailerResponse[RetailerDiscoverySearchData]:
    try:
        summary = await service.discover(admin)
    except RetailerSearchError as error:
        raise _discovery_http_error(error) from None
    no_store(response)
    return RetailerResponse(data=RetailerDiscoverySearchData.model_validate(summary))


@router.get("/discovery/candidates")
async def admin_retailer_list_candidates(
    response: Response,
    _admin: ReadAdmin,
    service: DiscoveryServiceDep,
    status: RetailerDiscoveryStatus | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
) -> RetailerResponse[RetailerDiscoveryPage]:
    no_store(response)
    rows, total = await service.store.list(status, limit, offset)
    return RetailerResponse(
        data=RetailerDiscoveryPage(
            items=[RetailerDiscoveryCandidateView.model_validate(row) for row in rows],
            total=total,
            limit=limit,
            offset=offset,
        )
    )


async def _review_retailer_candidate(
    candidate_id: str,
    status: RetailerDiscoveryStatus,
    response: Response,
    admin: AdminContext,
    service: RetailerDiscoveryService,
) -> RetailerResponse[RetailerDiscoveryCandidateView]:
    try:
        candidate = await service.review(admin, candidate_id, status)
    except RetailerSearchError as error:
        raise _discovery_http_error(error) from None
    no_store(response)
    return RetailerResponse(
        data=RetailerDiscoveryCandidateView.model_validate(candidate)
    )


@router.post("/discovery/candidates/{candidate_id}/approve")
async def admin_retailer_approve_candidate(
    candidate_id: ResourceId,
    response: Response,
    admin: WriteAdmin,
    service: DiscoveryServiceDep,
) -> RetailerResponse[RetailerDiscoveryCandidateView]:
    return await _review_retailer_candidate(
        candidate_id, "approved", response, admin, service
    )


@router.post("/discovery/candidates/{candidate_id}/skip")
async def admin_retailer_skip_candidate(
    candidate_id: ResourceId,
    response: Response,
    admin: WriteAdmin,
    service: DiscoveryServiceDep,
) -> RetailerResponse[RetailerDiscoveryCandidateView]:
    return await _review_retailer_candidate(
        candidate_id, "skipped", response, admin, service
    )


async def _view(
    retailer_id: str, setting: RetailerImportSetting | None, service: RetailerRunService
) -> RetailerView:
    source = RETAILERS[retailer_id]
    page_ids = (
        [page for page in setting.page_ids if page in source.pages] if setting else []
    )
    return RetailerView(
        id=retailer_id,
        name=source.name,
        enabled=bool(
            setting and setting.enabled and page_ids and page_ids == setting.page_ids
        ),
        page_ids=page_ids,
        approved_pages=[
            ApprovedRetailerPage(id=key, label=page.label)
            for key, page in source.pages.items()
        ],
        last_success=await service.store.last_success(retailer_id),
    )


@router.get("/retailers")
async def admin_retailer_list(
    response: Response, _admin: ReadAdmin, service: ServiceDep
) -> RetailerResponse[list[RetailerView]]:
    no_store(response)
    settings = await service.store.settings()
    return RetailerResponse(
        data=[
            await _view(retailer_id, settings.get(retailer_id), service)
            for retailer_id in sorted(RETAILERS)
        ]
    )


@router.patch("/retailers/{retailer_id}")
async def admin_retailer_update(
    retailer_id: ResourceId,
    body: RetailerSettingsRequest,
    response: Response,
    admin: WriteAdmin,
    service: ServiceDep,
) -> RetailerResponse[RetailerView]:
    try:
        setting = await service.configure(
            admin, retailer_id, body.enabled, body.page_ids
        )
    except RetailerRequestError as error:
        raise _http_error(error) from None
    no_store(response)
    return RetailerResponse(data=await _view(retailer_id, setting, service))


@router.post(
    "/import-runs",
    status_code=202,
    responses={
        202: {"headers": {"Location": {"schema": {"type": "string"}}}},
        429: {"model": ErrorResponse, "description": "Too many outstanding runs"},
    },
)
async def admin_retailer_enqueue_run(
    body: RetailerRunRequest, response: Response, admin: WriteAdmin, service: ServiceDep
) -> RetailerResponse[RetailerQueuedRun]:
    if not body.dry_run and "offers.publish" not in admin.permissions:
        raise HTTPException(403, "Forbidden")
    try:
        run_id, status = await service.enqueue(
            body.mode,
            body.dry_run,
            body.retailer_ids,
            str(body.request_id) if body.request_id else None,
            admin=admin,
        )
    except RetailerRequestError as error:
        raise _http_error(error) from None
    no_store(response)
    status_url = f"{PREFIX}/import-runs/{run_id}"
    response.headers["Location"] = status_url
    return RetailerResponse(
        data=RetailerQueuedRun(id=run_id, status=status, status_url=status_url)
    )


@router.get("/import-runs")
async def admin_retailer_list_runs(
    response: Response,
    _admin: ReadAdmin,
    service: ServiceDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
) -> RetailerResponse[RetailerRunPage]:
    no_store(response)
    rows, total = await service.store.list(limit, offset)
    return RetailerResponse(
        data=RetailerRunPage(
            items=[RetailerRun.model_validate(row) for row in rows], total=total
        )
    )


@router.get("/import-runs/{run_id}")
async def admin_retailer_get_run(
    run_id: ResourceId, response: Response, _admin: ReadAdmin, service: ServiceDep
) -> RetailerResponse[RetailerRun]:
    no_store(response)
    run = await service.store.get(run_id)
    if run is None:
        raise HTTPException(404, "Retailer import run not found")
    return RetailerResponse(data=RetailerRun.model_validate(run))
