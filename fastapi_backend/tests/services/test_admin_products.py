import pytest

from app.core.permissions import AdminContext
from app.models.platform.product import ProductStatus
from app.services.admin_catalogue_errors import OfferChanged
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
async def test_public_page_is_limited_to_published_products() -> None:
    draft = make_product("draft")
    published = make_product("published", status=ProductStatus.PUBLISHED)
    service = CatalogueProductService(FakeProductStore(draft, published))

    page = await service.list_products(locale="en_GB", limit=24, offset=0)

    assert [product.id for product in page.products] == ["published"]
