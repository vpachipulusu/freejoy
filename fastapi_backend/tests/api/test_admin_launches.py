"""Tests for ProductLaunch model constraints and /v1/admin/launches API."""

from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, date, datetime
from typing import Annotated, Any

import pytest
from fastapi import Header, HTTPException
from httpx import ASGITransport, AsyncClient

from app.api.admin import get_admin_repository
from app.api.auth import get_session_identity
from app.api.deps import get_rate_limiter, get_session
from app.api.v1.admin_launches import get_launch_service
from app.core.firebase import VerifiedIdentity
from app.core.permissions import AdminContext
from app.main import create_app
from app.models.platform.offer import CommercialBasis
from app.models.platform.product_launch import (
    LaunchStage,
    LaunchStatus,
    ProductLaunch,
)
from app.repositories.admin import AdminGrant
from app.repositories.admin_launches import LaunchFilters, LaunchPage, LaunchRecord
from app.services.admin_catalogue_errors import PublishBlocked
from app.services.admin_launches import AdminLaunchService
from tests.fakes import FakeRateLimiter, as_limiter
from tests.fakes_admin_catalogue import NOW, FakeAuditor, FakeSession

KEY = "test-only-internal-service-key-not-for-deployment"

LAUNCH_BODY: dict[str, Any] = {
    "title": "Acme Smart Brew Kettle",
    "tagline": "Precision temperature control in 90 seconds",
    "description": [
        "Built for pour-over coffee and loose-leaf tea lovers.",
        "Holds your target temperature for up to 45 minutes.",
    ],
    "merchant_id": "mer1",
    "category_id": "cat1",
    "launch_stage": "JUST_LAUNCHED",
    "launch_date": "2026-12-01",
    "key_features": [
        {"title": "1-degree precision", "detail": "Set any target from 40C to 100C."},
        {"title": "Quiet boil", "detail": "Double-walled stainless steel chamber."},
    ],
    "specs": [
        {"label": "Capacity", "value": "1.0L"},
        {"label": "Power", "value": "2200W"},
    ],
    "price_minor": 8900,
    "currency": "GBP",
    "hero_image_url": "https://cdn.example.com/kettle-hero.jpg",
    "hero_image_alt": "Acme Smart Brew Kettle on oak counter",
    "gallery_images": [
        {
            "url": "https://cdn.example.com/kettle-side.jpg",
            "alt": "Side profile showing gooseneck spout",
        }
    ],
    "cta_url": "https://shop.example.com/smart-brew-kettle",
    "cta_label": "Explore launch",
    "commercial_basis": "EDITORIAL",
    "featured": True,
    "promote_in_banner": False,
}


def make_launch(
    launch_id: str = "lnch1",
    *,
    title: str = "Acme Smart Brew Kettle",
    slug: str = "acme-smart-brew-kettle",
    merchant_id: str = "mer1",
    category_id: str | None = "cat1",
    status: LaunchStatus = LaunchStatus.DRAFT,
    featured: bool = False,
    promote_in_banner: bool = False,
    published_at: datetime | None = None,
) -> LaunchRecord:
    return LaunchRecord(
        id=launch_id,
        title=title,
        slug=slug,
        tagline="Precision temperature control in 90 seconds",
        description=["Paragraph one."],
        merchant_id=merchant_id,
        merchant_name="Acme Co",
        merchant_slug="acme-co",
        category_id=category_id,
        category_name="Kitchen" if category_id else None,
        category_slug="kitchen" if category_id else None,
        launch_stage=LaunchStage.JUST_LAUNCHED,
        launch_date=date(2026, 12, 1),
        key_features=[{"title": "Fast", "detail": "Boils in 90s"}],
        specs=[{"label": "Capacity", "value": "1L"}],
        price_minor=8900,
        currency="GBP",
        hero_image_url="https://cdn.example.com/kettle.jpg",
        hero_image_alt="Kettle",
        gallery_images=[],
        cta_url="https://shop.example.com/kettle",
        cta_label="Explore launch",
        commercial_basis=CommercialBasis.EDITORIAL,
        status=status,
        featured=featured,
        promote_in_banner=promote_in_banner,
        published_at=published_at,
        created_at=NOW,
        updated_at=NOW,
    )


