"""Repeat imports create products, refresh untouched drafts and protect editor decisions."""

import dataclasses
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any

from app.core.awin_client import ProductFilters, ProductsPage
from app.models.platform.product import ProductStatus
from app.repositories.products import ProductRecord
from app.services.awin_product_import import (
    ImportOptions,
    ProductPublisher,
    ProductUnit,
    run_product_import,
)

NOW = datetime(2026, 12, 15, 12, tzinfo=UTC)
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
    def __init__(self, pages: list[ProductsPage]) -> None:
        self.pages = pages
        self.requests: list[tuple[ProductFilters, str | None, int]] = []

    async def fetch_products(
        self, filters: ProductFilters, *, limit: int, page_token: str | None = None
    ) -> ProductsPage:
        self.requests.append((filters, page_token, limit))
        return self.pages.pop(0)

    async def aclose(self) -> None:
        pass


class FakeSession:
    async def commit(self) -> None:
        pass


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


class FakeStore:
    def __init__(self) -> None:
        self.products: dict[str, ProductRecord] = {}
        self.counter = 0
        self.category_ids = {
            "beauty": "category-beauty",
            "food-drink": "category-food-drink",
            "baby-kids": "category-baby-kids",
            "pets": "category-pets",
            "home-cleaning": "category-home-cleaning",
            "health-wellness": "category-health-wellness",
            "other": "category-other",
        }

    async def lock_import_run(self) -> None:
        pass

    async def category_id_for_slug(self, slug: str) -> str | None:
        return self.category_ids.get(slug)

    async def get_by_external_id(
        self, external_id: str, *, lock: bool = False
    ) -> ProductRecord | None:
        return self.products.get(external_id)

    async def insert(self, values: dict[str, Any]) -> ProductRecord:
        self.counter += 1
        record = ProductRecord(
            id=f"product-{self.counter}",
            status=ProductStatus.DRAFT,
            created_at=NOW,
            updated_at=NOW,
            **values,
        )
        self.products[record.external_id] = record
        return record

    async def update(self, product_id: str, values: dict[str, Any]) -> ProductRecord:
        existing = next(p for p in self.products.values() if p.id == product_id)
        updated = dataclasses.replace(
            existing, **values, updated_at=NOW + timedelta(minutes=1)
        )
        self.products[updated.external_id] = updated
        return updated


class FakeDatabase:
    def __init__(self) -> None:
        self.store = FakeStore()
        self.auditor = FakeAuditor()
        self.commits = 0
        self.publish: ProductPublisher | None = None

    @asynccontextmanager
    async def unit(self) -> AsyncIterator[ProductUnit]:
        yield ProductUnit(self.store, FakeSession(), self.auditor, self.publish)
        self.commits += 1


def product_page(item: object, next_page_token: str | None = None) -> ProductsPage:
    return ProductsPage((item,), next_page_token)


async def run(client: FakeClient, db: FakeDatabase, **options: Any) -> Any:
    return await run_product_import(
        client,
        db.unit,
        ImportOptions(locale="en_GB", **options),
        NOW,
    )


async def test_import_creates_draft_and_repeat_is_idempotent() -> None:
    db = FakeDatabase()

    first = await run(FakeClient([product_page(RAW)]), db)
    second = await run(FakeClient([product_page(RAW)]), db)

    assert first.created == 1 and second.unchanged == 1
    stored = db.store.products["en_GB:gtin:036000291452"]
    assert stored.status is ProductStatus.DRAFT
    assert db.commits == 2
    assert db.auditor.actions == ["admin.products.import"]


async def test_import_routes_from_product_type_before_google_category() -> None:
    db = FakeDatabase()
    item = {
        **RAW,
        "product": {
            **RAW["product"],
            "productType": "Home & Garden > Kitchen",
            "googleProductCategory": "Beauty & Personal Care",
        },
    }

    await run(FakeClient([product_page(item)]), db)

    stored = db.store.products["en_GB:gtin:036000291452"]
    assert stored.product_type == "Home & Garden > Kitchen"
    assert stored.google_product_category == "Beauty & Personal Care"
    assert getattr(stored, "category_id", None) == "category-home-cleaning"
    assert getattr(stored, "category_auto_assigned", None) is True
    assert getattr(stored, "category_review_required", None) is False
    assert stored.status is ProductStatus.DRAFT


async def test_import_uses_google_category_when_product_type_is_unrecognized() -> None:
    db = FakeDatabase()
    item = {
        **RAW,
        "product": {
            **RAW["product"],
            "productType": "Miscellaneous",
            "googleProductCategory": "Food, Beverages & Tobacco > Beverages",
        },
    }

    await run(FakeClient([product_page(item)]), db)

    stored = db.store.products["en_GB:gtin:036000291452"]
    assert stored.product_type == "Miscellaneous"
    assert stored.google_product_category == "Food, Beverages & Tobacco > Beverages"
    assert getattr(stored, "category_id", None) == "category-food-drink"
    assert getattr(stored, "category_review_required", None) is False


