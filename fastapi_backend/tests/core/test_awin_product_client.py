"""The public Awin product-search endpoint, exercised without a network or real token."""

from collections.abc import Callable
from typing import Any

import httpx
import pytest
from pydantic import SecretStr

from app.core.awin_client import (
    PUBLIC_BASE_URL,
    AwinError,
    AwinReason,
    HttpxAwinClient,
    ProductFilters,
)

TOKEN = "fake-awin-product-token"
PUBLISHER_ID = 424242
PRODUCT = {
    "uniqueProductId": "en_GB:gtin:036000291452",
    "product": {"id": "merchant-id", "title": "Running shoe"},
    "advertiserIds": ["1001"],
    "locale": "en_GB",
    "trackingLink": "https://www.awin1.com/pclick.php?p=123&a=456&m=1001",
}
Handler = Callable[[httpx.Request], httpx.Response]


class CountingLimiter:
    def __init__(self) -> None:
        self.acquired = 0

    async def acquire(self) -> None:
        self.acquired += 1


class Recorder:
    def __init__(self, answer: httpx.Response) -> None:
        self.answer = answer
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.answer


def build(handler: Handler) -> tuple[HttpxAwinClient, CountingLimiter]:
    limiter = CountingLimiter()
    client = HttpxAwinClient(
        PUBLISHER_ID,
        SecretStr(TOKEN),
        transport=httpx.MockTransport(handler),
        limiter=limiter,
    )
    return client, limiter


async def test_products_use_the_documented_public_api_and_bearer_header() -> None:
    recorder = Recorder(
        httpx.Response(
            200,
            json={"results": [PRODUCT], "nextPageToken": "opaque-next-page"},
        )
    )
    client, limiter = build(recorder)

    page = await client.fetch_products(ProductFilters(locale="en_GB"), limit=100)

    request = recorder.requests[0]
    assert request.method == "GET"
    assert str(request.url) == (
        f"{PUBLIC_BASE_URL}/v1/publishers/{PUBLISHER_ID}/products"
        "?locale=en_GB&limit=100"
    )
    assert request.headers["authorization"] == f"Bearer {TOKEN}"
    assert request.url.query.decode().find(TOKEN) == -1
    assert page.items == (PRODUCT,)
    assert page.next_page_token == "opaque-next-page"
    assert limiter.acquired == 1


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"results": "not-a-list"},
        {"results": [PRODUCT], "nextPageToken": 12},
        {"results": [PRODUCT], "unexpected": True},
    ],
)
async def test_unrecognised_product_response_fails_closed(payload: Any) -> None:
    client, _ = build(Recorder(httpx.Response(200, json=payload)))

    with pytest.raises(AwinError) as caught:
        await client.fetch_products(ProductFilters(locale="en_GB"), limit=100)

    assert caught.value.reason is AwinReason.UNRECOGNISED_RESPONSE


@pytest.mark.parametrize("limit", [0, 101])
async def test_product_page_size_outside_the_official_range_is_refused(
    limit: int,
) -> None:
    recorder = Recorder(httpx.Response(200, json={"results": []}))
    client, limiter = build(recorder)

    with pytest.raises(ValueError, match="limit"):
        await client.fetch_products(ProductFilters(locale="en_GB"), limit=limit)

    assert recorder.requests == [] and limiter.acquired == 0


async def test_a_missing_product_filter_is_refused_before_any_request() -> None:
    recorder = Recorder(httpx.Response(200, json={"results": []}))
    client, limiter = build(recorder)

    with pytest.raises(ValueError, match="filter"):
        await client.fetch_products(ProductFilters(), limit=100)

    assert recorder.requests == [] and limiter.acquired == 0
