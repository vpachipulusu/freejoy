import enum
from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    ForeignKey,
    Index,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.base import Base
from app.models.platform.enums import enum_column
from app.models.platform.mixins import IdMixin, TimestampMixin

PRODUCT_HASH_PATTERN = "^[0-9a-f]{64}$"
PRODUCT_ID_LENGTH = "char_length(external_id) BETWEEN 1 AND 200"
_AVAILABILITY = "'IN_STOCK', 'OUT_OF_STOCK', 'PREORDER', 'BACKORDER'"


class ProductStatus(enum.StrEnum):
    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    ARCHIVED = "ARCHIVED"


class CatalogueProduct(IdMixin, TimestampMixin, Base):
    """A publisher-visible Awin feed item, held as a draft until an editor approves it."""

    __tablename__ = "catalogue_products"
    __table_args__ = (
        UniqueConstraint(
            "provider", "external_id", name="uq_catalogue_products_provider_external_id"
        ),
        CheckConstraint("provider ~ '^[a-z][a-z0-9_]{0,39}$'", name="provider_valid"),
        CheckConstraint(PRODUCT_ID_LENGTH, name="external_id_valid"),
        CheckConstraint("locale ~ '^[a-z]{2}_[A-Z]{2}$'", name="locale_valid"),
        CheckConstraint(
            "char_length(product_id) BETWEEN 1 AND 200"
            " AND char_length(title) BETWEEN 1 AND 150",
            name="required_text_valid",
        ),
        CheckConstraint(
            "description IS NULL OR char_length(description) <= 5000",
            name="description_length_valid",
        ),
        CheckConstraint(
            "(tracking_url IS NULL OR char_length(tracking_url) BETWEEN 1 AND 2048)"
            " AND (join_url IS NULL OR char_length(join_url) BETWEEN 1 AND 2048)"
            " AND (source_url IS NULL OR char_length(source_url) BETWEEN 1 AND 2048)"
            " AND (image_url IS NULL OR char_length(image_url) BETWEEN 1 AND 2048)",
            name="urls_length_valid",
        ),
        CheckConstraint(
            f"status IN ({', '.join(repr(status.value) for status in ProductStatus)})",
            name="status_valid",
        ),
        CheckConstraint(
            f"availability IS NULL OR availability IN ({_AVAILABILITY})",
            name="availability_valid",
        ),
        CheckConstraint(
            "(tracking_url IS NULL) <> (join_url IS NULL)", name="awin_link_complete"
        ),
        CheckConstraint(
            "price_minor IS NULL OR price_minor >= 0", name="price_nonnegative"
        ),
        CheckConstraint(
            "currency IS NULL OR currency ~ '^[A-Z]{3}$'", name="currency_valid"
        ),
        CheckConstraint(
            "(price_minor IS NULL) = (currency IS NULL)", name="price_currency_complete"
        ),
        CheckConstraint(
            f"source_hash ~ '{PRODUCT_HASH_PATTERN}'"
            f" AND applied_source_hash ~ '{PRODUCT_HASH_PATTERN}'"
            f" AND applied_content_hash ~ '{PRODUCT_HASH_PATTERN}'",
            name="hashes_valid",
        ),
        CheckConstraint(
            "jsonb_typeof(advertiser_ids) = 'array'", name="advertisers_array"
        ),
        Index("ix_catalogue_products_status_locale", "status", "locale"),
        Index("ix_catalogue_products_locale_title", "locale", "title"),
        Index("ix_catalogue_products_category_id", "category_id"),
    )

    provider: Mapped[str]
    # Awin's stable uniqueProductId, including the locale.
    external_id: Mapped[str]
    category_id: Mapped[str] = mapped_column(
        ForeignKey("categories.id", ondelete="RESTRICT")
    )
    category_auto_assigned: Mapped[bool] = mapped_column(server_default=text("false"))
    category_review_required: Mapped[bool] = mapped_column(server_default=text("false"))
    locale: Mapped[str]
    product_id: Mapped[str]
    title: Mapped[str]
    description: Mapped[str | None]
    brand: Mapped[str | None]
    gtin: Mapped[str | None]
    mpn: Mapped[str | None]
    price_minor: Mapped[int | None] = mapped_column(BigInteger)
    currency: Mapped[str | None]
    availability: Mapped[str | None]
    condition: Mapped[str | None]
    source_url: Mapped[str | None]
    image_url: Mapped[str | None]
    google_product_category: Mapped[str | None]
    product_type: Mapped[str | None]
    age_group: Mapped[str | None]
    gender: Mapped[str | None]
    advertiser_ids: Mapped[list[str]] = mapped_column(JSONB)
    tracking_url: Mapped[str | None]
    join_url: Mapped[str | None]
    status: Mapped[ProductStatus] = mapped_column(
        enum_column(ProductStatus), server_default=ProductStatus.DRAFT.value
    )
    source_hash: Mapped[str]
    applied_source_hash: Mapped[str]
    applied_content_hash: Mapped[str]
    source_changed_at: Mapped[datetime | None]
