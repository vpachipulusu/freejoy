"""Route Awin catalogue products into curated categories.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import insert

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_categories = sa.table(
    "categories",
    sa.column("id", sa.Text()),
    sa.column("name", sa.Text()),
    sa.column("slug", sa.Text()),
    sa.column("short_name", sa.Text()),
    sa.column("description", sa.Text()),
    sa.column("intro", sa.Text()),
    sa.column("tint", sa.Text()),
    sa.column("sort_order", sa.Integer()),
    sa.column("enabled", sa.Boolean()),
)

_CATEGORY_ROWS = (
    {
        "id": "category-beauty",
        "slug": "beauty",
        "name": "Beauty",
        "short_name": "Beauty",
        "description": "Skincare, lip care and little luxuries to try before you commit to a full size.",
        "intro": "Trying a product on your own skin is the best way to know if it suits you. Here are sample sizes, vouchers and trials from beauty brands.",
        "tint": "blush",
        "sort_order": 1,
        "enabled": True,
    },
    {
        "id": "category-food-drink",
        "slug": "food-drink",
        "name": "Food & drink",
        "short_name": "Food & drink",
        "description": "Coffee, tea and snacks to taste at home before you stock up.",
        "intro": "Tasting something new costs very little when a brand lets you sample it first. Browse tasting packs, vouchers and cashback for your kitchen cupboards.",
        "tint": "mint",
        "sort_order": 2,
        "enabled": True,
    },
    {
        "id": "category-home-cleaning",
        "slug": "home-cleaning",
        "name": "Home & cleaning",
        "short_name": "Home",
        "description": "Cleaning and household offers that make everyday jobs a little easier.",
        "intro": "From laundry to worktops, small samples show you what works in your own home. Check each offer for how long it runs and what you need to do.",
        "tint": "butter",
        "sort_order": 3,
        "enabled": True,
    },
    {
        "id": "category-baby-kids",
        "slug": "baby-kids",
        "name": "Baby & kids",
        "short_name": "Baby & kids",
        "description": "Gentle products and treats to try for the little ones in your life.",
        "intro": "Small people can have big opinions, so a sample is a sensible first step. Read the eligibility and ingredient details on each offer before you request anything.",
        "tint": "lavender",
        "sort_order": 4,
        "enabled": True,
    },
    {
        "id": "category-pets",
        "slug": "pets",
        "name": "Pets",
        "short_name": "Pets",
        "description": "Treats, food and starter offers for dogs, cats and their owners.",
        "intro": "Pets can be fussy, which makes trying a small amount first a good idea. Find samples, vouchers and cashback for your four-legged family.",
        "tint": "sky",
        "sort_order": 5,
        "enabled": True,
    },
    {
        "id": "category-health-wellness",
        "slug": "health-wellness",
        "name": "Health & wellness",
        "short_name": "Health",
        "description": "Teas, supplements and wellbeing extras to try at your own pace.",
        "intro": "Everyone has a different idea of looking after themselves. These offers are general wellbeing extras and are not medical advice, so check the product details first.",
        "tint": "sage",
        "sort_order": 6,
        "enabled": True,
    },
    {
        "id": "category-other",
        "slug": "other",
        "name": "Other",
        "short_name": "Other",
        "description": "Imported products whose source classification needs editorial review.",
        "intro": "Products here need an editor to choose the best-fit category before publication.",
        "tint": "sage",
        "sort_order": 99,
        "enabled": True,
    },
)


def upgrade() -> None:
    bind = op.get_bind()
    statement = insert(_categories).values(_CATEGORY_ROWS)
    excluded = statement.excluded
    bind.execute(
        statement.on_conflict_do_update(
            index_elements=["slug"],
            set_={
                "name": excluded.name,
                "short_name": excluded.short_name,
                "description": excluded.description,
                "intro": excluded.intro,
                "tint": excluded.tint,
                "sort_order": excluded.sort_order,
                "enabled": True,
            },
        )
    )
    op.add_column(
        "catalogue_products", sa.Column("category_id", sa.Text(), nullable=True)
    )
    op.add_column(
        "catalogue_products",
        sa.Column(
            "category_auto_assigned",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.add_column(
        "catalogue_products",
        sa.Column(
            "category_review_required",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )
    op.create_foreign_key(
        op.f("fk_catalogue_products_category_id_categories"),
        "catalogue_products",
        "categories",
        ["category_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.execute(
        sa.text(
            "UPDATE catalogue_products "
            "SET category_id = (SELECT id FROM categories WHERE slug = 'other'), "
            "category_auto_assigned = true, category_review_required = true, "
            "status = CASE WHEN status = 'PUBLISHED' THEN 'DRAFT' ELSE status END "
            "WHERE category_id IS NULL"
        )
    )
    op.alter_column("catalogue_products", "category_id", nullable=False)
    op.create_index(
        "ix_catalogue_products_category_id",
        "catalogue_products",
        ["category_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_catalogue_products_category_id", table_name="catalogue_products")
    op.drop_constraint(
        op.f("fk_catalogue_products_category_id_categories"),
        "catalogue_products",
        type_="foreignkey",
    )
    op.drop_column("catalogue_products", "category_review_required")
    op.drop_column("catalogue_products", "category_auto_assigned")
    op.drop_column("catalogue_products", "category_id")
