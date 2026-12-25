"""In-memory product records and stores for catalogue tests."""

from dataclasses import replace
from typing import Any

from app.models.platform.product import ProductStatus
from app.repositories.products import ProductPage, ProductRecord
from tests.fakes_admin_catalogue import NOW


def make_product(product_id: str = "product1", **changes: Any) -> ProductRecord:
    record = ProductRecord(
        id=product_id,
        provider="awin",
        external_id="feed-item-1",
        category_id="category-beauty",
        category_auto_assigned=True,
        category_review_required=False,
        locale="en_GB",
        product_id="feed-item-1",
        title="Reusable bottle",
        description="A stainless steel bottle.",
        brand="Example",
        gtin="1234567890123",
        mpn="BOTTLE-1",
        price_minor=2499,
        currency="GBP",
        availability="IN_STOCK",
        condition="NEW",
        source_url="https://shop.example.com/bottle",
        image_url="https://images.example.com/bottle.jpg",
        google_product_category=None,
        product_type=None,
        age_group=None,
        gender=None,
        advertiser_ids=["123"],
        tracking_url="https://www.awin1.com/cread.php?awinmid=123",
        join_url=None,
        status=ProductStatus.DRAFT,
        source_hash="a" * 64,
        applied_source_hash="a" * 64,
        applied_content_hash="b" * 64,
        source_changed_at=None,
        created_at=NOW,
        updated_at=NOW,
    )
    return replace(record, **changes)


class FakeProductStore:
    def __init__(self, *records: ProductRecord) -> None:
        self.records = {record.id: record for record in records}
        self.locked: list[str] = []
        self.counter = len(records)
        self.enabled_category_slugs = {
            "category-beauty": "beauty",
            "category-food-drink": "food-drink",
            "category-baby-kids": "baby-kids",
            "category-pets": "pets",
            "category-home-cleaning": "home-cleaning",
            "category-health-wellness": "health-wellness",
            "category-other": "other",
        }

    async def category_id_for_slug(self, slug: str) -> str | None:
        return next(
            (
                category_id
                for category_id, category_slug in self.enabled_category_slugs.items()
                if category_slug == slug
            ),
            None,
        )

    async def enabled_category_slug(self, category_id: str) -> str | None:
        return self.enabled_category_slugs.get(category_id)

    async def lock_import_run(self) -> None:
        return None

    async def get_by_external_id(
        self, external_id: str, *, lock: bool = False
    ) -> ProductRecord | None:
        return next(
            (
                record
                for record in self.records.values()
                if record.provider == "awin" and record.external_id == external_id
            ),
            None,
        )

    async def get(self, product_id: str, *, lock: bool = False) -> ProductRecord | None:
        if lock:
            self.locked.append(product_id)
        return self.records.get(product_id)

    async def list_products(
        self,
        *,
        status: ProductStatus | None,
        locale: str | None,
        query: str | None,
        limit: int,
        offset: int,
        public_only: bool = False,
    ) -> ProductPage:
        records = list(self.records.values())
        if status is not None:
            records = [record for record in records if record.status is status]
        if public_only:
            records = [
                record
                for record in records
                if record.status is ProductStatus.PUBLISHED
                and record.tracking_url is not None
            ]
        if locale is not None:
            records = [record for record in records if record.locale == locale]
        if query:
            records = [
                record
                for record in records
                if query.casefold() in record.title.casefold()
                or query.casefold() in record.product_id.casefold()
                or (
                    record.brand is not None
                    and query.casefold() in record.brand.casefold()
                )
            ]
        total = len(records)
        return ProductPage(records[offset : offset + limit], total)

    async def update(self, product_id: str, values: dict[str, Any]) -> ProductRecord:
        record = replace(self.records[product_id], **values)
        self.records[product_id] = record
        return record

    async def insert(self, values: dict[str, Any]) -> ProductRecord:
        self.counter += 1
        record = replace(
            make_product(f"product-{self.counter}"),
            **values,
        )
        self.records[record.id] = record
        return record
