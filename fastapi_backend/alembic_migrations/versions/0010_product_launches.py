"""Merchant product launches table.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "product_launches",
        sa.Column("id", sa.Text(), nullable=False),
        sa.Column("title", sa.Text(), nullable=False),
        sa.Column("slug", sa.Text(), nullable=False),
        sa.Column("tagline", sa.Text(), nullable=False),
        sa.Column(
            "description",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("merchant_id", sa.Text(), nullable=False),
        sa.Column("category_id", sa.Text(), nullable=True),
        sa.Column(
            "launch_stage",
            sa.String(length=16),
            server_default="JUST_LAUNCHED",
            nullable=False,
        ),
        sa.Column("launch_date", sa.Date(), nullable=True),
        sa.Column(
            "key_features",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "specs",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("price_minor", sa.BigInteger(), nullable=True),
        sa.Column("currency", sa.Text(), nullable=True),
        sa.Column("hero_image_url", sa.Text(), nullable=True),
        sa.Column("hero_image_alt", sa.Text(), nullable=True),
        sa.Column(
            "gallery_images",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("cta_url", sa.Text(), nullable=False),
        sa.Column(
            "cta_label",
            sa.Text(),
            server_default="Learn more",
            nullable=False,
        ),
        sa.Column("commercial_basis", sa.String(length=16), nullable=False),
        sa.Column(
            "status",
            sa.String(length=16),
            server_default="DRAFT",
            nullable=False,
        ),
        sa.Column(
            "featured",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "promote_in_banner",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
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
            "price_minor IS NULL OR price_minor >= 0",
            name=op.f("ck_product_launches_price_nonnegative"),
        ),
        sa.CheckConstraint(
            "currency IS NULL OR (char_length(currency) = 3 AND currency = upper(currency))",
            name=op.f("ck_product_launches_currency_valid"),
        ),
        sa.CheckConstraint(
            "(price_minor IS NULL) = (currency IS NULL)",
            name=op.f("ck_product_launches_price_currency_complete"),
        ),
        sa.CheckConstraint(
            "jsonb_typeof(description) = 'array'",
            name=op.f("ck_product_launches_description_array"),
        ),
        sa.CheckConstraint(
            "jsonb_typeof(key_features) = 'array'",
            name=op.f("ck_product_launches_key_features_array"),
        ),
        sa.CheckConstraint(
            "jsonb_typeof(specs) = 'array'",
            name=op.f("ck_product_launches_specs_array"),
        ),
        sa.CheckConstraint(
            "jsonb_typeof(gallery_images) = 'array'",
            name=op.f("ck_product_launches_gallery_images_array"),
        ),
        sa.CheckConstraint(
            "launch_stage IN ('COMING_SOON', 'JUST_LAUNCHED', 'AVAILABLE')",
            name=op.f("ck_product_launches_launch_stage_valid"),
        ),
        sa.CheckConstraint(
            "commercial_basis IN ('EDITORIAL', 'AFFILIATE', 'SPONSORED')",
            name=op.f("ck_product_launches_commercial_basis_valid"),
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')",
            name=op.f("ck_product_launches_status_valid"),
        ),
        sa.ForeignKeyConstraint(
            ["category_id"],
            ["categories.id"],
            name=op.f("fk_product_launches_category_id_categories"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["merchant_id"],
            ["merchants.id"],
            name=op.f("fk_product_launches_merchant_id_merchants"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_product_launches")),
        sa.UniqueConstraint("slug", name=op.f("uq_product_launches_slug")),
    )
    op.create_index(
        op.f("ix_product_launches_category_id"),
        "product_launches",
        ["category_id"],
        unique=False,
    )
    op.create_index(
        "ix_product_launches_category_id_status",
        "product_launches",
        ["category_id", "status"],
        unique=False,
    )
    op.create_index(
        op.f("ix_product_launches_merchant_id"),
        "product_launches",
        ["merchant_id"],
        unique=False,
    )
    op.create_index(
        "ix_product_launches_status_featured",
        "product_launches",
        ["status", "featured"],
        unique=False,
    )
    op.create_index(
        "ix_product_launches_status_promote_in_banner",
        "product_launches",
        ["status", "promote_in_banner"],
        unique=False,
    )
    op.create_index(
        "ix_product_launches_status_published_at",
        "product_launches",
        ["status", "published_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_product_launches_status_published_at", table_name="product_launches"
    )
    op.drop_index(
        "ix_product_launches_status_promote_in_banner", table_name="product_launches"
    )
    op.drop_index("ix_product_launches_status_featured", table_name="product_launches")
    op.drop_index(
        op.f("ix_product_launches_merchant_id"), table_name="product_launches"
    )
    op.drop_index(
        "ix_product_launches_category_id_status", table_name="product_launches"
    )
    op.drop_index(
        op.f("ix_product_launches_category_id"), table_name="product_launches"
    )
    op.drop_table("product_launches")
