import asyncio
import os
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.database import build_engine
from app.core.permissions import AdminContext
from app.models.platform.awin_run import AwinCursor, AwinImportRun, AwinSource
from app.services.awin_runs import (
    LEASE,
    MAX_OUTSTANDING,
    AwinQueueFull,
    AwinRequestConflict,
    AwinRunService,
)
from tests.fakes_admin_catalogue import FakeAuditor
from tests.schema_once import clean_head_schema


@pytest.fixture
def database_url() -> str:
    if not (url := os.getenv("TEST_DATABASE_URL")):
        pytest.skip("requires a local PostgreSQL test database")
    return clean_head_schema(url)


@pytest.fixture
async def sessions(
    database_url: str,
) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    engine = build_engine(database_url)
    try:
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()


async def test_daily_run_identity_claim_recovery_and_partial_result(sessions):
    now = datetime(2026, 12, 21, tzinfo=UTC)
    calls = []

    async def source_result(run: AwinImportRun, source: AwinSource, cursor: AwinCursor):
        calls.append((run.dry_run, source, cursor))
        if source == "products":
            return {"status": "succeeded", "counts": {"created": 1}}
        return {"status": "partial", "reason": "capped", "next_cursor": 2}

    async with sessions() as session, sessions() as other_session:
        worker = AwinRunService(session, clock=lambda: now)
        other = AwinRunService(other_session, clock=lambda: now)
        await worker.daily(dry_run=False)
        await other.daily(dry_run=False)
        first = await worker.claim()
        assert first is not None
        assert await other.claim() is None

        now += LEASE + timedelta(seconds=1)
        recovered = await other.claim()
        assert recovered is not None and recovered.id == first.id
        assert recovered.attempt == first.attempt + 1
        assert await worker.process(first, source_result) is None
        assert await other.process(recovered, source_result) == "partial"
        assert await worker.claim() is None
        assert calls == [(False, "offers", None), (False, "products", None)]
        assert await worker.store.cursor("offers") == 2
        assert await worker.store.last_success("products") == now
        assert await worker.store.last_success("offers") is None


async def test_operator_request_retry_does_not_duplicate_audit_or_change_options(
    sessions,
):
    audit = FakeAuditor()
    admin = AdminContext("editor-awin", "admin", frozenset({"offers.write"}))
    async with sessions() as session:
        service = AwinRunService(session, audit)
        first = await service.enqueue_operator(admin, "offers", True, "test-retry")
        repeated = await service.enqueue_operator(admin, "offers", True, "test-retry")
        assert first == repeated
        assert len(audit.rows) == 1
        with pytest.raises(AwinRequestConflict):
            await service.enqueue_operator(admin, "products", True, "test-retry")


async def test_daily_has_priority_and_revoked_operator_is_not_executed(sessions):
    admin = AdminContext(
        "editor-awin", "admin", frozenset({"offers.write", "offers.publish"})
    )
    async with sessions() as session:
        service = AwinRunService(session, FakeAuditor())
        manual_id, _ = await service.enqueue_operator(admin, "offers", False, "first")
        for index in range(MAX_OUTSTANDING - 1):
            await service.enqueue_operator(admin, "offers", True, f"extra-{index}")
        with pytest.raises(AwinQueueFull):
            await service.enqueue_operator(admin, "products", True, "over-limit")
        await session.rollback()
        await service.daily(dry_run=False)
        daily = await service.claim()
        assert daily is not None and daily.id != manual_id

        async def succeeded(_run, _source, _cursor):
            return {"status": "succeeded"}

        assert await service.process(daily, succeeded) == "succeeded"
        manual = await service.claim()
        assert manual is not None and manual.id == manual_id

        async def must_not_execute(*_args):
            pytest.fail("an unprivileged operator must not trigger the source runner")

        assert await service.process(manual, must_not_execute) == "failed"
        run = await service.store.get(manual_id)
        assert (
            run is not None
            and run.results["offers"]["reason"] == "authorization_revoked"
        )


async def test_active_processing_cannot_be_reclaimed_after_lease_deadline(sessions):
    now = datetime(2026, 12, 21, tzinfo=UTC)
    entered, finish = asyncio.Event(), asyncio.Event()

    async def process_source(_run, _source, _cursor):
        entered.set()
        await finish.wait()
        return {"status": "succeeded"}

    async with sessions() as session, sessions() as other_session, asyncio.timeout(10):
        worker = AwinRunService(session, clock=lambda: now)
        other = AwinRunService(other_session, clock=lambda: now)
        await worker.daily(dry_run=False)
        claim = await worker.claim()
        assert claim is not None
        async with asyncio.TaskGroup() as group:
            processing = group.create_task(worker.process(claim, process_source))
            await entered.wait()
            now += LEASE + timedelta(seconds=1)
            try:
                assert await other.claim() is None
            finally:
                finish.set()
        assert processing.result() == "succeeded"
