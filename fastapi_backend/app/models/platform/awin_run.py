from datetime import datetime
from typing import Any, Literal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Index,
    Integer,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.base import Base
from app.models.platform.mixins import CreatedAtMixin, IdMixin

type AwinSource = Literal["offers", "products"]
type AwinSelection = Literal["offers", "products", "all"]
type AwinRunStatus = Literal["queued", "running", "partial", "succeeded", "failed"]
type AwinCursor = int | str | None


class AwinImportRun(IdMixin, CreatedAtMixin, Base):
    __tablename__ = "awin_import_runs"
    __table_args__ = (
        UniqueConstraint(
            "requested_by", "request_key", name="uq_awin_import_runs_request"
        ),
        CheckConstraint("source IN ('offers', 'products', 'all')", name="source_valid"),
        CheckConstraint(
            "status IN ('queued', 'running', 'partial', 'succeeded', 'failed')",
            name="status_valid",
        ),
        Index(
            "uq_awin_import_runs_running",
            "status",
            unique=True,
            postgresql_where=text("status = 'running'"),
        ),
        Index("ix_awin_import_runs_created_id", "created_at", "id"),
    )

    requested_by: Mapped[str] = mapped_column(Text)
    request_key: Mapped[str] = mapped_column(Text)
    source: Mapped[AwinSelection] = mapped_column(Text)
    dry_run: Mapped[bool] = mapped_column(Boolean)
    status: Mapped[AwinRunStatus] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    results: Mapped[dict[str, Any]] = mapped_column(JSONB)
    cursors: Mapped[dict[str, AwinCursor]] = mapped_column(JSONB)
