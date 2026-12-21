"""Run forward-only Alembic migrations during every backend deployment.

Invoked by Vercel's ``buildCommand`` for ``fastapi_backend`` (both as a standalone
Vercel project via ``fastapi_backend/vercel.json`` and as a service in the root
``vercel.json``). Frontend builds never invoke this command.

Behaviour:
- Runs on every backend deployment environment (``production``, ``preview``,
  ``development``, or custom), using that environment's own ``DATABASE_URL_DIRECT``
  (preferred, unpooled) or ``DATABASE_URL``.
- Fails visibly (non-zero exit) when no database URL is configured or when
  ``alembic upgrade head`` fails or times out, blocking the deployment instead of
  shipping code against an unmigrated schema.
- Forward-only: only executes ``alembic upgrade head``; never downgrades or resets.
- Never prints database URLs, credentials, or secrets.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TextIO

BACKEND_ROOT = Path(__file__).resolve().parent.parent
MIGRATION_TIMEOUT_SECONDS = 300
ALEMBIC_UPGRADE_ARGS: tuple[str, ...] = ("alembic", "upgrade", "head")


@dataclass(frozen=True)
class MigrationTarget:
    """Resolved deployment environment and database variable name (never the URL)."""

    environment: str
    url_source: str


def resolve_migration_target(env: Mapping[str, str]) -> MigrationTarget:
    """Determine the deployment environment and which database URL variable is set.

    Prefers ``DATABASE_URL_DIRECT`` (direct/unpooled endpoint) over ``DATABASE_URL``.
    Raises ``ValueError`` if neither is configured so the build fails visibly.
    """
    environment = (
        env.get("VERCEL_ENV") or env.get("ENVIRONMENT") or "unknown"
    ).strip() or "unknown"

    if (env.get("DATABASE_URL_DIRECT") or "").strip():
        return MigrationTarget(
            environment=environment,
            url_source="DATABASE_URL_DIRECT",
        )
    if (env.get("DATABASE_URL") or "").strip():
        return MigrationTarget(
            environment=environment,
            url_source="DATABASE_URL",
        )

    raise ValueError(
        f"deploy_migrate: neither DATABASE_URL_DIRECT nor DATABASE_URL is set "
        f"for environment '{environment}'; configure an environment-specific "
        "DATABASE_URL_DIRECT (never share production credentials with preview)."
    )


def build_alembic_command(
    which: Callable[[str], str | None] = shutil.which,
    python_executable: str = sys.executable,
) -> list[str]:
    """Build the forward-only ``alembic upgrade head`` command.

    Uses ``uv run alembic upgrade head`` when ``uv`` is available on PATH, falling back
    to ``<python> -m alembic upgrade head`` if invoked inside an already-activated
    virtualenv without ``uv`` on PATH.
    """
    if which("uv"):
        return ["uv", "run", *ALEMBIC_UPGRADE_ARGS]
    return [python_executable, "-m", *ALEMBIC_UPGRADE_ARGS]


def run_deploy_migrations(
    env: Mapping[str, str] | None = None,
    *,
    runner: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
    which: Callable[[str], str | None] = shutil.which,
    stdout: TextIO = sys.stdout,
    stderr: TextIO = sys.stderr,
    timeout_seconds: int = MIGRATION_TIMEOUT_SECONDS,
) -> int:
    """Check and apply Alembic migrations for the current deployment environment.

    Returns 0 on success and a non-zero exit code on missing configuration,
    migration failure, or timeout.
    """
    effective_env = dict(os.environ if env is None else env)

    try:
        target = resolve_migration_target(effective_env)
    except ValueError as exc:
        print(str(exc), file=stderr)
        return 1

    if target.url_source != "DATABASE_URL_DIRECT":
        print(
            f"deploy_migrate: warning: DATABASE_URL_DIRECT is not set for "
            f"environment '{target.environment}'; falling back to DATABASE_URL.",
            file=stderr,
        )

    command: Sequence[str] = build_alembic_command(which=which)
    print(
        f"deploy_migrate: running migrations for environment='{target.environment}' "
        f"using {target.url_source} ({' '.join(command)})",
        file=stdout,
    )

    try:
        result = runner(
            list(command),
            cwd=BACKEND_ROOT,
            env=effective_env,
            timeout=timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired:
        print(
            f"deploy_migrate: alembic upgrade head timed out after {timeout_seconds}s "
            f"in environment '{target.environment}'.",
            file=stderr,
        )
        return 1
    except OSError as exc:
        print(
            f"deploy_migrate: failed to execute migration command: {exc}",
            file=stderr,
        )
        return 1

    if result.returncode != 0:
        print(
            f"deploy_migrate: alembic upgrade head failed with exit code "
            f"{result.returncode} in environment '{target.environment}'.",
            file=stderr,
        )
        return result.returncode

    print(
        f"deploy_migrate: migrations up to date for environment='{target.environment}'.",
        file=stdout,
    )
    return 0


def main() -> None:
    raise SystemExit(run_deploy_migrations())


if __name__ == "__main__":
    main()
