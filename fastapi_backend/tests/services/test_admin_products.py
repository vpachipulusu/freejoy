import pytest

from app.core.permissions import AdminContext
from app.core.url_probe import ProbeReason, ProbeResult, ProbeStatus
from app.models.platform.product import ProductStatus
from app.services.admin_catalogue_errors import (
    InvalidInput,
    OfferChanged,
    PublishBlocked,
)
from app.services.admin_products import AdminProductService
from app.services.catalogue_products import CatalogueProductService
from app.services.product_fingerprint import product_review_token
from tests.fakes_admin_catalogue import FakeAuditor, FakeSession
from tests.fakes_products import FakeProductStore, make_product

ADMIN = AdminContext(
    user_id="admin-1",
    role="admin",
    permissions=frozenset({"offers.read", "offers.write", "offers.publish"}),
)


class FakeProbe:
    def __init__(self, result: ProbeResult) -> None:
        self.result = result
        self.urls: list[str] = []

    async def check(self, url: str) -> ProbeResult:
        self.urls.append(url)
        return self.result


@pytest.mark.asyncio
async def test_publish_requires_a_current_review_token_and_records_audit() -> None:
    product = make_product()
    store = FakeProductStore(product)
    session = FakeSession()
    auditor = FakeAuditor()
    service = AdminProductService(store, session, auditor)

    published = await service.publish_product(
        ADMIN, product.id, product_review_token(product)
    )

    assert published.product.status is ProductStatus.PUBLISHED
    assert store.locked == [product.id]
    assert session.commits == 1
    assert auditor.rows[0]["action"] == "admin.products.publish"


@pytest.mark.asyncio
async def test_bulk_publish_blocks_unreachable_source_without_publishing() -> None:
    product = make_product()
    store = FakeProductStore(product)
    session = FakeSession()
    auditor = FakeAuditor()
    service = AdminProductService(store, session, auditor)
    probe = FakeProbe(ProbeResult(ProbeStatus.UNREACHABLE, ProbeReason.CLIENT_ERROR))

    with pytest.raises(PublishBlocked):
        await service.publish_product_checked(
            ADMIN, product.id, product_review_token(product), probe
        )

    assert probe.urls == [product.source_url]
    assert store.records[product.id].status is ProductStatus.DRAFT
    assert session.commits == 0 and auditor.rows == []


@pytest.mark.asyncio
async def test_bulk_publish_does_not_probe_awin_tracking_urls() -> None:
    product = make_product(source_url=None)
    store = FakeProductStore(product)
    service = AdminProductService(store, FakeSession(), FakeAuditor())
    probe = FakeProbe(ProbeResult(ProbeStatus.REACHABLE, ProbeReason.OK))

    published = await service.publish_product_checked(
        ADMIN, product.id, product_review_token(product), probe
    )

    assert probe.urls == []
    assert published.product.status is ProductStatus.PUBLISHED


@pytest.mark.asyncio
async def test_stale_review_token_does_not_publish_or_commit() -> None:
    product = make_product()
    store = FakeProductStore(product)
    session = FakeSession()
    service = AdminProductService(store, session, FakeAuditor())

    with pytest.raises(OfferChanged):
        await service.publish_product(ADMIN, product.id, "0" * 64)

    assert store.records[product.id].status is ProductStatus.DRAFT
    assert session.commits == 0


@pytest.mark.asyncio
async def test_uncategorized_fallback_cannot_be_published_until_reassigned() -> None:
    product = make_product(
        category_id="category-other",
        category_auto_assigned=True,
        category_review_required=True,
    )
    store = FakeProductStore(product)
    service = AdminProductService(store, FakeSession(), FakeAuditor())

    with pytest.raises(PublishBlocked) as error:
        await service.publish_product(ADMIN, product.id, product_review_token(product))

    assert "category_review_required" in error.value.reasons
    assert store.records[product.id].status is ProductStatus.DRAFT


@pytest.mark.asyncio
async def test_checked_publish_blocks_unclassified_product_without_probing() -> None:
    product = make_product(category_review_required=True)
    store = FakeProductStore(product)
    service = AdminProductService(store, FakeSession(), FakeAuditor())
    probe = FakeProbe(ProbeResult(ProbeStatus.REACHABLE, ProbeReason.OK))

    with pytest.raises(PublishBlocked) as error:
        await service.publish_product_checked(
            ADMIN, product.id, product_review_token(product), probe
        )

    assert "category_review_required" in error.value.reasons
    assert probe.urls == []
    assert store.records[product.id].status is ProductStatus.DRAFT


@pytest.mark.asyncio
async def test_manual_category_selection_clears_fallback_review_requirement() -> None:
    product = make_product(
        category_id="category-other",
        category_auto_assigned=True,
        category_review_required=True,
    )
    store = FakeProductStore(product)
    store.enabled_category_slugs = {
        "category-other": "other",
        "category-beauty": "beauty",
    }
    service = AdminProductService(store, FakeSession(), FakeAuditor())

    updated = await service.update_product(
        ADMIN,
        product.id,
        {"category_id": "category-beauty"},
        product_review_token(product),
    )

    assert updated.product.category_id == "category-beauty"
    assert updated.product.category_auto_assigned is False
    assert updated.product.category_review_required is False
    assert updated.review_token != product_review_token(product)


@pytest.mark.asyncio
async def test_manual_category_selection_rejects_disabled_category() -> None:
    product = make_product()
    store = FakeProductStore(product)
    store.enabled_category_slugs = {}
    service = AdminProductService(store, FakeSession(), FakeAuditor())

    with pytest.raises(InvalidInput, match="unknown_category"):
        await service.update_product(
            ADMIN,
            product.id,
            {"category_id": "category-disabled"},
            product_review_token(product),
        )


@pytest.mark.asyncio
async def test_public_page_is_limited_to_published_products() -> None:
    draft = make_product("draft")
    published = make_product("published", status=ProductStatus.PUBLISHED)
    service = CatalogueProductService(FakeProductStore(draft, published))

    page = await service.list_products(locale="en_GB", limit=24, offset=0)

    assert [product.id for product in page.products] == ["published"]


@pytest.mark.asyncio
async def test_public_product_lookup_hides_category_review_fallback() -> None:
    product = make_product(
        "needs-category",
        status=ProductStatus.PUBLISHED,
        category_review_required=True,
    )
    service = CatalogueProductService(FakeProductStore(product))

    assert await service.get_product(product.id) is None