async def test_retailer_contradiction_blocks_launch_publish():
    store, session, auditor = (
        FakeLaunchStore(make_launch()),
        FakeSession(),
        FakeAuditor(),
    )

    async def contradictory(launch_id):
        return launch_id == "lnch1"

    service = AdminLaunchService(
        store, session, auditor, retailer_contradiction=contradictory
    )
    with pytest.raises(PublishBlocked, match="retailer_source_contradiction"):
        await service.publish_launch(
            AdminContext("admin1", "admin", frozenset()), "lnch1"
        )
    assert session.commits == 0


class FakeLaunchStore:
    def __init__(self, *items: LaunchRecord) -> None:
        self.items: dict[str, LaunchRecord] = {item.id: item for item in items}
        self.merchants: dict[str, tuple[str, str, bool]] = {
            "mer1": ("Acme Co", "acme-co", True),
            "mer_inactive": ("Dormant Co", "dormant-co", False),
        }
        self.categories: dict[str, tuple[str, str, bool]] = {
            "cat1": ("Kitchen", "kitchen", True),
            "cat_disabled": ("Old", "old", False),
        }
        self._seq = len(items)

    async def list_launches(
        self, filters: LaunchFilters, limit: int, offset: int
    ) -> LaunchPage:
        items = list(self.items.values())
        if filters.status is not None:
            items = [i for i in items if i.status == filters.status]
        if filters.merchant_id is not None:
            items = [i for i in items if i.merchant_id == filters.merchant_id]
        if filters.featured is not None:
            items = [i for i in items if i.featured is filters.featured]
        if filters.search:
            q = filters.search.lower()
            items = [
                i
                for i in items
                if q in i.title.lower()
                or q in i.tagline.lower()
                or q in i.merchant_name.lower()
            ]
        return LaunchPage(items[offset : offset + limit], len(items))

    async def get(self, launch_id: str, *, lock: bool = False) -> LaunchRecord | None:
        _ = lock
        return self.items.get(launch_id)

    async def slug_exists(self, slug: str) -> bool:
        return any(item.slug == slug for item in self.items.values())

    async def merchant_active(self, merchant_id: str) -> bool | None:
        entry = self.merchants.get(merchant_id)
        return None if entry is None else entry[2]

    async def category_enabled(self, category_id: str) -> bool | None:
        entry = self.categories.get(category_id)
        return None if entry is None else entry[2]

    async def insert(self, values: dict[str, Any]) -> LaunchRecord:
        self._seq += 1
        launch_id = f"lnch_{self._seq}"
        m_name, m_slug, _ = self.merchants[values["merchant_id"]]
        cat_id = values.get("category_id")
        c_name, c_slug = (
            (self.categories[cat_id][0], self.categories[cat_id][1])
            if cat_id is not None
            else (None, None)
        )
        record = LaunchRecord(
            id=launch_id,
            title=values["title"],
            slug=values["slug"],
            tagline=values["tagline"],
            description=list(values.get("description", [])),
            merchant_id=values["merchant_id"],
            merchant_name=m_name,
            merchant_slug=m_slug,
            category_id=cat_id,
            category_name=c_name,
            category_slug=c_slug,
            launch_stage=values["launch_stage"],
            launch_date=values.get("launch_date"),
            key_features=list(values.get("key_features", [])),
            specs=list(values.get("specs", [])),
            price_minor=values.get("price_minor"),
            currency=values.get("currency"),
            hero_image_url=values.get("hero_image_url"),
            hero_image_alt=values.get("hero_image_alt"),
            gallery_images=list(values.get("gallery_images", [])),
            cta_url=values["cta_url"],
            cta_label=values["cta_label"],
            commercial_basis=values["commercial_basis"],
            status=values["status"],
            featured=values.get("featured", False),
            promote_in_banner=values.get("promote_in_banner", False),
            published_at=values.get("published_at"),
            created_at=NOW,
            updated_at=NOW,
        )
        self.items[launch_id] = record
        return record

    async def update(self, launch_id: str, values: dict[str, Any]) -> LaunchRecord:
        current = self.items[launch_id]
        updated = replace(current, **values, updated_at=NOW)
        self.items[launch_id] = updated
        return updated


