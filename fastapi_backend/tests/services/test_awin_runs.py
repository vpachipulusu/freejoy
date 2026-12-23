from contextlib import asynccontextmanager
from datetime import UTC, datetime
from unittest.mock import AsyncMock

import pytest

from app.core.permissions import AdminContext
from app.models.platform.awin_run import AwinImportRun
from app.repositories.admin import AdminGrant
from app.repositories.awin_runs import AwinRunRepository
from app.services import awin_runs

NOW = datetime(2026, 12, 21, tzinfo=UTC)
ADMIN = AdminContext("editor", "admin", frozenset({"offers.write"}))


@pytest.fixture
def queue(monkeypatch):
    class Session:
        commit = AsyncMock()

        @asynccontextmanager
        async def begin(self):
            yield

    session = Session()
    auditor = AsyncMock()
    service = awin_runs.AwinRunService(session, auditor, clock=lambda: NOW)
    store = AsyncMock(spec=AwinRunRepository)
    service.store = store
    grants = AsyncMock()
    monkeypatch.setattr(awin_runs, "AdminRepository", lambda _session: grants)
    return service, store, session, auditor, grants


async def test_last_attempt_failure_persists_terminal_source_reasons(queue):
    service, store, _session, _audit, _grants = queue
    run = AwinImportRun(id="two-attempts", source="all", status="running", attempts=2)
    store.claim_candidate.return_value = run

    claim = await service.claim()

    assert claim == awin_runs.Claim(run.id, 2, exhausted=True)
    assert run.status == "failed"
    assert run.finished_at == NOW
    assert run.lease_until is None
    assert {source: result["reason"] for source, result in run.results.items()} == {
        "products": "interrupted",
        "offers": "interrupted",
    }


async def test_operator_with_live_permission_keeps_explicit_cursor_reset_private(queue):
    service, store, _session, _audit, grants = queue
    run = AwinImportRun(
        id="reset",
        source="products",
        status="queued",
        requested_by=ADMIN.user_id,
        dry_run=False,
        attempts=0,
    )
    store.claim_candidate.return_value = run
    store.lock_claim.return_value = run
    store.cursor.return_value = "expired-token"
    grants.get_grant_by_user_id.return_value = AdminGrant(
        ADMIN.user_id, "admin", ["offers.write", "offers.publish"]
    )
    runner = AsyncMock(
        return_value={"status": "failed", "reason": "client_error", "next_cursor": None}
    )

    claim = await service.claim()
    assert run.lease_until == NOW + awin_runs.LEASE
    assert await service.process(claim, runner) == "failed"
    grants.get_grant_by_user_id.assert_awaited_once_with(ADMIN.user_id)
    runner.assert_awaited_once_with(run, "products", "expired-token")
    assert run.cursors == {"products": None}
    assert run.results == {"products": {"status": "failed", "reason": "client_error"}}


async def test_dry_runs_do_not_read_or_update_live_checkpoint(queue):
    service, store, _session, _audit, _grants = queue
    run = AwinImportRun(
        id="dry",
        source="offers",
        status="running",
        requested_by=awin_runs.SYSTEM_ACTOR,
        dry_run=True,
        attempts=1,
    )
    store.lock_claim.return_value = run
    runner = AsyncMock(
        return_value={"status": "partial", "reason": "max_pages", "next_cursor": 3}
    )

    assert await service.process(awin_runs.Claim(run.id, 1), runner) == "partial"
    store.cursor.assert_not_awaited()
    runner.assert_awaited_once_with(run, "offers", None)
    assert run.cursors == {}


async def test_operator_can_retry_when_quota_is_full_but_cannot_change_existing_request(
    queue,
):
    service, store, session, audit, _grants = queue
    new = AwinImportRun(id="requested", source="offers", status="queued", dry_run=True)
    store.request.side_effect = [None, new, new, None]
    store.outstanding.side_effect = [0, awin_runs.MAX_OUTSTANDING]
    store.enqueue.return_value = (new, True)

    first = await service.enqueue_operator(ADMIN, "offers", True, "first")
    assert await service.enqueue_operator(ADMIN, "offers", True, "first") == first
    with pytest.raises(awin_runs.AwinRequestConflict):
        await service.enqueue_operator(ADMIN, "products", True, "first")
    with pytest.raises(awin_runs.AwinQueueFull):
        await service.enqueue_operator(ADMIN, "offers", True, "second")

    audit.record.assert_awaited_once()
    store.enqueue.assert_awaited_once()
    assert session.commit.await_count == 2
