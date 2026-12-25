import socket
from dataclasses import FrozenInstanceError

import pytest

from app.core import retailer_sources
from app.core.retailer_sources import (
    RETAILERS,
    CollectionFailure,
    RetailerSource,
    SourcePage,
    collect_retailer_page,
)


def test_no_unapproved_sources_are_registered() -> None:
    assert RETAILERS == {}


def test_retailer_keeps_an_immutable_snapshot_of_reviewed_pages() -> None:
    page = SourcePage("fruit", "Fruit", "https://shop.example.test/fruit")
    pages = {page.id: page}
    retailer = RetailerSource("fixture", "Fixture shop", pages)
    pages.clear()

    assert retailer.pages[page.id] == page
    with pytest.raises(TypeError):
        retailer.pages["other"] = page  # type: ignore[index]
    with pytest.raises(FrozenInstanceError):
        page.url = "https://elsewhere.example.test/"  # type: ignore[misc]


def test_page_keys_must_match_their_reviewed_ids() -> None:
    page = SourcePage("fruit", "Fruit", "https://shop.example.test/fruit")

    with pytest.raises(ValueError, match="page ID"):
        RetailerSource("fixture", "Fixture shop", {"wrong": page})


@pytest.mark.parametrize(
    "url",
    [
        "http://shop.example.test/fruit",
        "https://user@shop.example.test/fruit",
        "https://shop.example.test:443/fruit",
        "https://shop.example.test/fruit?campaign=1",
        "https://shop.example.test/fruit#",
        "https://shop.example.test/fruit/../drinks",
        "https://shop.example.test/%2ffruit",
        "https://127.0.0.1/fruit",
        "https://shop.example.test/fruit\n",
        f"https://{'.'.join(['a' * 63] * 4)}/fruit",
    ],
)
def test_noncanonical_or_non_https_page_is_not_admitted(url: str) -> None:
    with pytest.raises(ValueError, match="canonical HTTPS"):
        SourcePage("fruit", "Fruit", url)


@pytest.fixture
def reviewed_retailer(monkeypatch: pytest.MonkeyPatch) -> RetailerSource:
    page = SourcePage("fruit", "Fruit", "https://shop.example.test/fruit")
    retailer = RetailerSource("fixture", "Fixture shop", {page.id: page})
    monkeypatch.setattr(retailer_sources, "RETAILERS", {retailer.id: retailer})
    return retailer


@pytest.mark.parametrize(
    ("retailer_id", "page_id"),
    [("unknown", "fruit"), ("fixture", "https://shop.example.test/fruit")],
)
async def test_fetch_rejects_unapproved_bindings(
    retailer_id: str, page_id: str, reviewed_retailer: RetailerSource
) -> None:
    result = await collect_retailer_page(retailer_id, page_id)

    assert result == CollectionFailure("source_not_approved")


async def test_approved_page_cannot_fetch_without_isolation(
    monkeypatch: pytest.MonkeyPatch, reviewed_retailer: RetailerSource
) -> None:
    def forbidden_io(*args: object, **kwargs: object) -> None:
        pytest.fail("No network I/O may occur without fetch isolation")

    monkeypatch.setattr(socket, "getaddrinfo", forbidden_io)
    monkeypatch.setattr(socket.socket, "connect", forbidden_io)

    result = await collect_retailer_page(reviewed_retailer.id, "fruit")

    assert result == CollectionFailure("isolation_unavailable")
