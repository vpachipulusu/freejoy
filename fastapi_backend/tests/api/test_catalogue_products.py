from collections.abc import AsyncIterator

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.deps import get_rate_limiter
from app.api.v1.catalogue_products import get_product_service
from app.main import create_app
from app.models.platform.product import ProductStatus
from app.repositories.products import ProductPage, ProductRecord
from tests.fakes import FakeRateLimiter, as_limiter
from tests.fakes_products import make_product

KEY = "test-only-internal-service-key-not-for-deployment"


class ProductServiceDouble:
    def __init__(self, product: ProductRecord | None) -> None:
        self.product = product
        self.list_call: tuple[str | None, int, int] | None = None

    async def list_products(
        self, locale: str | None, limit: int, offset: int
    ) -> ProductPage:
        self.list_call = (locale, limit, offset)
        items = [self.product] if self.product else []
        return ProductPage(items[offset : offset + limit], len(items))

    async def get_product(self, product_id: str) -> ProductRecord | None:
        if self.product is None or self.product.id != product_id:
            return None
        return self.product


def build(service: ProductServiceDouble) -> tuple[FastAPI, AsyncClient]:
    app = create_app()
    app.dependency_overrides[get_product_service] = lambda: service
    app.dependency_overrides[get_rate_limiter] = lambda: as_limiter(FakeRateLimiter())
    return app, AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
        headers={"X-Internal-Key": KEY},
    )


@pytest.fixture
async def product_client() -> AsyncIterator[tuple[AsyncClient, ProductServiceDouble]]:
    service = ProductServiceDouble(
        make_product("public1", status=ProductStatus.PUBLISHED)
    )
    app, client = build(service)
    async with client:
        yield client, service
    app.dependency_overrides.clear()


async def test_public_list_excludes_affiliate_and_editorial_fields(
    product_client: tuple[AsyncClient, ProductServiceDouble],
) -> None:
    client, service = product_client

    response = await client.get("/v1/catalogue/products?locale=en_GB&limit=3&offset=0")

    assert response.status_code == 200
    body = response.json()["data"]
    assert (body["total"], body["limit"], body["offset"]) == (1, 3, 0)
    assert set(body["items"][0]) == {
        "id",
        "locale",
        "product_id",
        "title",
        "description",
        "brand",
        "price_minor",
        "currency",
        "availability",
        "image_url",
        "earns_commission",
    }
    assert body["items"][0]["earns_commission"] is True
    assert service.list_call == ("en_GB", 3, 0)
    assert "tracking_url" not in response.text


async def test_destination_returns_404_for_missing_or_unpublished_product() -> None:
    app, client = build(ProductServiceDouble(None))

    async with client:
        response = await client.get("/v1/catalogue/products/missing/destination")
    app.dependency_overrides.clear()

    assert response.status_code == 404
    assert "destination_url" not in response.text
