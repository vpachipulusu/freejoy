from argparse import Namespace
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from sqlalchemy.exc import SQLAlchemyError

from app.services import awin_sync
from app.services.awin_runs import Claim
from commands import sync_awin


@pytest.mark.parametrize(
    ("suffix", "verified"),
    [
        ("?sslmode=verify-full", True),
        ("?sslmode=require", False),
        ("?ssl=require&sslmode=verify-full", False),
    ],
)
def test_worker_checks_effective_database_tls_mode(suffix, verified):
    assert sync_awin._verified_tls(f"postgresql://localhost/test{suffix}") is verified


@pytest.mark.parametrize(
    ("status", "reason", "verified"),
    [
        ("partial", "max_pages", True),
        ("partial", "rate_limited", False),
        ("failed", "source_timeout", False),
    ],
)
def test_probe_distinguishes_a_bounded_read_from_provider_failure(
    status, reason, verified
):
    assert (
        sync_awin._probe_read_completed({"status": status, "reason": reason})
        is verified
    )


@pytest.mark.parametrize(
    ("dry_run", "status", "expected_rollback", "allowed_publish"),
    [
        (True, "succeeded", True, False),
        (False, "failed", True, True),
        (False, "partial", False, True),
    ],
)
async def test_source_savepoint_and_dry_run_gate(
    dry_run, status, expected_rollback, allowed_publish
):
    class Unit:
        rolled_back = False

        async def rollback(self):
            self.rolled_back = True

    unit = Unit()

    class Session:
        @asynccontextmanager
        async def begin_nested(self):
            yield unit

    async def runner(session, source, **options):
        assert options == {
            "dry_run": dry_run,
            "auto_publish": allowed_publish,
            "cursor": 2,
        }
        return {"status": status}

    outcome = await sync_awin.run_source(
        Session(), runner, "offers", dry_run=dry_run, auto_publish=True, cursor=2
    )
    assert outcome["status"] == status
    assert unit.rolled_back == expected_rollback


async def test_worker_returns_stable_failure_on_source_timeout():
    class Session:
        @asynccontextmanager
        async def begin_nested(self):
            yield object()

    async def runner(*_args, **_kwargs):
        raise TimeoutError("provider text must not be surfaced")

    assert await sync_awin.run_source(
        Session(), runner, "products", dry_run=False, auto_publish=False
    ) == {"status": "failed", "reason": "source_timeout", "counts": {}}


async def test_probe_reads_both_sources_without_interacting_with_queue(monkeypatch):
    class Session:
        @asynccontextmanager
        async def begin(self):
            yield

    @asynccontextmanager
    async def session_maker():
        yield Session()

    source_runner = AsyncMock(
        side_effect=[
            {"status": "partial", "reason": "limit"},
            {"status": "succeeded"},
        ]
    )
    claims = AsyncMock()
    monkeypatch.setattr(awin_sync, "run_awin_source", object())
    monkeypatch.setattr(sync_awin, "run_source", source_runner)
    monkeypatch.setattr(sync_awin, "async_session_maker", session_maker)
    monkeypatch.setattr(
        sync_awin, "AwinRunService", lambda _session: SimpleNamespace(claim=claims)
    )

    assert await sync_awin._run(Namespace(probe=True, daily=False)) == 0
    assert [call.args[2] for call in source_runner.await_args_list] == [
        "offers",
        "products",
    ]
    assert all(
        call.kwargs == {"dry_run": True, "auto_publish": False}
        for call in source_runner.await_args_list
    )
    claims.assert_not_called()


async def test_daily_drains_other_jobs_even_when_one_is_unsuccessful(monkeypatch):
    @asynccontextmanager
    async def session_maker():
        yield object()

    jobs = SimpleNamespace(
        daily=AsyncMock(),
        claim=AsyncMock(
            side_effect=[Claim("first", 2, exhausted=True), Claim("second", 1), None]
        ),
        process=AsyncMock(return_value="succeeded"),
    )
    monkeypatch.setattr(sync_awin, "async_session_maker", session_maker)
    monkeypatch.setattr(sync_awin, "AwinRunService", lambda _session: jobs)

    assert await sync_awin._run(Namespace(probe=False, daily=True)) == 1
    jobs.daily.assert_awaited_once_with(dry_run=False)
    assert jobs.process.await_args.args[0].id == "second"


@pytest.mark.parametrize(
    ("database_url", "credentials", "expected"),
    [
        ("postgresql://localhost/test?sslmode=require", True, 2),
        ("postgresql://localhost/test?sslmode=verify-full", False, 2),
        ("postgresql://localhost/test?sslmode=verify-full", True, 0),
    ],
)
def test_entry_point_checks_tls_and_configuration_before_starting_worker(
    monkeypatch, database_url, credentials, expected
):
    execute = AsyncMock(return_value=0)
    monkeypatch.setattr(sync_awin, "_execute", execute)
    monkeypatch.setattr(
        sync_awin,
        "settings",
        SimpleNamespace(
            ENVIRONMENT="production",
            DATABASE_URL=database_url,
            AWIN_PUBLISHER_ID=1 if credentials else None,
            AWIN_OAUTH_API_TOKEN=object() if credentials else None,
        ),
    )

    assert sync_awin.main(["--probe"]) == expected

    if expected == 2:
        execute.assert_not_awaited()
    else:
        assert execute.await_args.args[0].probe is True


async def test_worker_reports_database_error_without_logging_driver_details(
    monkeypatch, caplog
):
    dispose = AsyncMock()
    monkeypatch.setattr(sync_awin, "engine", SimpleNamespace(dispose=dispose))
    monkeypatch.setattr(
        sync_awin, "_run", AsyncMock(side_effect=SQLAlchemyError("private driver text"))
    )

    assert await sync_awin._execute(Namespace(probe=False, daily=False)) == 1
    assert "private driver text" not in caplog.text
    assert "check migration and database access" in caplog.text
    dispose.assert_awaited_once()
