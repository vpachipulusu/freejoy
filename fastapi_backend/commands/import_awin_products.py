"""Import Awin publisher products as unpublished drafts for admin review.

    uv run python -m commands.import_awin_products --dry-run
    uv run python -m commands.import_awin_products
    uv run python -m commands.import_awin_products --locale en_GB --limit 100 --max-pages 2

The command requires ``AWIN_PUBLISHER_ID`` and ``AWIN_OAUTH_API_TOKEN``. The token is sent only in an
Authorization header. Dry runs fetch and validate without opening a database session. Imports never
publish products and later runs never overwrite editor changes or replace affiliate URLs.
"""

import argparse
import asyncio
import sys
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime

from pydantic import SecretStr, ValidationError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from app.core.awin_client import AwinProductClient, HttpxAwinClient
from app.repositories.audit import AuditRepository
from app.repositories.products import DEFAULT_LOCK_TIMEOUT_MS, ProductRepository
from app.services.audit import AuditService
from app.services.awin_product_import import (
    DEFAULT_LIMIT,
    DEFAULT_MAX_PAGES,
    DEFAULT_MAX_SECONDS,
    MAX_LIMIT,
    MAX_MAX_PAGES,
    MAX_MAX_SECONDS,
    ImportOptions,
    ImportReport,
    ProductImportFailed,
    ProductUnit,
    UnitOpener,
    run_product_import,
)

PROG = "import-awin-products"


def database_units(maker: async_sessionmaker[AsyncSession]) -> UnitOpener:
    @asynccontextmanager
    async def open_unit() -> AsyncIterator[ProductUnit]:
        async with maker() as session:
            yield ProductUnit(
                ProductRepository(session, DEFAULT_LOCK_TIMEOUT_MS),
                session,
                AuditService(AuditRepository(session)),
            )

    return open_unit


def build_client(publisher_id: int, token: SecretStr) -> AwinProductClient:
    return HttpxAwinClient(publisher_id, token)


def _parse(argv: Sequence[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog=PROG,
        description=__doc__,
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument(
        "--locale",
        default=None,
        help="product feed locale (default: configured locale)",
    )
    parser.add_argument("--limit", type=int, default=DEFAULT_LIMIT)
    parser.add_argument("--max-pages", type=int, default=DEFAULT_MAX_PAGES)
    parser.add_argument("--max-seconds", type=int, default=DEFAULT_MAX_SECONDS)
    return parser.parse_args(argv)


def _fail(message: str, code: int) -> int:
    print(f"{PROG}: {message}", file=sys.stderr)
    return code


def _credentials() -> tuple[int, SecretStr, str] | str:
    try:
        from app.core.config import settings
    except ValidationError:
        return "settings are invalid; check DATABASE_URL and the Awin settings."
    missing = [
        name
        for name, value in (
            ("AWIN_PUBLISHER_ID", settings.AWIN_PUBLISHER_ID),
            ("AWIN_OAUTH_API_TOKEN", settings.AWIN_OAUTH_API_TOKEN),
        )
        if value is None
    ]
    if missing:
        return f"set {' and '.join(missing)} in the backend environment."
    assert settings.AWIN_PUBLISHER_ID is not None
    assert settings.AWIN_OAUTH_API_TOKEN is not None
    return (
        settings.AWIN_PUBLISHER_ID,
        settings.AWIN_OAUTH_API_TOKEN,
        settings.AWIN_PRODUCT_LOCALE,
    )


def _database() -> tuple[UnitOpener, AsyncEngine]:
    from app.core.database import async_session_maker, engine

    return database_units(async_session_maker), engine


async def _run(
    client: AwinProductClient,
    units: UnitOpener | None,
    options: ImportOptions,
    now: datetime,
    engine: AsyncEngine | None,
) -> ImportReport:
    try:
        return await run_product_import(client, units, options, now)
    finally:
        with suppress(Exception):
            await client.aclose()
        if engine is not None:
            with suppress(Exception):
                await engine.dispose()


def main(
    argv: Sequence[str] | None = None,
    *,
    client: AwinProductClient | None = None,
    units: UnitOpener | None = None,
    now: datetime | None = None,
) -> int:
    try:
        args = _parse(sys.argv[1:] if argv is None else argv)
    except SystemExit as stop:
        return stop.code if isinstance(stop.code, int) else 2
    for name, value, maximum in (
        ("--limit", args.limit, MAX_LIMIT),
        ("--max-pages", args.max_pages, MAX_MAX_PAGES),
        ("--max-seconds", args.max_seconds, MAX_MAX_SECONDS),
    ):
        if not 1 <= value <= maximum:
            return _fail(f"{name} must be between 1 and {maximum}.", 2)

    if client is None:
        credentials = _credentials()
        if isinstance(credentials, str):
            return _fail(credentials, 2)
        configured_publisher_id, token, configured_locale = credentials
        client = build_client(configured_publisher_id, token)
    else:
        configured_locale = "en_GB"
    locale = args.locale or configured_locale
    try:
        options = ImportOptions(
            locale=locale,
            dry_run=args.dry_run,
            limit=args.limit,
            max_pages=args.max_pages,
            max_seconds=args.max_seconds,
        )
    except ValueError as error:
        return _fail(str(error), 2)

    engine: AsyncEngine | None = None
    if not args.dry_run and units is None:
        units, engine = _database()
    try:
        report = asyncio.run(
            _run(client, units, options, now or datetime.now(UTC), engine)
        )
    except ProductImportFailed as failure:
        print(
            f"{PROG}: failed ({failure.cause}) {failure.stage}; "
            f"after {failure.report.pages} page(s), already committed and kept: "
            f"created {failure.report.created}, updated {failure.report.updated}, "
            f"unchanged {failure.report.unchanged}, source changed "
            f"{failure.report.source_changed}.",
            file=sys.stderr,
        )
        return 1
    except Exception as error:  # noqa: BLE001 - never print an API or database message
        return _fail(f"failed ({type(error).__name__}) before the run completed.", 1)

    prefix = "dry run, nothing was written. " if args.dry_run else ""
    print(
        f"{PROG}: {prefix}fetched {report.received} product(s) in {report.pages} page(s); "
        f"{report.valid} valid, {sum(report.skipped.values())} skipped."
    )
    if not args.dry_run:
        print(
            f"{PROG}: created {report.created}, updated {report.updated}, "
            f"unchanged {report.unchanged}, source changed and not applied "
            f"{report.source_changed}."
        )
    if report.skipped:
        reasons = ", ".join(
            f"{key} {count}" for key, count in sorted(report.skipped.items())
        )
        print(f"{PROG}: skipped by reason: {reasons}.")
    if report.received == 0:
        print(
            f"{PROG}: no products matched locale={locale}; confirm publisher access "
            "to product feeds and try another documented locale."
        )
    if report.stopped_early:
        print(
            f"{PROG}: stopped at --{report.stopped_early.replace('_', '-')}; "
            "more products may exist, increase the configured bound and run again."
        )
    return 0


if __name__ == "__main__":
    from app.core.logging import configure_logging

    configure_logging()
    sys.exit(main())