class FakeAdminRepo:
    def __init__(self, grants: dict[str, list[str]]) -> None:
        self._grants = grants

    async def get_grant(self, uid: str) -> AdminGrant | None:
        perms = self._grants.get(uid)
        if perms is None:
            return None
        return AdminGrant(uid, "admin", perms)


APP = create_app()


class Harness:
    def __init__(self) -> None:
        self.store = FakeLaunchStore()
        self.auditor = FakeAuditor()
        self.session = FakeSession()
        self.grants: dict[str, list[str]] = {
            "admin-all": ["offers.read", "offers.write", "offers.publish"],
            "admin-read": ["offers.read"],
            "admin-write": ["offers.read", "offers.write"],
        }


@pytest.fixture
def harness() -> Iterator[Harness]:
    h = Harness()

    async def fake_identity(
        x_test_uid: Annotated[str | None, Header()] = None,
    ) -> VerifiedIdentity:
        if not x_test_uid:
            raise HTTPException(401, "Missing session")
        return VerifiedIdentity(
            x_test_uid,
            f"{x_test_uid}@example.com",
            True,
            1_700_000_000,
        )

    async def fake_session() -> Any:
        yield h.session

    APP.dependency_overrides[get_session_identity] = fake_identity
    APP.dependency_overrides[get_session] = fake_session
    APP.dependency_overrides[get_admin_repository] = lambda: FakeAdminRepo(h.grants)
    APP.dependency_overrides[get_rate_limiter] = lambda: as_limiter(FakeRateLimiter())
    APP.dependency_overrides[get_launch_service] = lambda: AdminLaunchService(
        h.store, h.session, h.auditor, now=lambda: datetime(2026, 12, 18, tzinfo=UTC)
    )
    yield h
    APP.dependency_overrides.clear()


def _headers(uid: str = "admin-all") -> dict[str, str]:
    return {"X-Internal-Key": KEY, "X-Test-Uid": uid}


def test_product_launch_model_constraints() -> None:
    table = ProductLaunch.__table__
    check_names = {c.name for c in table.constraints if hasattr(c, "sqltext")}
    assert "ck_product_launches_price_currency_complete" in check_names
    assert "ck_product_launches_price_nonnegative" in check_names
    assert "ck_product_launches_currency_valid" in check_names
    assert "ck_product_launches_launch_stage_valid" in check_names
    assert "ck_product_launches_commercial_basis_valid" in check_names
    assert "ck_product_launches_status_valid" in check_names

    fks = {fk.column.table.name: fk.ondelete for fk in table.foreign_keys}
    assert fks["merchants"] == "RESTRICT"
    assert fks["categories"] == "SET NULL"


