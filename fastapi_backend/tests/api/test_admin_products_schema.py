import pytest
from pydantic import ValidationError

from app.api.v1.admin_products_schemas import UpdateProductRequest


def test_admin_product_patch_rejects_an_explicit_null_title() -> None:
    with pytest.raises(ValidationError):
        UpdateProductRequest.model_validate({"review_token": "a" * 64, "title": None})


def test_admin_product_patch_allows_omitting_title() -> None:
    request = UpdateProductRequest.model_validate({"review_token": "a" * 64})

    assert "title" not in request.model_fields_set


def test_admin_product_patch_accepts_a_category_selection() -> None:
    request = UpdateProductRequest.model_validate(
        {"review_token": "a" * 64, "category_id": "category-beauty"}
    )

    assert request.model_dump(exclude_unset=True) == {
        "review_token": "a" * 64,
        "category_id": "category-beauty",
    }


def test_admin_product_patch_rejects_a_null_category() -> None:
    with pytest.raises(ValidationError):
        UpdateProductRequest.model_validate(
            {"review_token": "a" * 64, "category_id": None}
        )
