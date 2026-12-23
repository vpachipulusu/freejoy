import pytest

from app.api.v1.admin_awin import get_awin_run_service
from app.models.platform.awin_run import AwinImportRun
from app.services.awin_runs import AwinQueueFull, AwinRequestConflict
from tests.api.test_admin_catalogue import KEY, Harness
from tests.fakes_admin_catalogue import NOW

PATH = "/v1/admin/awin/import-runs"
RUN = AwinImportRun(
    id="test-awin-id",
    source="all",
    dry_run=True,
    status="queued",
    created_at=NOW,
    started_at=None,
    finished_at=None,
    results={},
    requested_by="private-owner",
    cursors={"products": "private-cursor"},
)


@pytest.mark.parametrize(
    ("permissions", "method", "body", "expected"),
    [
        ([], "GET", None, 403),
        (["offers.read"], "POST", {"dry_run": True}, 403),
        (["offers.write"], "POST", {"dry_run": False}, 403),
        (
            ["offers.write"],
            "POST",
            {"dry_run": True, "url": "https://example.com"},
            422,
        ),
    ],
)
async def test_awin_routes_enforce_permissions_and_reject_provider_input(
    harness: Harness,
    permissions: list[str],
    method: str,
    body: dict[str, object] | None,
    expected: int,
) -> None:
    harness.grants["awin"] = permissions
    async with harness.client() as client:
        response = await client.request(
            method,
            PATH,
            headers={"X-Internal-Key": KEY, "X-Test-Uid": "awin"},
            json=body,
        )
    assert response.status_code == expected


async def test_history_and_queue_expose_run_data_without_internal_fields(
    harness: Harness,
):
    class Store:
        async def list(self, limit, offset):
            assert (limit, offset) == (10, 4)
            return [RUN], 1

        async def last_success(self, source):
            return NOW if source == "products" else None

        async def get(self, run_id):
            return RUN if run_id == RUN.id else None

    class Service:
        store = Store()

        async def enqueue_operator(self, admin, source, dry_run, request_id):
            assert (admin.user_id, source, dry_run) == ("awin", "all", True)
            return RUN.id, RUN.status

    harness.app.dependency_overrides[get_awin_run_service] = Service
    harness.grants["awin"] = ["offers.read", "offers.write"]
    async with harness.client("awin") as client:
        created = await client.post(PATH, json={})
        history = await client.get(PATH, params={"limit": 10, "offset": 4})
        detail = await client.get(f"{PATH}/{RUN.id}")
        missing = await client.get(f"{PATH}/missing")

    assert created.status_code == 202
    assert created.headers["Location"] == f"{PATH}/{RUN.id}"
    assert created.json()["data"]["status"] == "queued"
    assert history.json()["data"]["items"] == [detail.json()["data"]]
    assert history.json()["data"]["last_successful_by_source"]["offers"] is None
    assert history.json()["data"]["last_successful_by_source"]["products"] is not None
    assert detail.headers["Cache-Control"] == "no-store"
    assert "private-" not in detail.text
    assert missing.status_code == 404


@pytest.mark.parametrize(
    ("failure", "status"), [(AwinQueueFull, 429), (AwinRequestConflict, 409)]
)
async def test_queue_returns_actionable_limit_and_conflict_status(
    harness, failure, status
):
    class Service:
        async def enqueue_operator(self, *_):
            raise failure

    harness.app.dependency_overrides[get_awin_run_service] = Service
    harness.grants["awin"] = ["offers.write", "offers.publish"]
    async with harness.client("awin") as client:
        response = await client.post(PATH, json={"dry_run": False})
    assert response.status_code == status


@pytest.fixture
def harness():
    instance = Harness()
    try:
        yield instance
    finally:
        instance.app.dependency_overrides.clear()
