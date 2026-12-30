import secrets
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, status
from pydantic import BaseModel

from app.core.config import settings

router = APIRouter(tags=["operations"])


class JobSchedulesResponse(BaseModel):
    housekeeping_auto_enabled: bool
    awin_sync_auto_enabled: bool


@router.get("/ops/job-schedules", response_model=JobSchedulesResponse)
async def get_job_schedules(
    key: Annotated[str | None, Header(alias="X-Job-Schedule-Key")] = None,
) -> JobSchedulesResponse:
    """Expose only automatic schedule flags to the dedicated GitHub Actions credential."""
    configured_key = settings.JOB_SCHEDULES_API_KEY
    if configured_key is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Service temporarily unavailable",
        )
    supplied = (key or "").encode()
    expected = configured_key.get_secret_value().encode()
    if not secrets.compare_digest(supplied, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized"
        )
    return JobSchedulesResponse(
        housekeeping_auto_enabled=settings.HOUSEKEEPING_AUTO_ENABLED,
        awin_sync_auto_enabled=settings.AWIN_SYNC_AUTO_ENABLED,
    )
