"""CLI safety and output tests for the product importer; no network or database."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any

import pytest

from app.core.awin_client import AwinError, AwinReason, ProductFilters, ProductsPage
from app.services.awin_product_import import ProductUnit
from commands import import_awin_products as command
from tests.fakes_admin_catalogue import NOW, FakeSession
from tests.fakes_products import FakeProductStore

RAW = {
    "uniqueProductId": "en_GB:gtin:036000291452",
    "product": {
        "id": "merchant-product-1",
        "title": "Running shoe",
        "description": "Lightweight shoe",
        "price": "14.99 GBP",
        "availability": "IN_STOCK",
        "link": "https://shop.example/products/shoe",
        "imageLink": "https://images.example/shoe.jpg",
    },
    "advertiserIds": ["1001"],
    "locale": "en_GB",
    "trackingLink": "https://www.awin1.com/pclick.php?p=123&a=456&m=1001",
}


class FakeClient:
    def __init__(
        self, pages: list[ProductsPage], error: Exception | None = None
    ) -> None:
        self.pages = pages
        self.error = error
        self.requests: list[tuple[ProductFilters, int, str | None]] = []
        self.closed = False

    async def fetch_products(
        self,
        filters: ProductFilters,
        *,
        limit: int,
        page_token: str | None = None,
    ) -> ProductsPage:
        self.requests.append((filters, limit, page_token))
        if self.error is not None:
            raise self.error
        return self.pages.pop(0)

    async def aclose(self) -> None:
        self.closed = True


class FakeAuditor:
    def __init__(self) -> None:
        self.actions: list[str] = []

    async def record_system_action(
        self,
        source: str,
        *,
        action: str,
        resource: str,
        resource_id: str | None = None,
        before: Any = None,
        after: Any = None,
        details: Any = None,
    ) -> None:
        self.actions.append(action)


class Units:
    def __init__(self) -> None:
        self.store = FakeProductStore()
        self.session = FakeSession()
        self.auditor = FakeAuditor()
        self.opened = 0

    @asynccontextmanager
    async def open(self) -> AsyncIterator[ProductUnit]:
        self.opened += 1
        yield ProductUnit(self.store, self.session, self.auditor)


def run(
    args: list[str],
    client: FakeClient,
    units: Units | None = None,
) -> int:
    return command.main(
        args,
        client=client,
        units=units.open if units else None,
        now=NOW,
    )


def test_dry_run_fetches_and_validates_without_opening_units(
    capsys: pytest.CaptureFixture[str],
) -> None:
    client = FakeClient([ProductsPage((RAW,))])
    units = Units()

    code = run(["--dry-run", "--limit", "3"], client, units)

    assert code == 0
    assert (
        "dry run, nothing was written. fetched 1 product(s)" in capsys.readouterr().out
    )
    assert client.requests[0][1] == 3
    assert units.opened == 0
    assert client.closed


def test_import_creates_draft_and_reports_counts(
    capsys: pytest.CaptureFixture[str],
) -> None:
    client = FakeClient([ProductsPage((RAW,))])
    units = Units()

    code = run([], client, units)

    output = capsys.readouterr().out
    assert code == 0
    assert "created 1, updated 0, unchanged 0" in output
    assert len(units.store.records) == 1
    assert client.closed


def test_empty_feed_reports_locale_and_access_diagnostic(
    capsys: pytest.CaptureFixture[str],
) -> None:
    code = run(["--dry-run"], FakeClient([ProductsPage(())]))

    assert code == 0
    assert "no products matched locale=en_GB" in capsys.readouterr().out


def test_invalid_bounds_fail_before_fetching(
    capsys: pytest.CaptureFixture[str],
) -> None:
    client = FakeClient([ProductsPage((RAW,))])

    code = run(["--limit", "0"], client)

    assert code == 2
    assert client.requests == []
    assert "--limit must be between 1 and 5000" in capsys.readouterr().err


def test_api_failure_is_sanitized_and_uses_failure_exit_code(
    capsys: pytest.CaptureFixture[str],
) -> None:
    client = FakeClient([], AwinError(AwinReason.CONNECTION_ERROR))

    code = run(["--dry-run"], client)

    assert code == 1
    output = capsys.readouterr().err
    assert "failed" in output
    assert "CONNECTION_ERROR" not in output
    assert client.closed


def test_missing_credentials_are_reported_without_constructing_client(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    import app.core.config

    monkeypatch.setattr(
        app.core.config,
        "settings",
        SimpleNamespace(AWIN_PUBLISHER_ID=None, AWIN_OAUTH_API_TOKEN=None),
    )

    code = command.main(["--dry-run"])

    assert code == 2
    assert "AWIN_PUBLISHER_ID and AWIN_OAUTH_API_TOKEN" in capsys.readouterr().err
