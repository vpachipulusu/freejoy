"""Durable Awin sync queue and run history."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "awin_import_runs",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("requested_by", sa.Text(), nullable=False),
        sa.Column("request_key", sa.Text(), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("dry_run", sa.Boolean(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True)),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("results", postgresql.JSONB(), nullable=False),
        sa.Column("cursors", postgresql.JSONB(), nullable=False),
        sa.UniqueConstraint(
            "requested_by", "request_key", name="uq_awin_import_runs_request"
        ),
        sa.CheckConstraint(
            "source IN ('offers', 'products', 'all')",
            name=op.f("ck_awin_import_runs_source_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'partial', 'succeeded', 'failed')",
            name=op.f("ck_awin_import_runs_status_valid"),
        ),
    )
    op.create_index(
        "ix_awin_import_runs_created_id", "awin_import_runs", ["created_at", "id"]
    )
    op.create_index(
        "uq_awin_import_runs_running",
        "awin_import_runs",
        ["status"],
        unique=True,
        postgresql_where=sa.text("status = 'running'"),
    )


def downgrade() -> None:
    op.drop_table("awin_import_runs")
