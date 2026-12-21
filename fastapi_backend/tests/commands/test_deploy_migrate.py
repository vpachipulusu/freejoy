"""Unit tests for automatic backend deployment migrations (commands.deploy_migrate)."""

from __future__ import annotations

import io
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest

from commands.deploy_migrate import (
    BACKEND_ROOT,
    build_alembic_command,
    resolve_migration_target,
    run_deploy_migrations,
)


def _recording_runner(
    calls: list[dict[str, Any]],
    *,
    returncode: int = 0,
    error: BaseException | None = None,
) -> Any:
    def _run(
        command: list[str],
        *,
        cwd: Path,
        env: dict[str, str],
        timeout: int,
        check: bool,
    ) -> subprocess.CompletedProcess[str]:
        calls.append(
            {
                "command": command,
                "cwd": cwd,
                "env": env,
                "timeout": timeout,
                "check": check,
            }
        )
        if error is not None:
            raise error
        return subprocess.CompletedProcess(command, returncode)

    return _run


@pytest.mark.parametrize(
    ("vercel_env", "direct_url"),
    [
        (
            "production",
            "postgresql://prod_user:super-secret-prod@prod-db.example/app?sslmode=require",
        ),
        (
            "preview",
            "postgresql://prev_user:super-secret-prev@prev-db.example/app_preview?sslmode=require",
        ),
        (
            "development",
            "postgresql://dev_user:super-secret-dev@dev-db.example/app_dev?sslmode=require",
        ),
    ],
)
def test_runs_alembic_upgrade_head_for_every_backend_deployment_environment(
    vercel_env: str, direct_url: str
) -> None:
    calls: list[dict[str, Any]] = []
    stdout, stderr = io.StringIO(), io.StringIO()
    env = {
        "VERCEL_ENV": vercel_env,
        "DATABASE_URL_DIRECT": direct_url,
        "DATABASE_URL": "postgresql://pooled:pooled-secret@pooler.example/app",
    }

    code = run_deploy_migrations(
        env,
        runner=_recording_runner(calls),
        which=lambda _name: "/usr/local/bin/uv",
        stdout=stdout,
        stderr=stderr,
    )

    assert code == 0
    assert len(calls) == 1
    assert calls[0]["command"] == ["uv", "run", "alembic", "upgrade", "head"]
    assert calls[0]["cwd"] == BACKEND_ROOT
    assert calls[0]["env"]["DATABASE_URL_DIRECT"] == direct_url
    assert f"environment='{vercel_env}'" in stdout.getvalue()
    assert "DATABASE_URL_DIRECT" in stdout.getvalue()
    assert stderr.getvalue() == ""
    assert "super-secret" not in stdout.getvalue()
    assert "super-secret" not in stderr.getvalue()
    assert "pooled-secret" not in stdout.getvalue()


@pytest.mark.parametrize("vercel_env", ["production", "preview", "development", ""])
def test_fails_visibly_when_no_database_url_is_configured(vercel_env: str) -> None:
    calls: list[dict[str, Any]] = []
    stdout, stderr = io.StringIO(), io.StringIO()
    env = {"VERCEL_ENV": vercel_env} if vercel_env else {}

    code = run_deploy_migrations(
        env,
        runner=_recording_runner(calls),
        which=lambda _name: "/usr/local/bin/uv",
        stdout=stdout,
        stderr=stderr,
    )

    assert code == 1
    assert calls == []
    assert "neither DATABASE_URL_DIRECT nor DATABASE_URL is set" in stderr.getvalue()


def test_falls_back_to_database_url_with_warning_when_direct_is_absent() -> None:
    calls: list[dict[str, Any]] = []
    stdout, stderr = io.StringIO(), io.StringIO()
    env = {
        "VERCEL_ENV": "preview",
        "DATABASE_URL": "postgresql://prev:top-secret-pw@prev.example/db",
    }

    code = run_deploy_migrations(
        env,
        runner=_recording_runner(calls),
        which=lambda _name: "/usr/local/bin/uv",
        stdout=stdout,
        stderr=stderr,
    )

    assert code == 0
    assert len(calls) == 1
    assert calls[0]["command"] == ["uv", "run", "alembic", "upgrade", "head"]
    assert "falling back to DATABASE_URL" in stderr.getvalue()
    assert "top-secret-pw" not in stderr.getvalue()
    assert "top-secret-pw" not in stdout.getvalue()


