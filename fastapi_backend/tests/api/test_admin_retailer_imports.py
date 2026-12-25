from datetime import UTC, datetime
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_session
from app.api.v1.admin_retailer_imports import get_retailer_run_service
from app.api.v1.router import api_router
from app.core.retailer_sources import RETAILERS, RetailerSource, SourcePage
from app.models.platform.retailer_run import RetailerImportRun, RetailerImportSetting
from app.services.retailer_runs import RetailerRequestError
from tests.api.test_admin_catalogue import Harness

PREFIX = "/v1/admin/retailer-imports"


@pytest.mark.parametrize(
    ("path", "method", "status"),
    [
        ("/retailers", "GET", None),
        ("/retailers/{retailer_id}", "PATCH", None),
        ("/import-runs", "POST", 202),
        ("/import-runs", "GET", None),
        ("/import-runs/{run_id}", "GET", None),
    ],
)
def test_retailer_admin_routes_are_registered(
    path: str, method: str, status: int | None
):
    app = FastAPI()
    app.include_router(api_router)
    operation = app.openapi()["paths"][PREFIX + path][method.lower()]
    assert str(status or 200) in operation["responses"]
    assert operation["operationId"].startswith("admin_retailer_")


@pytest.fixture
def harness():
    instance = Harness()
    try:
        yield instance
    finally:
        instance.app.dependency_overrides.clear()


@pytest.mark.parametrize(
    ("permissions", "method", "path", "body", "status"),
    [
        ([], "GET", "/retailers", None, 403),
        ([], "GET", "/import-runs/example", None, 403),
        (
            ["offers.read"],
            "PATCH",
            "/retailers/example",
            {"enabled": False, "page_ids": []},
            403,
        ),
        (["offers.read"], "POST", "/import-runs", {}, 403),
        (
            ["offers.write"],
            "POST",
            "/import-runs",
            {"mode": "validate_published", "dry_run": False},
            403,
        ),
        (
            ["offers.write"],
            "PATCH",
            "/retailers/example",
            {"enabled": True, "page_ids": ["https://example.org/"]},
            422,
        ),
        (["offers.write"], "POST", "/import-runs", {"selectors": ["body"]}, 422),
    ],
)
async def test_permissions_and_allowed_input(
    harness, permissions, method, path, body, status
):
    harness.grants["retailer"] = permissions
    async with harness.client("retailer") as client:
        response = await client.request(method, PREFIX + path, json=body)
    assert response.status_code == status


async def test_queue_default_and_location(harness):
    class Service:
        async def enqueue(self, mode, dry_run, retailer_ids, request_id, *, admin):
            assert (mode, dry_run, retailer_ids) == ("discover", True, None)
            assert request_id == "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"
            assert admin.user_id == "retailer"
            return "queued-id", "queued"

    harness.app.dependency_overrides[get_retailer_run_service] = Service
    harness.grants["retailer"] = ["offers.write"]
    async with harness.client("retailer") as client:
        response = await client.post(
            PREFIX + "/import-runs",
            json={"request_id": "bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb"},
        )
    assert response.status_code == 202
    assert response.headers["Location"] == PREFIX + "/import-runs/queued-id"
    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize(
    ("reason", "status"),
    [("retailer_not_enabled", 422), ("queue_full", 429), ("request_conflict", 409)],
)
async def test_queue_refusals_are_explicit(harness, reason, status):
    class Service:
        async def enqueue(self, *args, **kwargs):
            raise RetailerRequestError(reason)

    harness.app.dependency_overrides[get_retailer_run_service] = Service
    harness.grants["retailer"] = ["offers.write"]
    async with harness.client("retailer") as client:
        response = await client.post(PREFIX + "/import-runs", json={})
    assert response.status_code == status


async def test_read_approved_settings_and_disable_stale_page_selection(
    harness, monkeypatch
):
    page = SourcePage("offers", "Fixture offers", "https://shop.example/offers")
    monkeypatch.setitem(
        RETAILERS, "shop", RetailerSource("shop", "Shop", {page.id: page})
    )
    row = RetailerImportSetting(
        retailer_id="shop", enabled=True, version=1, page_ids=[page.id, "removed"]
    )
    session = MagicMock(spec=AsyncSession)
    session.scalars.return_value = [row]
    session.scalar.return_value = None
    harness.app.dependency_overrides[get_session] = lambda: session
    harness.grants["retailer"] = ["offers.read", "offers.write"]
    async with harness.client("retailer") as client:
        response = await client.get(PREFIX + "/retailers")
        assert (
            response.status_code == 200
            and response.headers["Cache-Control"] == "no-store"
        )
        shop = response.json()["data"][0]
        assert not shop["enabled"] and shop["page_ids"] == [page.id]
        assert shop["approved_pages"] == [{"id": page.id, "label": page.label}]
        session.scalar.side_effect = [row, None]
        response = await client.patch(
            PREFIX + "/retailers/shop", json={"enabled": True, "page_ids": [page.id]}
        )
        assert response.status_code == 200 and response.json()["data"]["enabled"]
        response = await client.patch(
            PREFIX + "/retailers/unknown", json={"enabled": False, "page_ids": []}
        )
        assert response.status_code == 404


async def test_run_history_is_paginated_and_does_not_expose_internal_fields(harness):
    run = RetailerImportRun(
        id="run-id",
        requested_by="internal-actor",
        request_key="internal-key",
        mode="validate_published",
        dry_run=False,
        retailer_ids=["shop"],
        status="partial",
        created_at=datetime(2026, 8, 5, tzinfo=UTC),
        results={
            "shop": {
                "status": "partial",
                "reason": "timeout",
                "counts": {"not_checked": 1},
            }
        },
    )
    session = MagicMock(spec=AsyncSession)
    session.scalars.return_value = MagicMock(all=MagicMock(return_value=[run]))
    session.scalar.return_value = 2
    session.get.side_effect = [run, None]
    harness.app.dependency_overrides[get_session] = lambda: session
    harness.grants["retailer"] = ["offers.read"]
    async with harness.client("retailer") as client:
        listed = await client.get(PREFIX + "/import-runs?limit=1&offset=1")
        detail = await client.get(PREFIX + "/import-runs/run-id")
        missing = await client.get(PREFIX + "/import-runs/missing")
    assert (
        listed.status_code == detail.status_code == 200 and missing.status_code == 404
    )
    item = detail.json()["data"]
    assert listed.json()["data"] == {"items": [item], "total": 2}
    assert item["results"]["shop"]["counts"] == {"not_checked": 1}
    assert "requested_by" not in item and "request_key" not in item
