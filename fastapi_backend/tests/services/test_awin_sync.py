import json
from dataclasses import replace
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.awin_client import AwinError, AwinReason, ProductsPage, PromotionsPage
from app.models.platform.offer import OfferStatus
from app.models.platform.product import ProductStatus
from app.services import awin_sync
from app.services.awin_offer_import import OfferImporter
from app.services.awin_product_import import ProductImporter
from app.services.awin_products import Product, parse_product
from app.services.awin_publication import AwinPublicationPolicy, voucher_approval_hash
from tests.awin_samples import NOW, PUBLISHER_ID, promotion
from tests.fakes_awin_import import FakeDatabase
from tests.services.test_awin_product_import import RAW, FakeAuditor, FakeStore


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    client = AsyncMock()
    monkeypatch.setattr(awin_sync, "HttpxAwinClient", lambda *args: client)
    monkeypatch.setattr(
        awin_sync,
        "settings",
        SimpleNamespace(
            AWIN_PUBLISHER_ID=PUBLISHER_ID,
            AWIN_OAUTH_API_TOKEN=SecretStr("fake"),
            AWIN_PRODUCT_LOCALE="en_GB",
        ),
    )
    return client


async def test_worker_stages_only_and_preserves_a_complete_rejected_page(
    client: AsyncMock,
) -> None:
    session = MagicMock(spec=AsyncSession)
    client.fetch_promotions.side_effect = [
        PromotionsPage(({},) * 200),
        AwinError(AwinReason.RATE_LIMITED),
    ]

    result = await awin_sync.run_awin_source(
        session,
        "offers",
        dry_run=False,
        auto_publish=False,
        cursor=3,
    )

    assert result["status"] == "partial"
    assert result["next_cursor"] == 4
    assert result["reason"] == "rate_limited"
    assert result["counts"]["skipped"] == 200
    assert [call.kwargs["page"] for call in client.fetch_promotions.call_args_list] == [
        4,
        5,
    ]
    session.commit.assert_not_awaited()


