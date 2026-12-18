"""Tests for the public /v1/catalogue/launches endpoints."""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.deps import get_rate_limiter
from app.api.v1.catalogue_launches import get_launch_service
from app.main import create_app
from app.models.platform.product_launch import LaunchStage
from app.repositories.catalogue_launches import (
    LaunchMerchantFacet,
    PublicCategoryInfo,
    PublicLaunchFilters,
    PublicLaunchPage,
    PublicLaunchRecord,
    PublicMerchantInfo,
)
from app.services.catalogue_launches import CatalogueLaunchService
from tests.fakes import FakeRateLimiter, as_limiter

KEY = "test-only-internal-service-key-not-for-deployment"
PUBLISHED_AT = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)


def make_public_launch(
    launch_id: str,
    *,
    slug: str,
    title: str = "Acme Brew Pro",
    merchant_slug: str = "acme",
    merchant_name: str = "Acme",
    category_slug: str | None = "kitchen",
    stage: LaunchStage = LaunchStage.JUST_LAUNCHED,
    is_sponsored: bool = False,
    featured: bool = False,
    promote_in_banner: bool = False,
) -> PublicLaunchRecord:
    return PublicLaunchRecord(
        id=launch_id,
        title=title,
        slug=slug,
        tagline="Next-gen home brewing",
        description=["First paragraph."],
        merchant=PublicMerchantInfo(
            id=f"m_{merchant_slug}",
            name=merchant_name,
            slug=merchant_slug,
            website="https://acme.example.com",
            logo_url=None,
        ),
        category=(
            PublicCategoryInfo(
                id="c_kitchen",
                name="Kitchen & Home",
                slug=category_slug,
                short_name="Kitchen",
            )
            if category_slug
            else None
        ),
        launch_stage=stage,
        launch_date=date(2026, 12, 15),
        key_features=[{"title": "Fast heat", "detail": "Ready in 45 seconds."}],
        specs=[{"label": "Weight", "value": "1.2kg"}],
        price_minor=12900,
        currency="GBP",
        hero_image_url="https://cdn.example.com/brew.jpg",
        hero_image_alt="Acme Brew Pro",
        gallery_images=[],
        cta_url="https://acme.example.com/brew-pro",
        cta_label="See launch",
        is_sponsored=is_sponsored,
        featured=featured,
        promote_in_banner=promote_in_banner,
        published_at=PUBLISHED_AT,
        updated_at=PUBLISHED_AT,
    )


class FakePublicLaunchStore:
    def __init__(self, items: list[PublicLaunchRecord]) -> None:
        self.items = items
        self.last_filters: PublicLaunchFilters | None = None

    async def list_launches(
        self, filters: PublicLaunchFilters, limit: int, offset: int
    ) -> PublicLaunchPage:
        self.last_filters = filters
        matched = list(self.items)
        if filters.merchant_slug:
            matched = [i for i in matched if i.merchant.slug == filters.merchant_slug]
        if filters.category_slug:
            matched = [
                i
                for i in matched
                if i.category and i.category.slug == filters.category_slug
            ]
        if filters.stage:
            matched = [i for i in matched if i.launch_stage == filters.stage]
        if filters.featured is not None:
            matched = [i for i in matched if i.featured is filters.featured]
        if filters.banner is not None:
            matched = [i for i in matched if i.promote_in_banner is filters.banner]
        if filters.query:
            q = filters.query.lower()
            matched = [
                i
                for i in matched
                if q in i.title.lower()
                or q in i.tagline.lower()
                or q in i.merchant.name.lower()
            ]
        merchants = sorted(
            {LaunchMerchantFacet(i.merchant.slug, i.merchant.name) for i in self.items},
            key=lambda m: m.name,
        )
        return PublicLaunchPage(
            launches=matched[offset : offset + limit],
            total_count=len(matched),
            merchants=merchants,
        )

    async def get_by_slug(self, slug: str) -> PublicLaunchRecord | None:
        for item in self.items:
            if item.slug == slug:
                return item
        return None

    async def list_related(
        self,
        launch_id: str,
        merchant_id: str,
        category_id: str | None,
        limit: int = 3,
    ) -> list[PublicLaunchRecord]:
        _ = (merchant_id, category_id)
        return [i for i in self.items if i.id != launch_id][:limit]


def build_app(store: FakePublicLaunchStore) -> tuple[FastAPI, AsyncClient]:
    app = create_app()
    app.dependency_overrides[get_launch_service] = lambda: CatalogueLaunchService(store)
    app.dependency_overrides[get_rate_limiter] = lambda: as_limiter(FakeRateLimiter())
    return app, AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
        headers={"X-Internal-Key": KEY},
    )


@pytest.fixture
async def launch_client() -> AsyncIterator[tuple[AsyncClient, FakePublicLaunchStore]]:
    store = FakePublicLaunchStore(
        [
            make_public_launch(
                "l1",
                slug="acme-brew-pro",
                title="Acme Brew Pro",
                featured=True,
                promote_in_banner=True,
                is_sponsored=True,
            ),
            make_public_launch(
                "l2",
                slug="nordic-grinder",
                title="Nordic Grinder",
                merchant_slug="nordic",
                merchant_name="Nordic",
                stage=LaunchStage.COMING_SOON,
            ),
        ]
    )
    app, client = build_app(store)
    async with client:
        yield client, store
    app.dependency_overrides.clear()


async def test_public_list_filters_and_etag_304(
    launch_client: tuple[AsyncClient, FakePublicLaunchStore],
) -> None:
    client, store = launch_client

    res = await client.get(
        "/v1/catalogue/launches?featured=true&banner=true&stage=JUST_LAUNCHED&q=Brew"
    )
    assert res.status_code == 200
    assert res.headers["cache-control"] == "private, max-age=60"
    etag = res.headers["etag"]
    data = res.json()["data"]
    assert data["total_count"] == 1
    assert data["launches"][0]["slug"] == "acme-brew-pro"
    assert data["launches"][0]["is_sponsored"] is True
    assert "commercial_basis" not in res.text
    assert store.last_filters is not None
    assert store.last_filters.featured is True
    assert store.last_filters.banner is True

    # ETag 304
    not_mod = await client.get(
        "/v1/catalogue/launches?featured=true&banner=true&stage=JUST_LAUNCHED&q=Brew",
        headers={"If-None-Match": etag},
    )
    assert not_mod.status_code == 304


async def test_public_detail_returns_related_and_404_for_missing(
    launch_client: tuple[AsyncClient, FakePublicLaunchStore],
) -> None:
    client, _ = launch_client

    res = await client.get("/v1/catalogue/launches/acme-brew-pro")
    assert res.status_code == 200
    assert res.headers["cache-control"] == "private, max-age=60"
    body = res.json()["data"]
    assert body["launch"]["slug"] == "acme-brew-pro"
    assert len(body["related"]) == 1
    assert body["related"][0]["slug"] == "nordic-grinder"

    missing = await client.get("/v1/catalogue/launches/does-not-exist")
    assert missing.status_code == 404
    assert missing.json()["code"] == "launch_not_found"
