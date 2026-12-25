from datetime import datetime
from typing import Literal

from sqlalchemy import CheckConstraint, ForeignKey, Index, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.base import Base
from app.models.platform.mixins import IdMixin, TimestampMixin

type ValidationStatus = Literal[
    "active", "changed", "ended", "inconclusive", "ambiguous"
]


class RetailerProvenance(IdMixin, TimestampMixin, Base):
    __tablename__ = "retailer_provenance"
    __table_args__ = (
        UniqueConstraint(
            "retailer_id",
            "adapter_key",
            "source_key",
            name="uq_retailer_provenance_source",
        ),
        CheckConstraint("offer_id IS NULL OR launch_id IS NULL", name="single_target"),
        CheckConstraint(
            "NOT managed OR offer_id IS NOT NULL OR launch_id IS NOT NULL",
            name="managed_target",
        ),
        CheckConstraint(
            "validation_status IN ('active', 'changed', 'ended', 'inconclusive', 'ambiguous')",
            name="validation_status_valid",
        ),
        CheckConstraint("inconclusive_count >= 0", name="inconclusive_nonnegative"),
        Index("ix_retailer_provenance_retailer_id_id", "retailer_id", "id"),
    )

    retailer_id: Mapped[str] = mapped_column(
        ForeignKey("retailer_import_settings.id", ondelete="RESTRICT")
    )
    merchant_id: Mapped[str] = mapped_column(
        ForeignKey("merchants.id", ondelete="RESTRICT")
    )
    adapter_key: Mapped[str]
    source_key: Mapped[str]
    source_url: Mapped[str]
    offer_id: Mapped[str | None] = mapped_column(
        ForeignKey("offers.id", ondelete="CASCADE"), index=True
    )
    launch_id: Mapped[str | None] = mapped_column(
        ForeignKey("product_launches.id", ondelete="CASCADE"), index=True
    )
    managed: Mapped[bool]
    evidence_hash: Mapped[str]
    offer_terms_hash: Mapped[str | None]
    validation_status: Mapped[ValidationStatus] = mapped_column(
        type_=Base.type_annotation_map[str]
    )
    inconclusive_count: Mapped[int]
    needs_review: Mapped[bool]
    contradictory: Mapped[bool]
    last_seen_at: Mapped[datetime]
    last_checked_at: Mapped[datetime | None]