async def test_product_cursor_is_only_returned_in_internal_field(
    client: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = MagicMock(spec=AsyncSession)
    monkeypatch.setattr(awin_sync, "PRODUCT_PAGES", 1)
    client.fetch_products.return_value = ProductsPage(({},), "new-opaque-token")

    result = await awin_sync.run_awin_source(
        session,
        "products",
        dry_run=False,
        auto_publish=False,
        cursor="old-opaque-token",
    )

    assert result["status"] == "partial"
    assert client.fetch_products.call_args.kwargs["page_token"] == "old-opaque-token"
    assert result.pop("next_cursor") == "new-opaque-token"
    assert "opaque-token" not in json.dumps(result)
    session.commit.assert_not_awaited()


async def test_live_product_runner_stages_writes_in_a_savepoint_without_committing(
    client: AsyncMock,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = MagicMock(spec=AsyncSession)
    store = FakeStore()
    monkeypatch.setattr(awin_sync, "ProductRepository", lambda *_: store)
    monkeypatch.setattr(awin_sync, "AuditService", lambda *_: FakeAuditor())
    client.fetch_products.return_value = ProductsPage((RAW,))

    result = await awin_sync.run_awin_source(
        session,
        "products",
        dry_run=False,
        auto_publish=False,
    )

    assert result["status"] == "succeeded"
    assert result["counts"]["created"] == 1
    assert next(iter(store.products.values())).status is ProductStatus.DRAFT
    session.begin_nested.assert_called_once()
    session.begin_nested.return_value.__aexit__.assert_awaited_once()
    session.commit.assert_not_awaited()


@pytest.mark.parametrize(
    ("reason", "resets"),
    [(AwinReason.CLIENT_ERROR, True), (AwinReason.RATE_LIMITED, False)],
)
async def test_product_cursor_only_resets_on_a_potentially_invalid_token(
    client: AsyncMock,
    reason: AwinReason,
    resets: bool,
) -> None:
    client.fetch_products.side_effect = AwinError(reason)
    result = await awin_sync.run_awin_source(
        MagicMock(spec=AsyncSession),
        "products",
        dry_run=False,
        auto_publish=False,
        cursor="opaque",
    )
    assert result["status"] == "failed"
    assert ("next_cursor" in result) is resets
    assert result.get("next_cursor") is None


async def test_dry_product_feed_rejects_an_oversized_page_without_database_access(
    client: AsyncMock,
) -> None:
    session = MagicMock(spec=AsyncSession)
    client.fetch_products.return_value = ProductsPage(({},) * 101, "opaque")

    result = await awin_sync.run_awin_source(
        session, "products", dry_run=True, auto_publish=True
    )

    assert result["reason"] == "unrecognised_response"
    assert result["status"] == "failed"
    assert result["counts"]["received"] == 0
    assert "opaque" not in json.dumps(result)
    assert not session.mock_calls


def _policy(
    mapping: dict[str, Any], *, was_published: bool = False
) -> AwinPublicationPolicy:
    policy = AwinPublicationPolicy(
        MagicMock(spec=AsyncSession), FakeAuditor(), PUBLISHER_ID, lambda: NOW
    )
    policy.state = SimpleNamespace(
        setting=AsyncMock(return_value=mapping),
        was_offer_published=AsyncMock(return_value=was_published),
    )
    policy.categories = SimpleNamespace(
        get=AsyncMock(return_value=SimpleNamespace(enabled=True, slug="shopping"))
    )
    policy.merchants = SimpleNamespace(
        get=AsyncMock(
            return_value=SimpleNamespace(active=True, website="https://acme.example")
        )
    )
    return policy


@pytest.mark.parametrize("was_published", [False, True])
async def test_offer_requires_exact_uk_approval_and_never_republishes(
    was_published: bool,
) -> None:
    item = promotion(voucher={"code": None})
    db = FakeDatabase()
    async with db.unit() as unit:
        await OfferImporter(
            unit.store, unit.session, unit.auditor, lambda: NOW
        ).import_batch([item])
    merchant_id = next(iter(db.committed.merchants))
    mapping = {
        "77": {
            "uk_programme": True,
            "merchant_id": merchant_id,
            "merchant_host": "www.acme.example",
            "category_id": "approved",
            "code_free_vouchers": {"1001": voucher_approval_hash(item)},
        },
    }

    async with db.unit() as unit:
        policy = _policy(mapping, was_published=was_published)
        policy.offers = unit.store
        policy.auditor = unit.auditor
        result = await OfferImporter(
            unit.store,
            unit.session,
            unit.auditor,
            lambda: NOW,
            publish=policy.publish_offer,
        ).import_batch([item])

    offer = next(iter(db.committed.offers.values()))
    if was_published:
        assert offer.status is OfferStatus.DRAFT
        assert result.publication == {"offer_review_required": 1}
    else:
        assert offer.status is OfferStatus.PUBLISHED
        assert offer.last_verified_at == NOW
        assert result.publication == {"published": 1}
        assert (
            db.committed.audits[-1]["details"]["verification_method"]
            == "source_validation"
        )
        assert offer.category_id == "approved"


@pytest.mark.parametrize(
    ("price", "target", "merchant_host", "expected"),
    [
        ("12.95 GBP", "face-cream", "acme.example", "published"),
        (
            "0.00 GBP",
            "face-cream",
            "acme.example",
            "product_evidence_missing",
        ),
        ("12.95 GBP", "different-item", "acme.example", "destination_not_approved"),
        (
            "12.95 GBP",
            "face-cream",
            "changed.example",
            "destination_not_approved",
        ),
    ],
)
async def test_product_requires_paid_display_data_and_exact_destination(
    price: str,
    target: str,
    merchant_host: str,
    expected: str,
) -> None:
    raw = {
        **RAW,
        "advertiserIds": ["77"],
        "trackingLink": (
            f"https://www.awin1.com/cread.php?awinmid=77&awinaffid={PUBLISHER_ID}"
            f"&ued=https%3A%2F%2F{merchant_host}%2F{target}"
        ),
        "product": {
            **RAW["product"],
            "id": "merchant-product-face-cream",
            "title": "Moisturising face cream",
            "description": "A face cream for everyday use",
            "price": price,
            "condition": "NEW",
            "link": f"https://{merchant_host}/face-cream",
            "productType": "Beauty > Skincare",
            "googleProductCategory": "Beauty & Personal Care",
        },
    }
    product = parse_product(raw, expected_locale="en_GB")
    assert isinstance(product, Product)
    policy = _policy(
        {
            "77": {
                "uk_programme": True,
                "merchant_id": "merchant",
                "merchant_host": "acme.example",
                "category_id": "approved",
                "product_category": "Beauty & Personal Care",
            }
        }
    )
    policy.merchants.get.return_value = SimpleNamespace(
        active=True,
        website=f"https://{merchant_host}",
    )
    policy.offers = SimpleNamespace(find_merchant_id=AsyncMock(return_value="merchant"))
    store = FakeStore()
    policy.products = store
    result = await ProductImporter(
        store,
        None,
        policy.auditor,
        lambda: NOW,
        publish=policy.publish_product,
    ).import_batch([product])

    record = store.products[product.unique_product_id]
    assert result.publication == {expected: 1}
    assert record.category_id == "category-beauty"
    assert record.category_review_required is False
    assert record.status is (
        ProductStatus.PUBLISHED if expected == "published" else ProductStatus.DRAFT
    )


def test_voucher_approval_binds_uk_evidence() -> None:
    item = promotion(voucher={"code": None})
    assert voucher_approval_hash(item) != voucher_approval_hash(
        replace(item, explicit_uk=False)
    )
