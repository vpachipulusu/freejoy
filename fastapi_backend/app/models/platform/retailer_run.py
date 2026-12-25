from datetime import datetime
from typing import Any, Literal

from sqlalchemy import CheckConstraint, Index, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.base import Base
from app.models.platform.mixins import CreatedAtMixin, IdMixin

type RetailerMode = Literal["discover", "validate_published"]
type RetailerRunStatus = Literal["queued", "running", "succeeded", "partial", "failed"]


class RetailerImportSetting(IdMixin, Base):
    __tablename__ = "retailer_import_settings"

    retailer_id: Mapped[str] = mapped_column(unique=True)
    enabled: Mapped[bool]
    page_ids: Mapped[list[str]] = mapped_column(JSONB)
    version: Mapped[int]
    validation_cursor: Mapped[str | None]
    validation_next_page: Mapped[str | None]


class RetailerImportRun(IdMixin, CreatedAtMixin, Base):
    __tablename__ = "retailer_import_runs"
    __table_args__ = (
        UniqueConstraint(
            "requested_by", "request_key", name="uq_retailer_import_runs_request"
        ),
        CheckConstraint(
            "mode IN ('discover', 'validate_published')", name="mode_valid"
        ),
        CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'partial', 'failed')",
            name="status_valid",
        ),
        Index("ix_retailer_import_runs_created_id", "created_at", "id"),
        Index(
            "uq_retailer_import_runs_running",
            "status",
            unique=True,
            postgresql_where=text("status = 'running'"),
        ),
    )

    requested_by: Mapped[str]
    request_key: Mapped[str]
    mode: Mapped[RetailerMode] = mapped_column(Text)
    dry_run: Mapped[bool]
    retailer_ids: Mapped[list[str]] = mapped_column(JSONB)
    requested_ids: Mapped[list[str] | None] = mapped_column(JSONB)
    status: Mapped[RetailerRunStatus] = mapped_column(Text)
    attempts: Mapped[int]
    lease_until: Mapped[datetime | None]
    started_at: Mapped[datetime | None]
    finished_at: Mapped[datetime | None]
    results: Mapped[dict[str, Any]] = mapped_column(JSONB)
    reason: Mapped[str | None]
