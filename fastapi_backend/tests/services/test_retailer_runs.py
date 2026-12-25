from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import AdminContext
from app.core.retailer_sources import RETAILERS, RetailerSource, SourcePage
from app.models.platform.retailer_run import RetailerImportRun, RetailerImportSetting
from app.services.retailer_runs import (
    LEASE,
    MAX_OUTSTANDING,
    Claim,
    RetailerRequestError,
    RetailerRunService,
)
from tests.fakes_admin_catalogue import FakeAuditor

NOW = datetime(2026, 8, 5, tzinfo=UTC)
ADMIN = AdminContext("operator", "admin", frozenset({"offers.write", "offers.publish"}))
PAGE = SourcePage("offers", "Fixture offers", "https://shop.example/offers")


@pytest.fixture
def queue(monkeypatch):
    monkeypatch.setitem(
        RETAILERS, "shop", RetailerSource("shop", "Shop", {PAGE.id: PAGE})
    )
    session = MagicMock(spec=AsyncSession)
    service = RetailerRunService(session, FakeAuditor(), clock=lambda: NOW)
    setting = RetailerImportSetting(
        id="setting", retailer_id="shop", enabled=True, version=1, page_ids=[PAGE.id]
    )
    service.store = SimpleNamespace(
        serialize_requests=AsyncMock(),
        setting=AsyncMock(return_value=None),
        settings=AsyncMock(return_value={"shop": setting}),
        request=AsyncMock(return_value=None),
        outstanding=AsyncMock(return_value=0),
        claim_candidate=AsyncMock(return_value=None),
    )
    session.flush.side_effect = lambda: setattr(
        session.add.call_args.args[0], "id", "run"
    )
    return service, setting


async def test_configuration_records_changes_and_resets_validation_positions(queue):
    service, _ = queue
    setting = await service.configure(ADMIN, "shop", True, [PAGE.id])
    assert setting.enabled and setting.version == 1
    service.store.setting.return_value = setting
    setting.validation_cursor = "previous-offer"
    setting.validation_next_page = PAGE.id
    await service.configure(ADMIN, "shop", False, [PAGE.id])
    assert not setting.enabled and setting.version == 2
    assert setting.validation_cursor is None and setting.validation_next_page is None
    assert service.auditor.rows[-1]["before"] == {
        "enabled": True,
        "page_ids": [PAGE.id],
    }
    assert service.auditor.rows[-1]["after"] == {
        "enabled": False,
        "page_ids": [PAGE.id],
    }


@pytest.mark.parametrize(
    ("retailer", "pages", "reason"),
    [
        ("unknown", [PAGE.id], "retailer_unknown"),
        ("shop", [], "invalid_pages"),
        ("shop", ["unknown"], "invalid_pages"),
        ("shop", [PAGE.id, PAGE.id], "invalid_pages"),
    ],
)
async def test_configuration_rejects_unapproved_selections(
    queue, retailer, pages, reason
):
    service, _ = queue
    with pytest.raises(RetailerRequestError, match=reason):
        await service.configure(ADMIN, retailer, True, pages)
    service.session.commit.assert_not_called()


async def test_manual_enqueue_is_audited_and_idempotent_even_when_queue_is_full(queue):
    service, _ = queue
    assert await service.enqueue("discover", True, ["shop"], "retry", admin=ADMIN) == (
        "run",
        "queued",
    )
    run = service.session.add.call_args.args[0]
    assert run.retailer_ids == ["shop"] and run.requested_by == ADMIN.user_id
    assert service.auditor.rows[-1]["details"]["dry_run"] is True
    service.store.request.return_value = run
    service.store.outstanding.return_value = MAX_OUTSTANDING
    assert await service.enqueue("discover", True, ["shop"], "retry", admin=ADMIN) == (
        "run",
        "queued",
    )
    with pytest.raises(RetailerRequestError, match="request_conflict"):
        await service.enqueue("discover", False, ["shop"], "retry", admin=ADMIN)
    assert len(service.auditor.rows) == 1


@pytest.mark.parametrize(
    ("targets", "enabled", "pending", "reason"),
    [
        ([], True, 0, "invalid_retailers"),
        (["shop", "shop"], True, 0, "invalid_retailers"),
        (["shop"], False, 0, "retailer_not_enabled"),
        (None, False, 0, "retailer_not_enabled"),
        (["shop"], True, MAX_OUTSTANDING, "queue_full"),
    ],
)
async def test_enqueue_refuses_invalid_or_unavailable_work(
    queue, targets, enabled, pending, reason
):
    service, setting = queue
    setting.enabled = enabled
    service.store.outstanding.return_value = pending
    with pytest.raises(RetailerRequestError, match=reason):
        await service.enqueue("discover", True, targets, admin=ADMIN)
    service.session.add.assert_not_called()


async def test_claim_assigns_a_lease_and_reuses_start_time_on_retry(queue):
    service, _ = queue
    assert await service.claim() is None
    run = RetailerImportRun(
        id="first",
        mode="discover",
        dry_run=True,
        retailer_ids=["shop"],
        requested_by="system:retailer",
        attempts=0,
        results={},
    )
    service.store.claim_candidate.return_value = run
    assert await service.claim() == Claim("first", 1, ("shop",), "discover", True)
    assert run.started_at == NOW and run.lease_until == NOW + LEASE
    service.clock = lambda: NOW + LEASE
    assert await service.claim() == Claim("first", 2, ("shop",), "discover", True)
    assert run.started_at == NOW and run.lease_until == NOW + LEASE * 2
    assert (await service.claim()).terminal_status == "failed"
    assert run.reason == "interrupted" and run.lease_until is None


@pytest.mark.parametrize(
    ("dry", "permissions", "authorized"),
    [
        (True, ["offers.write"], True),
        (False, ["offers.write"], False),
        (False, ["offers.write", "offers.publish"], True),
        (True, None, False),
    ],
)
async def test_execution_rechecks_current_permissions(
    queue, dry, permissions, authorized
):
    service, _ = queue
    service.session.scalar.return_value = (
        None
        if permissions is None
        else SimpleNamespace(
            user_id=ADMIN.user_id, role="admin", permissions=permissions
        )
    )
    run = RetailerImportRun(requested_by=ADMIN.user_id, dry_run=dry)
    assert await service.authorized(run, lock=True) is authorized