async def test_admin_create_read_update_and_list_launches(harness: Harness) -> None:
    async with AsyncClient(
        transport=ASGITransport(app=APP), base_url="http://test"
    ) as client:
        create_res = await client.post(
            "/v1/admin/launches", json=LAUNCH_BODY, headers=_headers()
        )
        assert create_res.status_code == 201
        created = create_res.json()["data"]
        assert created["status"] == "DRAFT"
        assert created["slug"] == "acme-smart-brew-kettle"
        assert created["published_at"] is None
        assert harness.session.commits == 1
        assert harness.auditor.rows[-1]["action"] == "create"
        assert harness.auditor.rows[-1]["resource"] == "product_launches"

        # Duplicate slug rejected with 409
        dup_res = await client.post(
            "/v1/admin/launches", json=LAUNCH_BODY, headers=_headers()
        )
        assert dup_res.status_code == 409
        assert dup_res.json()["code"] == "slug_taken"

        # Read
        read_res = await client.get(
            f"/v1/admin/launches/{created['id']}", headers=_headers("admin-read")
        )
        assert read_res.status_code == 200
        assert read_res.json()["data"]["title"] == LAUNCH_BODY["title"]

        # Update
        patch_res = await client.patch(
            f"/v1/admin/launches/{created['id']}",
            json={"tagline": "Updated precision tagline", "promote_in_banner": True},
            headers=_headers("admin-write"),
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["data"]["tagline"] == "Updated precision tagline"
        assert patch_res.json()["data"]["promote_in_banner"] is True
        assert harness.auditor.rows[-1]["action"] == "update"

        # List with filters
        list_res = await client.get(
            "/v1/admin/launches?status=DRAFT&featured=true&search=Kettle",
            headers=_headers("admin-read"),
        )
        assert list_res.status_code == 200
        page = list_res.json()["data"]
        assert page["total_count"] == 1
        assert page["launches"][0]["id"] == created["id"]


async def test_admin_launch_validation_errors(harness: Harness) -> None:
    async with AsyncClient(
        transport=ASGITransport(app=APP), base_url="http://test"
    ) as client:
        # Invalid URL scheme
        bad_url = {**LAUNCH_BODY, "cta_url": "javascript:alert(1)"}
        res = await client.post("/v1/admin/launches", json=bad_url, headers=_headers())
        assert res.status_code == 422
        assert res.json()["code"] == "invalid_http_url"

        # Price without currency
        bad_price = {**LAUNCH_BODY, "currency": None}
        res = await client.post(
            "/v1/admin/launches", json=bad_price, headers=_headers()
        )
        assert res.status_code == 422
        assert res.json()["code"] == "invalid_launch_price"

        # Unknown merchant
        bad_merchant = {**LAUNCH_BODY, "merchant_id": "missing_mer"}
        res = await client.post(
            "/v1/admin/launches", json=bad_merchant, headers=_headers()
        )
        assert res.status_code == 422
        assert res.json()["code"] == "unknown_merchant"


async def test_admin_launch_lifecycle_and_permissions(harness: Harness) -> None:
    harness.store.items["lnch1"] = make_launch(
        "lnch1", featured=True, promote_in_banner=True
    )
    harness.store.items["lnch_inactive"] = make_launch(
        "lnch_inactive", slug="dormant-item", merchant_id="mer_inactive"
    )

    async with AsyncClient(
        transport=ASGITransport(app=APP), base_url="http://test"
    ) as client:
        # Write admin cannot publish (needs offers.publish)
        forbidden = await client.post(
            "/v1/admin/launches/lnch1/publish", headers=_headers("admin-write")
        )
        assert forbidden.status_code == 403

        # Read admin cannot create (needs offers.write)
        forbidden_create = await client.post(
            "/v1/admin/launches", json=LAUNCH_BODY, headers=_headers("admin-read")
        )
        assert forbidden_create.status_code == 403

        # Inactive merchant blocks publish
        blocked = await client.post(
            "/v1/admin/launches/lnch_inactive/publish", headers=_headers()
        )
        assert blocked.status_code == 422
        assert blocked.json()["code"] == "publish_blocked"

        # Publish
        pub = await client.post("/v1/admin/launches/lnch1/publish", headers=_headers())
        assert pub.status_code == 200
        assert pub.json()["data"]["status"] == "PUBLISHED"
        assert pub.json()["data"]["published_at"] is not None
        assert harness.auditor.rows[-1]["action"] == "publish"

        # Unpublish
        unpub = await client.post(
            "/v1/admin/launches/lnch1/unpublish", headers=_headers()
        )
        assert unpub.status_code == 200
        assert unpub.json()["data"]["status"] == "DRAFT"
        assert harness.auditor.rows[-1]["action"] == "unpublish"

        # Archive clears promotion flags and blocks further edits
        arch = await client.post("/v1/admin/launches/lnch1/archive", headers=_headers())
        assert arch.status_code == 200
        assert arch.json()["data"]["status"] == "ARCHIVED"
        assert arch.json()["data"]["featured"] is False
        assert arch.json()["data"]["promote_in_banner"] is False

        edit_archived = await client.patch(
            "/v1/admin/launches/lnch1",
            json={"tagline": "Too late"},
            headers=_headers(),
        )
        assert edit_archived.status_code == 409
        assert edit_archived.json()["code"] == "illegal_transition"
