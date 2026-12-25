"""Persist bounded, admin-reviewed retailer search candidates.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "retailer_discovery_candidates",
        sa.Column("id", sa.String(), nullable=False),
        sa.Column("domain", sa.String(length=253), nullable=False),
        sa.Column("source_url", sa.String(length=2048), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("snippet", sa.Text(), nullable=True),
        sa.Column("query", sa.String(length=200), nullable=False),
        sa.Column("status", sa.Text(), server_default="pending", nullable=False),
        sa.Column(
            "first_seen_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "last_seen_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("reviewed_by", sa.String(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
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
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'skipped')",
            name=op.f("ck_retailer_discovery_candidates_status_valid"),
        ),
        sa.CheckConstraint(
            "char_length(domain) <= 253",
            name=op.f("ck_retailer_discovery_candidates_domain_length"),
        ),
        sa.CheckConstraint(
            "char_length(source_url) <= 2048",
            name=op.f("ck_retailer_discovery_candidates_source_url_length"),
        ),
        sa.CheckConstraint(
            "char_length(title) <= 200",
            name=op.f("ck_retailer_discovery_candidates_title_length"),
        ),
        sa.CheckConstraint(
            "snippet IS NULL OR char_length(snippet) <= 400",
            name=op.f("ck_retailer_discovery_candidates_snippet_length"),
        ),
        sa.CheckConstraint(
            "char_length(query) <= 200",
            name=op.f("ck_retailer_discovery_candidates_query_length"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_retailer_discovery_candidates")),
        sa.UniqueConstraint(
            "domain", name=op.f("uq_retailer_discovery_candidates_domain")
        ),
    )
    op.create_index(
        op.f("ix_retailer_discovery_candidates_status_seen"),
        "retailer_discovery_candidates",
        ["status", "last_seen_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_retailer_discovery_candidates_status_seen"),
        table_name="retailer_discovery_candidates",
    )
    op.drop_table("retailer_discovery_candidates")