async def test_import_routes_unclassified_products_to_reviewable_other() -> None:
    db = FakeDatabase()

    await run(FakeClient([product_page(RAW)]), db)

    stored = db.store.products["en_GB:gtin:036000291452"]
    assert getattr(stored, "category_id", None) == "category-other"
    assert getattr(stored, "category_review_required", None) is True
    assert stored.status is ProductStatus.DRAFT


async def test_import_does_not_auto_publish_unclassified_products() -> None:
    db = FakeDatabase()
    published: list[str] = []

    async def publish(_product: Any, record: ProductRecord) -> str:
        published.append(record.id)
        return "published"

    db.publish = publish

    report = await run(FakeClient([product_page(RAW)]), db)

    assert report.created == 1
    assert published == []
    assert db.store.products["en_GB:gtin:036000291452"].status is ProductStatus.DRAFT


async def test_source_taxonomy_refreshes_an_auto_assigned_category() -> None:
    db = FakeDatabase()
    initial = {
        **RAW,
        "product": {**RAW["product"], "productType": "Beauty > skincare"},
    }
    await run(FakeClient([product_page(initial)]), db)
    changed = {
        **initial,
        "product": {**initial["product"], "productType": "Home > kitchen"},
    }

    report = await run(FakeClient([product_page(changed)]), db)

    stored = db.store.products["en_GB:gtin:036000291452"]
    assert report.updated == 1
    assert stored.product_type == "Home > kitchen"
    assert stored.category_id == "category-home-cleaning"
    assert stored.category_auto_assigned is True


async def test_source_taxonomy_refresh_preserves_an_editor_category() -> None:
    db = FakeDatabase()
    initial = {
        **RAW,
        "product": {**RAW["product"], "productType": "Beauty > skincare"},
    }
    await run(FakeClient([product_page(initial)]), db)
    imported = db.store.products["en_GB:gtin:036000291452"]
    edited = dataclasses.replace(
        imported,
        category_id="category-pets",
        category_auto_assigned=False,
        category_review_required=False,
    )
    db.store.products[edited.external_id] = edited
    changed = {
        **initial,
        "product": {**initial["product"], "productType": "Home > kitchen"},
    }

    await run(FakeClient([product_page(changed)]), db)

    stored = db.store.products[edited.external_id]
    assert stored.product_type == "Home > kitchen"
    assert stored.category_id == "category-pets"
    assert stored.category_auto_assigned is False


async def test_source_updates_refresh_only_an_untouched_draft() -> None:
    db = FakeDatabase()
    await run(FakeClient([product_page(RAW)]), db)
    changed = {
        **RAW,
        "product": {**RAW["product"], "title": "Updated running shoe"},
    }

    report = await run(FakeClient([product_page(changed)]), db)

    assert report.updated == 1
    stored = db.store.products["en_GB:gtin:036000291452"]
    assert stored.title == "Updated running shoe"
    assert stored.applied_source_hash == stored.source_hash
    assert stored.source_changed_at is None


async def test_source_updates_never_overwrite_an_editor_change_or_published_product() -> (
    None
):
    db = FakeDatabase()
    await run(FakeClient([product_page(RAW)]), db)
    imported = db.store.products["en_GB:gtin:036000291452"]
    edited = dataclasses.replace(imported, title="Editor-approved title")
    db.store.products[edited.external_id] = edited
    changed = {
        **RAW,
        "product": {**RAW["product"], "title": "New source title"},
    }

    report = await run(FakeClient([product_page(changed)]), db)

    assert report.source_changed == 1
    stored = db.store.products[edited.external_id]
    assert stored.title == "Editor-approved title"
    assert stored.source_changed_at == NOW
    assert stored.applied_source_hash != stored.source_hash


async def test_product_pagination_uses_the_cursor_and_stops_at_the_limit() -> None:
    db = FakeDatabase()
    client = FakeClient(
        [
            product_page(RAW, "opaque-page-token"),
            product_page({**RAW, "uniqueProductId": "en_GB:gtin:036000291453"}),
        ]
    )

    report = await run(client, db, limit=1)

    assert report.received == 1 and report.stopped_early == "limit"
    assert len(client.requests) == 1
    assert client.requests[0][1:] == (None, 1)


async def test_join_only_products_stay_drafts_and_cannot_be_published() -> None:
    db = FakeDatabase()
    item = {key: value for key, value in RAW.items() if key != "trackingLink"}
    item["joinUrl"] = "https://ui.awin.com/awin/affiliate/45678/merchant-profile/1001"

    report = await run(FakeClient([product_page(item)]), db)

    assert report.created == 1
    stored = db.store.products["en_GB:gtin:036000291452"]
    assert stored.status is ProductStatus.DRAFT and stored.tracking_url is None
