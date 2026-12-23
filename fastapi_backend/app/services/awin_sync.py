"""Bounded Awin source execution in the worker's transaction."""

import asyncio
import logging
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Any, Literal

from httpx import TransportError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.awin_client import (
    MAX_PAGE_SIZE,
    MAX_PRODUCT_PAGE_SIZE,
    AwinReason,
    HttpxAwinClient,
)
from app.core.config import settings
from app.models.platform.awin_run import AwinCursor
from app.repositories.audit import AuditRepository
from app.repositories.awin_import import AwinImportRepository
from app.repositories.products import ProductRepository
from app.services.admin_catalogue_common import utc_now
from app.services.audit import AuditService
from app.services.awin_import_run import (
    ImportFailed,
    RunOptions,
    Unit,
    run_import,
)
from app.services.awin_product_import import (
    ImportOptions,
    ProductImportFailed,
    ProductUnit,
    run_product_import,
)
from app.services.awin_publication import AwinPublicationPolicy

MAX_SECONDS = 170
logger = logging.getLogger("yourapp.awin.worker")
OFFER_PAGES = 3
PRODUCT_PAGES = 5
LOCK_TIMEOUT_MS = 5_000
SOURCE_REASONS = frozenset(
    {
        "run_deadline",
        "lock_timeout",
        "pagination_repeat",
        "import_category_enabled",
        "missing_credentials",
        "source_scope_unverified",
        "import_error",
        "max_pages",
        "limit",
        *(reason.value for reason in AwinReason),
    }
)


def _result(
    counts: dict[str, int],
    reason: str | None,
    *,
    failed: bool = False,
    dry_run: bool,
    publication: Mapping[str, int] | None = None,
    skipped: Mapping[str, int] | None = None,
    progressed: bool = False,
) -> dict[str, Any]:
    if reason is not None and reason not in SOURCE_REASONS:
        reason = "import_error"
    useful = (
        counts.get("received", 0)
        if dry_run
        else sum(
            counts.get(key, 0)
            for key in (
                "created",
                "updated",
                "unchanged",
                "source_changed",
            )
        )
    )
    status = (
        ("partial" if useful or progressed else "failed")
        if failed
        else ("partial" if reason else "succeeded")
    )
    for key, value in (publication or {}).items():
        counts["published" if key == "published" else f"review_{key}"] = value
    counts["skipped"] = sum((skipped or {}).values())
    counts.update({f"skipped_{key}": value for key, value in (skipped or {}).items()})
    return {"status": status, "reason": reason, "counts": counts}


async def _run_offers(
    session: AsyncSession,
    client: HttpxAwinClient,
    now: datetime,
    publisher: int,
    *,
    dry_run: bool,
    auto_publish: bool,
    cursor: int,
) -> dict[str, Any]:
    @asynccontextmanager
    async def open_unit() -> AsyncIterator[Unit]:
        async with session.begin_nested():
            store = AwinImportRepository(session, LOCK_TIMEOUT_MS)
            auditor = AuditService(AuditRepository(session))
            policy = (
                AwinPublicationPolicy(session, auditor, publisher)
                if auto_publish
                else None
            )
            yield Unit(store, None, auditor, policy.publish_offer if policy else None)

    failed = False
    reason = None
    try:
        report = await run_import(
            client,
            None if dry_run else open_unit,
            RunOptions(
                publisher,
                dry_run=dry_run,
                limit=MAX_PAGE_SIZE * OFFER_PAGES,
                max_pages=OFFER_PAGES,
                max_seconds=MAX_SECONDS,
                cursor=cursor,
                require_complete_pages=True,
            ),
            now,
        )
    except ImportFailed as error:
        report, failed, reason = error.report, True, error.cause
    tally = report.tally
    pagination_reset = reason == "pagination_repeat" and cursor > 0
    progressed = report.next_cursor is not None and report.next_cursor > cursor
    result = _result(
        {
            "pages": report.pages,
            "received": report.received,
            "valid": report.valid,
            "created": tally.created,
            "updated": tally.updated,
            "unchanged": tally.unchanged,
            "source_changed": tally.source_changed,
        },
        reason or report.stopped_early,
        failed=failed,
        dry_run=dry_run,
        skipped=tally.skipped,
        publication=tally.publication,
        progressed=progressed,
    )
    if not dry_run:
        if pagination_reset:
            result["next_cursor"] = None
        elif reason != "pagination_repeat" and (not failed or progressed):
            result["next_cursor"] = report.next_cursor
    return result


