"""Validate and normalise one record from Awin's publisher-products API."""

import enum
import hashlib
import json
import re
from dataclasses import asdict, dataclass, field
from decimal import Decimal, InvalidOperation
from unicodedata import category
from urllib.parse import urlsplit

from app.core.affiliate_hosts import host_matches
from app.core.catalogue_urls import InvalidUrl, validate_https_url
from app.core.plain_text import TextTooLong, plain_line

PROVIDER = "awin"
PRODUCT_HASH_VERSION = 1
MAX_PRODUCT_ID_LENGTH = 200
MAX_TITLE_LENGTH = 150
MAX_DESCRIPTION_LENGTH = 5000
MAX_TEXT_LENGTH = 500
MAX_ADVERTISER_IDS = 50
MAX_PRICE_MINOR = 2**63 - 1
_LOCALE = re.compile(r"[a-z]{2}_[A-Z]{2}", re.ASCII)
_PRICE = re.compile(r"([0-9]+)\.([0-9]{2}) ([A-Z]{3})", re.ASCII)
_AVAILABILITY = frozenset({"IN_STOCK", "OUT_OF_STOCK", "PREORDER", "BACKORDER"})
_AWIN_APP_HOSTS = frozenset({"awin.com"})


class ProductSkipReason(enum.StrEnum):
    INVALID_ITEM = "invalid_item"
    INVALID_ID = "invalid_id"
    LOCALE_MISMATCH = "locale_mismatch"
    INVALID_ADVERTISERS = "invalid_advertisers"
    INVALID_TITLE = "invalid_title"
    INVALID_TEXT = "invalid_text"
    FIELD_TOO_LONG = "field_too_long"
    INVALID_PRICE = "invalid_price"
    INVALID_AVAILABILITY = "invalid_availability"
    INVALID_URL = "invalid_url"
    TRACKING_HOST_NOT_ALLOWED = "tracking_host_not_allowed"
    INVALID_AWIN_LINKS = "invalid_awin_links"
    DUPLICATE_IN_FEED = "duplicate_in_feed"


@dataclass(frozen=True)
class Rejected:
    reason: ProductSkipReason


@dataclass(frozen=True)
class Product:
    unique_product_id: str
    locale: str
    product_id: str
    title: str
    description: str | None
    brand: str | None
    gtin: str | None
    mpn: str | None
    price_minor: int | None
    currency: str | None
    availability: str | None
    condition: str | None
    source_url: str | None
    image_url: str | None
    google_product_category: str | None
    product_type: str | None
    age_group: str | None
    gender: str | None
    advertiser_ids: tuple[str, ...]
    tracking_url: str | None = field(repr=False)
    join_url: str | None = field(repr=False)


class _Reject(Exception):
    def __init__(self, reason: ProductSkipReason) -> None:
        super().__init__(reason.value)
        self.reason = reason


def _text(
    value: object,
    max_length: int,
    reason: ProductSkipReason = ProductSkipReason.INVALID_TEXT,
) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise _Reject(reason)
    try:
        cleaned = plain_line(value, max_length)
    except TextTooLong:
        raise _Reject(ProductSkipReason.FIELD_TOO_LONG) from None
    return cleaned or None


def _required_text(value: object, max_length: int, reason: ProductSkipReason) -> str:
    cleaned = _text(value, max_length, reason)
    if not cleaned:
        raise _Reject(reason)
    return cleaned


def _product_price(value: object) -> tuple[int | None, str | None]:
    if value is None:
        return None, None
    if not isinstance(value, str):
        raise _Reject(ProductSkipReason.INVALID_PRICE)
    match = _PRICE.fullmatch(value)
    if match is None:
        raise _Reject(ProductSkipReason.INVALID_PRICE)
    try:
        amount = Decimal(f"{match[1]}.{match[2]}")
        minor_amount = amount * 100
        if minor_amount > MAX_PRICE_MINOR:
            raise _Reject(ProductSkipReason.INVALID_PRICE)
        minor = int(minor_amount)
    except (InvalidOperation, ValueError):
        raise _Reject(ProductSkipReason.INVALID_PRICE) from None
    return minor, match[3]


def _url(value: object, *, required: bool = False) -> str | None:
    if value is None and not required:
        return None
    try:
        return validate_https_url(value)
    except InvalidUrl:
        raise _Reject(ProductSkipReason.INVALID_URL) from None


