from collections.abc import Iterator

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr

from app.core.config import settings
from app.main import app

SCHEDULE_KEY = "test-job-schedules-key-that-is-long-enough"


@pytest.fixture
def client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


@pytest.fixture
def restore_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(settings, "JOB_SCHEDULES_API_KEY", SecretStr(SCHEDULE_KEY))
    monkeypatch.setattr(settings, "HOUSEKEEPING_AUTO_ENABLED", True)
    monkeypatch.setattr(settings, "AWIN_SYNC_AUTO_ENABLED", False)
    yield


async def test_schedule_endpoint_returns_only_mode_flags(
    client: AsyncClient, restore_settings: None
) -> None:
    async with client:
        response = await client.get(
            "/ops/job-schedules", headers={"X-Job-Schedule-Key": SCHEDULE_KEY}
        )

    assert response.status_code == 200
    assert response.json() == {
        "housekeeping_auto_enabled": True,
        "awin_sync_auto_enabled": False,
    }


@pytest.mark.parametrize("headers", [{}, {"X-Job-Schedule-Key": "wrong"}])
async def test_schedule_endpoint_rejects_missing_or_wrong_key(
    client: AsyncClient, restore_settings: None, headers: dict[str, str]
) -> None:
    async with client:
        response = await client.get("/ops/job-schedules", headers=headers)

    assert response.status_code == 401
    assert response.json() == {"success": False, "error": "Unauthorized"}


async def test_schedule_endpoint_is_unavailable_without_credential(
    monkeypatch: pytest.MonkeyPatch, client: AsyncClient
) -> None:
    monkeypatch.setattr(settings, "JOB_SCHEDULES_API_KEY", None)

    async with client:
        response = await client.get(
            "/ops/job-schedules", headers={"X-Job-Schedule-Key": SCHEDULE_KEY}
        )

    assert response.status_code == 503
    assert response.json() == {
        "success": False,
        "error": "Service temporarily unavailable",
    }
