"""Enqueue a daily retailer sweep or independently drain queued requests."""

import argparse
import asyncio
import logging
from collections.abc import Sequence

from app.core.config import settings
from app.core.database import async_session_maker, engine
from app.models.platform.retailer_run import RetailerMode
from app.services.retailer_runs import RetailerRequestError, RetailerRunService
from app.services.retailer_worker import RetailerWorker

logger = logging.getLogger(__name__)
DRAIN_LIMIT = 2


async def run(mode: str) -> int:
    if not settings.RETAILER_IMPORT_WORKER_ENABLED:
        logger.warning("Retailer import processing is disabled")
        return 0
    had_failure = False
    try:
        async with async_session_maker() as session:
            queue = RetailerRunService(session)
            if mode != "queue":
                daily_mode: RetailerMode = (
                    "discover" if mode == "daily-discover" else "validate_published"
                )
                dry_run = (
                    settings.RETAILER_IMPORT_DAILY_DRY_RUN
                    if daily_mode == "discover"
                    else False
                )
                try:
                    await queue.enqueue(
                        daily_mode,
                        dry_run,
                        None,
                        f"{daily_mode}:{queue.clock().date().isoformat()}",
                    )
                except RetailerRequestError as error:
                    await session.rollback()
                    logger.error("Retailer daily enqueue refused: %s", error.reason)
                    had_failure = True
            worker = RetailerWorker(queue)
            for _ in range(DRAIN_LIMIT):
                claim = await queue.claim()
                if claim is None:
                    break
                status = claim.terminal_status or await worker.process(claim)
                if status in ("partial", "failed"):
                    logger.error(
                        "Retailer run %s finished with status %s", claim.id, status
                    )
                    had_failure = True
    finally:
        await engine.dispose()
    return int(had_failure)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "mode",
        choices=("queue", "daily-discover", "daily-validate"),
        default="queue",
        nargs="?",
    )
    args = parser.parse_args(argv)
    return asyncio.run(run(args.mode))


if __name__ == "__main__":
    raise SystemExit(main())
