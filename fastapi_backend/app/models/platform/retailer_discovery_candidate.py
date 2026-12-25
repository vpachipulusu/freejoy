from datetime import datetime
from typing import Literal

from sqlalchemy import CheckConstraint, Index, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.base import Base
from app.models.platform.mixins import IdMixin, TimestampMixin

type RetailerDiscoveryStatus = Literal["pending", "approved", "skipped"]


class RetailerDiscoveryCandidate(IdMixin, TimestampMixin, Base):
    __tablename__ = "retailer_discovery_candidates"
    __table_args__ = (
        UniqueConstraint("domain", name="uq_retailer_discovery_candidates_domain"),
        CheckConstraint(
            "status IN ('pending', 'approved', 'skipped')", name="status_valid"
        ),
        CheckConstraint("char_length(domain) <= 253", name="domain_length"),
        CheckConstraint("char_length(source_url) <= 2048", name="source_url_length"),
        CheckConstraint("char_length(title) <= 200", name="title_length"),
        CheckConstraint(
            "snippet IS NULL OR char_length(snippet) <= 400", name="snippet_length"
        ),
        CheckConstraint("char_length(query) <= 200", name="query_length"),
        Index("ix_retailer_discovery_candidates_status_seen", "status", "last_seen_at"),
    )

    domain: Mapped[str] = mapped_column(String(253))
    source_url: Mapped[str] = mapped_column(String(2048))
    title: Mapped[str] = mapped_column(String(200))
    snippet: Mapped[str | None] = mapped_column(Text)
    query: Mapped[str] = mapped_column(String(200))
    status: Mapped[RetailerDiscoveryStatus] = mapped_column(
        Text, server_default="pending"
    )
    first_seen_at: Mapped[datetime] = mapped_column(server_default=func.now())
    last_seen_at: Mapped[datetime] = mapped_column(server_default=func.now())
    reviewed_by: Mapped[str | None]
    reviewed_at: Mapped[datetime | None]