def _awin_link(value: object, *, tracking: bool) -> str | None:
    if value is None:
        return None
    cleaned = _url(value, required=True)
    assert cleaned is not None
    host = urlsplit(cleaned).hostname or ""
    allowed = host_matches(
        host, frozenset({"awin1.com"} if tracking else _AWIN_APP_HOSTS)
    )
    if not allowed:
        raise _Reject(ProductSkipReason.TRACKING_HOST_NOT_ALLOWED)
    return cleaned


def _advertiser_ids(value: object) -> tuple[str, ...]:
    if (
        not isinstance(value, list)
        or not value
        or len(value) > MAX_ADVERTISER_IDS
        or any(
            not isinstance(item, str)
            or not item.isascii()
            or not item.isdigit()
            or len(item) > 20
            for item in value
        )
        or len(set(value)) != len(value)
    ):
        raise _Reject(ProductSkipReason.INVALID_ADVERTISERS)
    return tuple(value)


def parse_product(item: object, *, expected_locale: str) -> Product | Rejected:
    """Validate one documented publisher-products result; a rejection contains only a reason code."""
    try:
        if not isinstance(item, dict):
            raise _Reject(ProductSkipReason.INVALID_ITEM)
        unique_id = item.get("uniqueProductId")
        locale = item.get("locale")
        raw_product = item.get("product")
        if (
            not isinstance(unique_id, str)
            or not unique_id
            or len(unique_id) > MAX_PRODUCT_ID_LENGTH
            or any(category(char) == "Cc" for char in unique_id)
            or not isinstance(locale, str)
            or _LOCALE.fullmatch(locale) is None
        ):
            raise _Reject(ProductSkipReason.INVALID_ID)
        if locale != expected_locale:
            raise _Reject(ProductSkipReason.LOCALE_MISMATCH)
        if not isinstance(raw_product, dict):
            raise _Reject(ProductSkipReason.INVALID_ITEM)

        product_id = _required_text(
            raw_product.get("id"), MAX_PRODUCT_ID_LENGTH, ProductSkipReason.INVALID_ID
        )
        title = _required_text(
            raw_product.get("title"), MAX_TITLE_LENGTH, ProductSkipReason.INVALID_TITLE
        )
        availability = _text(
            raw_product.get("availability"),
            MAX_TEXT_LENGTH,
            ProductSkipReason.INVALID_AVAILABILITY,
        )
        if availability is not None and availability not in _AVAILABILITY:
            raise _Reject(ProductSkipReason.INVALID_AVAILABILITY)
        price_minor, currency = _product_price(raw_product.get("price"))

        tracking_url = _awin_link(item.get("trackingLink"), tracking=True)
        join_url = _awin_link(item.get("joinUrl"), tracking=False)
        if (tracking_url is None) == (join_url is None):
            raise _Reject(ProductSkipReason.INVALID_AWIN_LINKS)

        return Product(
            unique_product_id=unique_id,
            locale=locale,
            product_id=product_id,
            title=title,
            description=_text(raw_product.get("description"), MAX_DESCRIPTION_LENGTH),
            brand=_text(raw_product.get("brand"), MAX_TEXT_LENGTH),
            gtin=_text(raw_product.get("gtin"), MAX_TEXT_LENGTH),
            mpn=_text(raw_product.get("mpn"), MAX_TEXT_LENGTH),
            price_minor=price_minor,
            currency=currency,
            availability=availability,
            condition=_text(raw_product.get("condition"), MAX_TEXT_LENGTH),
            source_url=_url(raw_product.get("link")),
            image_url=_url(raw_product.get("imageLink")),
            google_product_category=_text(
                raw_product.get("googleProductCategory"), MAX_TEXT_LENGTH
            ),
            product_type=_text(raw_product.get("productType"), MAX_TEXT_LENGTH),
            age_group=_text(raw_product.get("ageGroup"), MAX_TEXT_LENGTH),
            gender=_text(raw_product.get("gender"), MAX_TEXT_LENGTH),
            advertiser_ids=_advertiser_ids(item.get("advertiserIds")),
            tracking_url=tracking_url,
            join_url=join_url,
        )
    except _Reject as rejected:
        return Rejected(rejected.reason)


def source_hash(product: Product) -> str:
    """A stable fingerprint of fields used by the importer, not unused response metadata."""
    content = json.dumps(
        {"version": PRODUCT_HASH_VERSION, **asdict(product)},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode()
    return hashlib.sha256(content).hexdigest()