async def _run_products(
    session: AsyncSession,
    client: HttpxAwinClient,
    now: datetime,
    publisher: int,
    *,
    dry_run: bool,
    auto_publish: bool,
    token: str | None,
) -> dict[str, Any]:
    locale = settings.AWIN_PRODUCT_LOCALE
    if not locale.endswith("_GB"):
        return _result({}, "source_scope_unverified", failed=True, dry_run=dry_run)
    store = ProductRepository(session, LOCK_TIMEOUT_MS)

    @asynccontextmanager
    async def open_unit() -> AsyncIterator[ProductUnit]:
        async with session.begin_nested():
            auditor = AuditService(AuditRepository(session))
            policy = (
                AwinPublicationPolicy(session, auditor, publisher)
                if auto_publish
                else None
            )
            yield ProductUnit(
                store, None, auditor, policy.publish_product if policy else None
            )

    failed = False
    reason = None
    try:
        report = await run_product_import(
            client,
            None if dry_run else open_unit,
            ImportOptions(
                locale,
                dry_run=dry_run,
                limit=MAX_PRODUCT_PAGE_SIZE * PRODUCT_PAGES,
                max_pages=PRODUCT_PAGES,
                max_seconds=MAX_SECONDS,
                page_token=token,
                require_complete_pages=True,
            ),
            now,
        )
    except ProductImportFailed as error:
        report, failed, reason = error.report, True, error.cause
    next_token = report.next_page_token
    progressed = next_token != token
    result = _result(
        {
            "pages": report.pages,
            "received": report.received,
            "valid": report.valid,
            "created": report.created,
            "updated": report.updated,
            "unchanged": report.unchanged,
            "source_changed": report.source_changed,
        },
        reason or report.stopped_early,
        failed=failed,
        dry_run=dry_run,
        skipped=report.skipped,
        publication=report.publication,
        progressed=progressed,
    )
    if not dry_run:
        if reason in {"pagination_repeat", "client_error"} and token is not None:
            # A stale starting cursor or a loop must not block future sweeps.
            result["next_cursor"] = None
        elif reason != "pagination_repeat" and progressed:
            result["next_cursor"] = next_token
    return result


async def run_awin_source(
    session: AsyncSession,
    source: Literal["offers", "products"],
    *,
    dry_run: bool,
    auto_publish: bool,
    cursor: AwinCursor = None,
) -> dict[str, Any]:
    """Run one UK source; only the caller commits. ``next_cursor`` is worker-internal."""
    publisher, token = settings.AWIN_PUBLISHER_ID, settings.AWIN_OAUTH_API_TOKEN
    if publisher is None or token is None:
        return _result({}, "missing_credentials", failed=True, dry_run=dry_run)
    client = HttpxAwinClient(publisher, token)
    try:
        if source == "offers":
            return await _run_offers(
                session,
                client,
                utc_now(),
                publisher,
                dry_run=dry_run,
                auto_publish=auto_publish and not dry_run,
                cursor=max(0, cursor) if not dry_run and type(cursor) is int else 0,
            )
        return await _run_products(
            session,
            client,
            utc_now(),
            publisher,
            dry_run=dry_run,
            auto_publish=auto_publish and not dry_run,
            token=cursor
            if not dry_run and isinstance(cursor, str) and 0 < len(cursor) <= 4096
            else None,
        )
    finally:
        try:
            async with asyncio.timeout(5):
                await client.aclose()
        except (TimeoutError, TransportError):
            logger.warning("Awin client did not close cleanly")
