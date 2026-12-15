"""Awin publisher product-feed catalogue.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "catalogue_products",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("provider", sa.Text(), nullable=False),
        sa.Column("external_id", sa.Text(), nullable=False),
        sa.Column("locale", sa.Text(), nullable=False),
        sa.Column("product_id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("brand", sa.Text(), nullable=True),
        sa.Column("gtin", sa.Text(), nullable=True),
        sa.Column("mpn", sa.Text(), nullable=True),
        sa.Column("price_minor", sa.BigInteger(), nullable=True),
        sa.Column("currency", sa.Text(), nullable=True),
        sa.Column("availability", sa.Text(), nullable=True),
        sa.Column("condition", sa.Text(), nullable=True),
        sa.Column("source_url", sa.Text(), nullable=True),
        sa.Column("image_url", sa.Text(), nullable=True),
        sa.Column("google_product_category", sa.Text(), nullable=True),
        sa.Column("product_type", sa.Text(), nullable=True),
        sa.Column("age_group", sa.Text(), nullable=True),
        sa.Column("gender", sa.Text(), nullable=True),
        sa.Column(
            "advertiser_ids",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
        ),
        sa.Column("tracking_url", sa.Text(), nullable=True),
        sa.Column("join_url", sa.Text(), nullable=True),
        sa.Column(
            "status",
            sa.String(length=16),
            server_default="DRAFT",
            nullable=False,
        ),
        sa.Column("source_hash", sa.Text(), nullable=False),
        sa.Column("applied_source_hash", sa.Text(), nullable=False),
        sa.Column("applied_content_hash", sa.Text(), nullable=False),
        sa.Column("source_changed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "provider ~ '^[a-z][a-z0-9_]{0,39}$'",
            name=op.f("ck_catalogue_products_provider_valid"),
        ),
        sa.CheckConstraint(
            "char_length(external_id) BETWEEN 1 AND 200",
            name=op.f("ck_catalogue_products_external_id_valid"),
        ),
        sa.CheckConstraint(
            "locale ~ '^[a-z]{2}_[A-Z]{2}$'",
            name=op.f("ck_catalogue_products_locale_valid"),
        ),
        sa.CheckConstraint(
            "char_length(product_id) BETWEEN 1 AND 200"
            " AND char_length(title) BETWEEN 1 AND 150",
            name=op.f("ck_catalogue_products_required_text_valid"),
        ),
        sa.CheckConstraint(
            "description IS NULL OR char_length(description) <= 5000",
            name=op.f("ck_catalogue_products_description_length_valid"),
        ),
        sa.CheckConstraint(
            "(tracking_url IS NULL OR char_length(tracking_url) BETWEEN 1 AND 2048)"
            " AND (join_url IS NULL OR char_length(join_url) BETWEEN 1 AND 2048)"
            " AND (source_url IS NULL OR char_length(source_url) BETWEEN 1 AND 2048)"
            " AND (image_url IS NULL OR char_length(image_url) BETWEEN 1 AND 2048)",
            name=op.f("ck_catalogue_products_urls_length_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')",
            name=op.f("ck_catalogue_products_status_valid"),
        ),
        sa.CheckConstraint(
            "availability IS NULL OR availability IN "
            "('IN_STOCK', 'OUT_OF_STOCK', 'PREORDER', 'BACKORDER')",
            name=op.f("ck_catalogue_products_availability_valid"),
        ),
        sa.CheckConstraint(
            "(tracking_url IS NULL) <> (join_url IS NULL)",
            name=op.f("ck_catalogue_products_awin_link_complete"),
        ),
        sa.CheckConstraint(
            "price_minor IS NULL OR price_minor >= 0",
            name=op.f("ck_catalogue_products_price_nonnegative"),
        ),
        sa.CheckConstraint(
            "currency IS NULL OR currency ~ '^[A-Z]{3}$'",
            name=op.f("ck_catalogue_products_currency_valid"),
        ),
        sa.CheckConstraint(
            "(price_minor IS NULL) = (currency IS NULL)",
            name=op.f("ck_catalogue_products_price_currency_complete"),
        ),
        sa.CheckConstraint(
            "source_hash ~ '^[0-9a-f]{64}$'"
            " AND applied_source_hash ~ '^[0-9a-f]{64}$'"
            " AND applied_content_hash ~ '^[0-9a-f]{64}$'",
            name=op.f("ck_catalogue_products_hashes_valid"),
        ),
        sa.CheckConstraint(
            "jsonb_typeof(advertiser_ids) = 'array'",
            name=op.f("ck_catalogue_products_advertisers_array"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_catalogue_products")),
        sa.UniqueConstraint(
            "provider", "external_id", name="uq_catalogue_products_provider_external_id"
        ),
    )
    op.create_index(
        "ix_catalogue_products_status_locale",
        "catalogue_products",
        ["status", "locale"],
    )
    op.create_index(
        "ix_catalogue_products_locale_title",
        "catalogue_products",
        ["locale", "title"],
    )


def downgrade() -> None:
    op.drop_index("ix_catalogue_products_locale_title", table_name="catalogue_products")
    op.drop_index(
        "ix_catalogue_products_status_locale", table_name="catalogue_products"
    )
    op.drop_table("catalogue_products")
