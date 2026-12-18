import enum
from datetime import date, datetime
from typing import Any

from sqlalchemy import BigInteger, CheckConstraint, Date, ForeignKey, Index, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.base import Base
from app.models.platform.enums import enum_check, enum_column
from app.models.platform.mixins import IdMixin, TimestampMixin
from app.models.platform.offer import CommercialBasis


class LaunchStage(enum.StrEnum):
    COMING_SOON = "COMING_SOON"
    JUST_LAUNCHED = "JUST_LAUNCHED"
    AVAILABLE = "AVAILABLE"


class LaunchStatus(enum.StrEnum):
    DRAFT = "DRAFT"
    PUBLISHED = "PUBLISHED"
    ARCHIVED = "ARCHIVED"


class ProductLaunch(IdMixin, TimestampMixin, Base):
    """A merchant product launch promoted on the dedicated /launches storefront."""

    __tablename__ = "product_launches"
    __table_args__ = (
        Index("ix_product_launches_status_published_at", "status", "published_at"),
        Index("ix_product_launches_status_featured", "status", "featured"),
        Index(
            "ix_product_launches_status_promote_in_banner",
            "status",
            "promote_in_banner",
        ),
        Index("ix_product_launches_category_id_status", "category_id", "status"),
        CheckConstraint(
            "price_minor IS NULL OR price_minor >= 0",
            name="price_nonnegative",
        ),
        CheckConstraint(
            "currency IS NULL OR (char_length(currency) = 3 AND currency = upper(currency))",
            name="currency_valid",
        ),
        CheckConstraint(
            "(price_minor IS NULL) = (currency IS NULL)",
            name="price_currency_complete",
        ),
        CheckConstraint(
            "jsonb_typeof(description) = 'array'",
            name="description_array",
        ),
        CheckConstraint(
            "jsonb_typeof(key_features) = 'array'",
            name="key_features_array",
        ),
        CheckConstraint(
            "jsonb_typeof(specs) = 'array'",
            name="specs_array",
        ),
        CheckConstraint(
            "jsonb_typeof(gallery_images) = 'array'",
            name="gallery_images_array",
        ),
        enum_check("launch_stage", LaunchStage),
        enum_check("commercial_basis", CommercialBasis),
        enum_check("status", LaunchStatus),
    )

    title: Mapped[str]
    slug: Mapped[str] = mapped_column(unique=True)
    tagline: Mapped[str]
    description: Mapped[list[Any]] = mapped_column(
        JSONB, server_default=text("'[]'::jsonb")
    )

    merchant_id: Mapped[str] = mapped_column(
        ForeignKey("merchants.id", ondelete="RESTRICT"), index=True
    )
    category_id: Mapped[str | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), index=True
    )

    launch_stage: Mapped[LaunchStage] = mapped_column(
        enum_column(LaunchStage), server_default=LaunchStage.JUST_LAUNCHED.value
    )
    launch_date: Mapped[date | None] = mapped_column(Date)

    key_features: Mapped[list[Any]] = mapped_column(
        JSONB, server_default=text("'[]'::jsonb")
    )
    specs: Mapped[list[Any]] = mapped_column(JSONB, server_default=text("'[]'::jsonb"))

    price_minor: Mapped[int | None] = mapped_column(BigInteger)
    currency: Mapped[str | None]

    hero_image_url: Mapped[str | None]
    hero_image_alt: Mapped[str | None]
    gallery_images: Mapped[list[Any]] = mapped_column(
        JSONB, server_default=text("'[]'::jsonb")
    )

    cta_url: Mapped[str]
    cta_label: Mapped[str] = mapped_column(server_default="Learn more")

    commercial_basis: Mapped[CommercialBasis] = mapped_column(
        enum_column(CommercialBasis)
    )
    status: Mapped[LaunchStatus] = mapped_column(
        enum_column(LaunchStatus), server_default=LaunchStatus.DRAFT.value
    )
    featured: Mapped[bool] = mapped_column(server_default=text("false"))
    promote_in_banner: Mapped[bool] = mapped_column(server_default=text("false"))
    published_at: Mapped[datetime | None]
