from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from app.api.admin import AuditorDep, require_admin
from app.api.deps import SessionDep
from app.api.v1.admin_catalogue_common import ResourceId, admin_router, no_store
from app.core.permissions import AdminContext
from app.models.platform.awin_run import (
    AwinImportRun,
    AwinRunStatus,
    AwinSelection,
    AwinSource,
)
from app.services.awin_runs import (
    SOURCES,
    AwinQueueFull,
    AwinRequestConflict,
    AwinRunService,
)

PREFIX = "/v1/admin/awin/import-runs"
router = admin_router(PREFIX, "admin-awin")
ReadAdmin = Annotated[AdminContext, Depends(require_admin("offers.read"))]
WriteAdmin = Annotated[AdminContext, Depends(require_admin("offers.write"))]


class AwinImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: AwinSelection = "all"
    dry_run: bool = Field(default=True, strict=True)
    request_id: UUID | None = None


class AwinSourceResult(BaseModel):
    status: Literal["succeeded", "partial", "failed"]
    reason: str | None = None
    counts: dict[str, int] = Field(default_factory=dict)


class AwinRun(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    source: AwinSelection
    dry_run: bool
    status: AwinRunStatus
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    results: dict[AwinSource, AwinSourceResult]


class AwinQueuedRun(BaseModel):
    id: str
    status: AwinRunStatus
    status_url: str


class AwinRunPage(BaseModel):
    items: list[AwinRun]
    total: int
    last_successful_by_source: dict[AwinSource, datetime | None]


class AwinQueuedResponse(BaseModel):
    success: Literal[True] = True
    data: AwinQueuedRun


class AwinRunResponse(BaseModel):
    success: Literal[True] = True
    data: AwinRun


class AwinRunPageResponse(BaseModel):
    success: Literal[True] = True
    data: AwinRunPage


def get_awin_run_service(session: SessionDep, auditor: AuditorDep) -> AwinRunService:
    return AwinRunService(session, auditor)


ServiceDep = Annotated[AwinRunService, Depends(get_awin_run_service)]


@router.post("", response_model=AwinQueuedResponse, status_code=202)
async def admin_awin_enqueue_run(
    body: AwinImportRequest, response: Response, admin: WriteAdmin, service: ServiceDep
) -> AwinQueuedResponse:
    if not body.dry_run and "offers.publish" not in admin.permissions:
        raise HTTPException(403, "Forbidden")
    try:
        run_id, status = await service.enqueue_operator(
            admin,
            body.source,
            body.dry_run,
            str(body.request_id) if body.request_id else None,
        )
    except AwinRequestConflict:
        raise HTTPException(
            409, "Request ID already used with different options"
        ) from None
    except AwinQueueFull:
        raise HTTPException(429, "Too many outstanding Awin import runs") from None
    no_store(response)
    status_url = f"{PREFIX}/{run_id}"
    response.headers["Location"] = status_url
    return AwinQueuedResponse(
        data=AwinQueuedRun(id=run_id, status=status, status_url=status_url)
    )


def _run(row: AwinImportRun) -> AwinRun:
    return AwinRun.model_validate(row)


@router.get("", response_model=AwinRunPageResponse)
async def admin_awin_list_runs(
    response: Response,
    _admin: ReadAdmin,
    service: ServiceDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0, le=1_000_000)] = 0,
) -> AwinRunPageResponse:
    no_store(response)
    rows, total = await service.store.list(limit, offset)
    return AwinRunPageResponse(
        data=AwinRunPage(
            items=[_run(row) for row in rows],
            total=total,
            last_successful_by_source={
                source: await service.store.last_success(source) for source in SOURCES
            },
        )
    )


@router.get("/{run_id}", response_model=AwinRunResponse)
async def admin_awin_get_run(
    run_id: ResourceId, response: Response, _admin: ReadAdmin, service: ServiceDep
) -> AwinRunResponse:
    no_store(response)
    row = await service.store.get(run_id)
    if row is None:
        raise HTTPException(404, "Awin import run not found")
    return AwinRunResponse(data=_run(row))
