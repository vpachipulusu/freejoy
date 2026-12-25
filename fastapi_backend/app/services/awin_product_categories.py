"""Map explicit Awin taxonomy values to the curated catalogue categories."""

import re
from dataclasses import dataclass

_CATEGORY_TERMS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("pets", ("pet", "pets", "dog", "dogs", "cat", "cats", "animal", "animals")),
    (
        "baby-kids",
        (
            "baby",
            "babies",
            "infant",
            "toddler",
            "kid",
            "kids",
            "child",
            "children",
            "toy",
            "toys",
            "nursery",
        ),
    ),
    (
        "beauty",
        (
            "beauty",
            "skincare",
            "skin care",
            "haircare",
            "hair care",
            "cosmetic",
            "cosmetics",
            "makeup",
            "fragrance",
            "perfume",
            "personal care",
            "grooming",
        ),
    ),
    (
        "food-drink",
        (
            "food",
            "foods",
            "drink",
            "drinks",
            "beverage",
            "beverages",
            "grocery",
            "groceries",
            "coffee",
            "tea",
            "snack",
            "snacks",
            "chocolate",
        ),
    ),
    (
        "home-cleaning",
        (
            "home",
            "household",
            "cleaning",
            "kitchen",
            "furniture",
            "bedding",
            "laundry",
            "decor",
            "garden",
        ),
    ),
    (
        "health-wellness",
        (
            "health",
            "wellness",
            "vitamin",
            "vitamins",
            "supplement",
            "supplements",
            "fitness",
        ),
    ),
)
_NON_WORDS = re.compile(r"[^a-z0-9]+")


@dataclass(frozen=True)
class CategoryAssignment:
    slug: str
    review_required: bool


def _category_slug(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = f" {_NON_WORDS.sub(' ', value.casefold()).strip()} "
    for slug, terms in _CATEGORY_TERMS:
        if any(
            f" {_NON_WORDS.sub(' ', term).strip()} " in normalized for term in terms
        ):
            return slug
    return None


def assign_product_category(
    product_type: str | None, google_product_category: str | None
) -> CategoryAssignment:
    """Prefer a recognised product type, then Google taxonomy; route uncertainty to review."""
    for source in (product_type, google_product_category):
        slug = _category_slug(source)
        if slug is not None:
            return CategoryAssignment(slug, review_required=False)
    return CategoryAssignment("other", review_required=True)