@pytest.mark.parametrize("vercel_env", ["production", "preview"])
def test_propagates_alembic_nonzero_exit_code_to_block_deploy(
    vercel_env: str,
) -> None:
    calls: list[dict[str, Any]] = []
    stdout, stderr = io.StringIO(), io.StringIO()
    env = {
        "VERCEL_ENV": vercel_env,
        "DATABASE_URL_DIRECT": "postgresql://u:secret@db.example/app",
    }

    code = run_deploy_migrations(
        env,
        runner=_recording_runner(calls, returncode=2),
        which=lambda _name: "/usr/local/bin/uv",
        stdout=stdout,
        stderr=stderr,
    )

    assert code == 2
    assert f"failed with exit code 2 in environment '{vercel_env}'" in stderr.getvalue()
    assert "secret" not in stderr.getvalue()


def test_returns_nonzero_when_alembic_times_out() -> None:
    calls: list[dict[str, Any]] = []
    stdout, stderr = io.StringIO(), io.StringIO()
    env = {
        "VERCEL_ENV": "production",
        "DATABASE_URL_DIRECT": "postgresql://u:secret@db.example/app",
    }

    code = run_deploy_migrations(
        env,
        runner=_recording_runner(
            calls,
            error=subprocess.TimeoutExpired(
                cmd=["uv", "run", "alembic", "upgrade", "head"],
                timeout=30,
            ),
        ),
        which=lambda _name: "/usr/local/bin/uv",
        stdout=stdout,
        stderr=stderr,
        timeout_seconds=30,
    )

    assert code == 1
    assert "timed out after 30s" in stderr.getvalue()


def test_returns_nonzero_when_command_cannot_be_executed() -> None:
    calls: list[dict[str, Any]] = []
    stdout, stderr = io.StringIO(), io.StringIO()
    env = {
        "VERCEL_ENV": "production",
        "DATABASE_URL_DIRECT": "postgresql://u:secret@db.example/app",
    }

    code = run_deploy_migrations(
        env,
        runner=_recording_runner(calls, error=FileNotFoundError("uv not found")),
        which=lambda _name: "/usr/local/bin/uv",
        stdout=stdout,
        stderr=stderr,
    )

    assert code == 1
    assert "failed to execute migration command" in stderr.getvalue()


def test_build_alembic_command_falls_back_to_python_module_without_uv() -> None:
    assert build_alembic_command(
        which=lambda _name: None, python_executable="/opt/venv/bin/python"
    ) == ["/opt/venv/bin/python", "-m", "alembic", "upgrade", "head"]


def test_resolve_migration_target_uses_environment_fallback_outside_vercel() -> None:
    target = resolve_migration_target(
        {
            "ENVIRONMENT": "staging",
            "DATABASE_URL_DIRECT": "postgresql://u:p@staging.example/db",
        }
    )

    assert target.environment == "staging"
    assert target.url_source == "DATABASE_URL_DIRECT"


def test_alembic_env_acquires_advisory_xact_lock_before_running_migrations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Concurrent deployments serialize on pg_advisory_xact_lock inside the migration transaction."""
    events: list[tuple[str, Any]] = []

    class _FakeDialect:
        name = "postgresql"

    class _FakeConnection:
        dialect = _FakeDialect()

        def execute(self, statement: Any, params: dict[str, Any] | None = None) -> None:
            events.append(("execute", str(statement), params))

    class _FakeContext:
        config = type("Cfg", (), {"config_file_name": None})()

        def is_offline_mode(self) -> bool:
            return False

        def configure(self, **kwargs: Any) -> None:
            events.append(("configure", list(kwargs)))

        @contextmanager
        def begin_transaction(self) -> Any:
            events.append(("begin_transaction", None))
            yield
            events.append(("commit_transaction", None))

        def run_migrations(self) -> None:
            events.append(("run_migrations", None))

    import alembic.context

    fake_ctx = _FakeContext()
    monkeypatch.setattr(alembic, "context", fake_ctx)
    monkeypatch.setenv("DATABASE_URL_DIRECT", "postgresql://u:p@localhost:5432/app")

    env_path = BACKEND_ROOT / "alembic_migrations" / "env.py"
    namespace: dict[str, Any] = {"__file__": str(env_path), "__name__": "test_env_mod"}
    source = env_path.read_text(encoding="utf-8")
    # Load definitions without invoking run_migrations_online() at module tail.
    preamble, _sep, _tail = source.partition("\nif context.is_offline_mode():")
    exec(compile(preamble, str(env_path), "exec"), namespace)  # noqa: S102

    namespace["do_run_migrations"](_FakeConnection())

    lock_index = next(
        i
        for i, event in enumerate(events)
        if event[0] == "execute" and "pg_advisory_xact_lock" in event[1]
    )
    run_index = next(
        i for i, event in enumerate(events) if event[0] == "run_migrations"
    )
    begin_index = next(
        i for i, event in enumerate(events) if event[0] == "begin_transaction"
    )
    assert begin_index < lock_index < run_index
    assert events[lock_index][2] == {"lock_id": namespace["MIGRATION_ADVISORY_LOCK_ID"]}
    assert sys.executable  # sanity
