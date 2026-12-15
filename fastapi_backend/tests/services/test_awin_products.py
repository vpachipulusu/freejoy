"""Awin product-feed records are untrusted and must be safe before they reach the catalogue."""

from typing import Any

import pytest

from app.services.awin_products import (
    Product,
    ProductSkipReason,
    Rejected,
    parse_product,
)

ITEM: dict[str, Any] = {
    "uniqueProductId": "en_GB:gtin:036000291452",
    "product": {
        "id": "merchant-product-1",
        "title": "<b>Running shoe</b>",
        "description": "Lightweight <i>road</i> shoe",
        "brand": "Example",
        "gtin": "036000291452",
        "mpn": "RUN-41",
        "price": "14.99 GBP",
        "availability": "IN_STOCK",
        "condition": "NEW",
        "link": "https://shop.example/products/running-shoe",
        "imageLink": "https://images.example/shoe.jpg",
        "googleProductCategory": "Apparel & Accessories > Shoes",
        "productType": "Running > Road",
        "ageGroup": "ADULT",
        "gender": "UNISEX",
    },
    "advertiserIds": ["1001", "1002"],
    "locale": "en_GB",
    "trackingLink": "https://www.awin1.com/pclick.php?p=123&a=456&m=1001",
}


def test_product_parser_cleans_copy_and_maps_feed_fields() -> None:
    parsed = parse_product(ITEM, expected_locale="en_GB")

    assert isinstance(parsed, Product)
    assert parsed.unique_product_id == "en_GB:gtin:036000291452"
    assert parsed.product_id == "merchant-product-1"
    assert parsed.title == "Running shoe"
    assert parsed.description == "Lightweight road shoe"
    assert parsed.price_minor == 1499 and parsed.currency == "GBP"
    assert parsed.advertiser_ids == ("1001", "1002")
    assert parsed.tracking_url == ITEM["trackingLink"]


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({"uniqueProductId": ""}, ProductSkipReason.INVALID_ID),
        ({"uniqueProductId": "en_GB:gtin:\x00"}, ProductSkipReason.INVALID_ID),
        ({"uniqueProductId": "en_GB:gtin:\x85"}, ProductSkipReason.INVALID_ID),
        ({"locale": "fr_FR"}, ProductSkipReason.LOCALE_MISMATCH),
        (
            {"trackingLink": "https://awin1.com.evil.example/link"},
            ProductSkipReason.TRACKING_HOST_NOT_ALLOWED,
        ),
        (
            {
                "product": {
                    **ITEM["product"],
                    "price": "free",
                }
            },
            ProductSkipReason.INVALID_PRICE,
        ),
        (
            {
                "product": {
                    **ITEM["product"],
                    "price": "92233720368547758.08 GBP",
                }
            },
            ProductSkipReason.INVALID_PRICE,
        ),
    ],
)
def test_product_parser_rejects_malformed_or_unsafe_source_fields(
    changes: dict[str, Any], reason: ProductSkipReason
) -> None:
    item = {**ITEM, **changes}

    parsed = parse_product(item, expected_locale="en_GB")

    assert parsed == Rejected(reason)


def test_products_without_a_publisher_tracking_link_remain_unpublishable_drafts() -> (
    None
):
    item = {key: value for key, value in ITEM.items() if key != "trackingLink"}
    item["joinUrl"] = "https://ui.awin.com/awin/affiliate/45678/merchant-profile/1001"

    parsed = parse_product(item, expected_locale="en_GB")

    assert isinstance(parsed, Product)
    assert parsed.tracking_url is None
    assert parsed.join_url == item["joinUrl"]
