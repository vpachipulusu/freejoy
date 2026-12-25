"""Durable retailer import queue, settings and source provenance."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "retailer_import_settings",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column("retailer_id", sa.Text(), nullable=False, unique=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("page_ids", JSONB(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("validation_cursor", sa.Text()),
        sa.Column("validation_next_page", sa.Text()),
    )
    op.create_table(
        "retailer_import_runs",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("requested_by", sa.Text(), nullable=False),
        sa.Column("request_key", sa.Text(), nullable=False),
        sa.Column("mode", sa.Text(), nullable=False),
        sa.Column("dry_run", sa.Boolean(), nullable=False),
        sa.Column("retailer_ids", JSONB(), nullable=False),
        sa.Column("requested_ids", JSONB()),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("lease_until", sa.DateTime(timezone=True)),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("results", JSONB(), nullable=False),
        sa.Column("reason", sa.Text()),
        sa.UniqueConstraint(
            "requested_by", "request_key", name="uq_retailer_import_runs_request"
        ),
        sa.CheckConstraint(
            "mode IN ('discover', 'validate_published')",
            name=op.f("ck_retailer_import_runs_mode_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'partial', 'failed')",
            name=op.f("ck_retailer_import_runs_status_valid"),
        ),
    )
    op.create_index(
        "ix_retailer_import_runs_created_id",
        "retailer_import_runs",
        ["created_at", "id"],
    )
    op.create_index(
        "uq_retailer_import_runs_running",
        "retailer_import_runs",
        ["status"],
        unique=True,
        postgresql_where=sa.text("status = 'running'"),
    )
    op.create_table(
        "retailer_provenance",
        sa.Column("id", sa.Text(), primary_key=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "retailer_id",
            sa.Text(),
            sa.ForeignKey("retailer_import_settings.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "merchant_id",
            sa.Text(),
            sa.ForeignKey("merchants.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("adapter_key", sa.Text(), nullable=False),
        sa.Column("source_key", sa.Text(), nullable=False),
        sa.Column("source_url", sa.Text(), nullable=False),
        sa.Column(
            "offer_id", sa.Text(), sa.ForeignKey("offers.id", ondelete="CASCADE")
        ),
        sa.Column(
            "launch_id",
            sa.Text(),
            sa.ForeignKey("product_launches.id", ondelete="CASCADE"),
        ),
        sa.Column("managed", sa.Boolean(), nullable=False),
        sa.Column("evidence_hash", sa.Text(), nullable=False),
        sa.Column("offer_terms_hash", sa.Text()),
        sa.Column("validation_status", sa.Text(), nullable=False),
        sa.Column("inconclusive_count", sa.Integer(), nullable=False),
        sa.Column("needs_review", sa.Boolean(), nullable=False),
        sa.Column("contradictory", sa.Boolean(), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_checked_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint(
            "retailer_id",
            "adapter_key",
            "source_key",
            name="uq_retailer_provenance_source",
        ),
        sa.CheckConstraint(
            "offer_id IS NULL OR launch_id IS NULL",
            name=op.f("ck_retailer_provenance_single_target"),
        ),
        sa.CheckConstraint(
            "NOT managed OR offer_id IS NOT NULL OR launch_id IS NOT NULL",
            name=op.f("ck_retailer_provenance_managed_target"),
        ),
        sa.CheckConstraint(
            "validation_status IN ('active', 'changed', 'ended', 'inconclusive', 'ambiguous')",
            name=op.f("ck_retailer_provenance_validation_status_valid"),
        ),
        sa.CheckConstraint(
            "inconclusive_count >= 0",
            name=op.f("ck_retailer_provenance_inconclusive_nonnegative"),
        ),
    )
    for columns in (["retailer_id", "id"], ["offer_id"], ["launch_id"]):
        op.create_index(
            "ix_retailer_provenance_" + "_".join(columns),
            "retailer_provenance",
            columns,
        )


def downgrade() -> None:
    op.drop_table("retailer_provenance")
    op.drop_table("retailer_import_runs")
    op.drop_table("retailer_import_settings")
