"""Drain a bounded Awin queue outside the web process, or run a read-only probe."""

import argparse
import asyncio
import logging
from collections.abc import Sequence
from typing import Protocol

from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import async_session_maker, engine
from app.models.platform.awin_run import AwinCursor, AwinImportRun, AwinSource
from app.services.awin_runs import SOURCES, AwinRunService

logger = logging.getLogger("yourapp.awin.worker")
SOURCE_TIMEOUT = 180
MAX_JOBS = 3


class SourceRunner(Protocol):
    async def __call__(
        self,
        session: AsyncSession,
        source: AwinSource,
        *,
        dry_run: bool,
        auto_publish: bool,
        cursor: AwinCursor,
    ) -> dict[str, object]: ...


def _verified_tls(database_url: str) -> bool:
    query = make_url(database_url).query
    return query.get("ssl", query.get("sslmode")) == "verify-full"


def _probe_read_completed(result: dict[str, object]) -> bool:
    return result["status"] == "succeeded" or (
        result["status"] == "partial" and result.get("reason") in ("limit", "max_pages")
    )


async def run_source(
    session: AsyncSession,
    runner: SourceRunner,
    source: AwinSource,
    *,
    dry_run: bool,
    auto_publish: bool,
    cursor: AwinCursor = None,
) -> dict[str, object]:
    try:
        async with asyncio.timeout(SOURCE_TIMEOUT), session.begin_nested() as unit:
            result = await runner(
                session,
                source,
                dry_run=dry_run,
                auto_publish=auto_publish and not dry_run,
                cursor=cursor,
            )
            if dry_run or result["status"] == "failed":
                await unit.rollback()
            return result
    except TimeoutError:
        return {"status": "failed", "reason": "source_timeout", "counts": {}}


async def _run(args: argparse.Namespace) -> int:
    from app.services.awin_sync import run_awin_source

    failed = False
    async with async_session_maker() as session:
        service = AwinRunService(session)
        if args.probe:
            async with session.begin():
                for source in SOURCES:
                    result = await run_source(
                        session,
                        run_awin_source,
                        source,
                        dry_run=True,
                        auto_publish=False,
                    )
                    logger.info(
                        "Awin read-only probe: source=%s status=%s reason=%s counts=%s",
                        source,
                        result["status"],
                        result.get("reason"),
                        result.get("counts"),
                    )
                    failed |= not _probe_read_completed(result)
            return int(failed)

        if args.daily:
            await service.daily(dry_run=False)

        async def process(
            run: AwinImportRun, source: AwinSource, cursor: AwinCursor
        ) -> dict[str, object]:
            return await run_source(
                session,
                run_awin_source,
                source,
                dry_run=run.dry_run,
                auto_publish=settings.AWIN_AUTO_PUBLISH,
                cursor=cursor,
            )

        for _ in range(MAX_JOBS):
            claim = await service.claim()
            if claim is None:
                break
            status = (
                "failed" if claim.exhausted else await service.process(claim, process)
            )
            logger.info("Awin run %s ended with status %s", claim.id, status)
            failed |= status != "succeeded"
    return int(failed)


async def _execute(args: argparse.Namespace) -> int:
    try:
        return await _run(args)
    except SQLAlchemyError:
        logger.error(
            "Awin worker could not finish its database transaction; check migration and database access"
        )
        return 1
    finally:
        await engine.dispose()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--probe",
        action="store_true",
        help="Read both sources without consuming or saving any jobs",
    )
    mode.add_argument(
        "--daily",
        action="store_true",
        help="Enqueue today's sweep before draining the queue",
    )
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if settings.ENVIRONMENT == "production" and not _verified_tls(
        settings.DATABASE_URL
    ):
        logger.error(
            "Use a verifier-enabled database URL (?sslmode=verify-full) for the Awin worker"
        )
        return 2
    if settings.AWIN_PUBLISHER_ID is None or settings.AWIN_OAUTH_API_TOKEN is None:
        logger.error(
            "Configure AWIN_PUBLISHER_ID and AWIN_OAUTH_API_TOKEN in the worker environment"
        )
        return 2
    return asyncio.run(_execute(args))


if __name__ == "__main__":
    raise SystemExit(main())
