"""Stable content and review fingerprints for imported catalogue products."""

import hashlib
import json
from collections.abc import Mapping
from typing import Any

from app.repositories.products import ProductRecord

CONTENT_FIELDS = (
    "locale",
    "product_id",
    "title",
    "description",
    "brand",
    "gtin",
    "mpn",
    "price_minor",
    "currency",
    "availability",
    "condition",
    "source_url",
    "image_url",
    "google_product_category",
    "product_type",
    "age_group",
    "gender",
    "advertiser_ids",
    "tracking_url",
    "join_url",
)


def product_content_hash(values: Mapping[str, Any] | ProductRecord) -> str:
    content = {
        field: values[field] if isinstance(values, Mapping) else getattr(values, field)
        for field in CONTENT_FIELDS
    }
    encoded = json.dumps(
        content, sort_keys=True, separators=(",", ":"), ensure_ascii=True
    ).encode()
    return hashlib.sha256(encoded).hexdigest()


def product_review_token(product: ProductRecord) -> str:
    """Bind an admin transition to the source and exact product content reviewed."""
    snapshot = {
        "id": product.id,
        "status": product.status.value,
        "source_hash": product.source_hash,
        "applied_source_hash": product.applied_source_hash,
        "source_changed_at": (
            product.source_changed_at.isoformat()
            if product.source_changed_at is not None
            else None
        ),
        "category_id": product.category_id,
        "category_auto_assigned": product.category_auto_assigned,
        "category_review_required": product.category_review_required,
        "content_hash": product_content_hash(product),
    }
    encoded = json.dumps(
        snapshot, sort_keys=True, separators=(",", ":"), ensure_ascii=True
    ).encode()
    return hashlib.sha256(encoded).hexdigest()
