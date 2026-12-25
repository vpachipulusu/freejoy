from contextlib import asynccontextmanager
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.services.retailer_runs import Claim, RetailerRequestError
from commands import sync_retailers

NOW = datetime(2026, 8, 5, tzinfo=UTC)


@pytest.fixture
def runner(monkeypatch):
    session = SimpleNamespace(rollback=AsyncMock())

    @asynccontextmanager
    async def session_maker():
        yield session

    queue = SimpleNamespace(
        enqueue=AsyncMock(),
        claim=AsyncMock(return_value=None),
        clock=lambda: NOW,
    )
    worker = SimpleNamespace(process=AsyncMock(return_value="succeeded"))
    engine = SimpleNamespace(dispose=AsyncMock())
    settings = SimpleNamespace(
        RETAILER_IMPORT_WORKER_ENABLED=True, RETAILER_IMPORT_DAILY_DRY_RUN=True
    )
    monkeypatch.setattr(sync_retailers, "settings", settings)
    monkeypatch.setattr(sync_retailers, "async_session_maker", session_maker)
    monkeypatch.setattr(sync_retailers, "RetailerRunService", lambda _: queue)
    monkeypatch.setattr(sync_retailers, "RetailerWorker", lambda _: worker)
    monkeypatch.setattr(sync_retailers, "engine", engine)
    return SimpleNamespace(
        session=session, queue=queue, worker=worker, engine=engine, settings=settings
    )


@pytest.mark.parametrize(
    ("mode", "expected", "dry"),
    [
        ("daily-discover", "discover", True),
        ("daily-validate", "validate_published", False),
    ],
)
async def test_daily_runs_have_independent_deduplication_keys(
    runner, mode, expected, dry
):
    assert await sync_retailers.run(mode) == 0
    runner.queue.enqueue.assert_awaited_once_with(
        expected, dry, None, f"{expected}:2026-08-05"
    )
    runner.engine.dispose.assert_awaited_once()


async def test_disabled_worker_does_not_claim_or_enqueue(runner):
    runner.settings.RETAILER_IMPORT_WORKER_ENABLED = False
    assert await sync_retailers.run("daily-discover") == 0
    runner.queue.enqueue.assert_not_called()
    runner.queue.claim.assert_not_called()


def test_manual_drain_skips_terminal_claim_but_processes_next(runner):
    next_claim = Claim("next", 1, ("shop",), "discover", True)
    runner.queue.claim.side_effect = [
        Claim("terminal", 2, (), "discover", True, "failed"),
        next_claim,
    ]
    assert sync_retailers.main([]) == 1
    runner.queue.enqueue.assert_not_called()
    runner.worker.process.assert_awaited_once_with(next_claim)
    runner.engine.dispose.assert_awaited_once()


async def test_daily_enqueue_refusal_does_not_block_existing_queue(runner):
    claim = Claim("existing", 1, ("shop",), "discover", True)
    runner.queue.enqueue.side_effect = RetailerRequestError("queue_full")
    runner.queue.claim.side_effect = [claim, None]
    assert await sync_retailers.run("daily-discover") == 1
    runner.session.rollback.assert_awaited_once()
    runner.worker.process.assert_awaited_once_with(claim)
