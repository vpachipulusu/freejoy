"""Published products visible to the public catalogue."""

from app.models.platform.product import ProductStatus
from app.repositories.products import ProductPage, ProductRecord, ProductRepository


class CatalogueProductService:
    def __init__(self, repository: ProductRepository) -> None:
        self._repository = repository

    async def list_products(
        self, locale: str | None, limit: int, offset: int
    ) -> ProductPage:
        return await self._repository.list_products(
            status=None,
            locale=locale,
            query=None,
            limit=limit,
            offset=offset,
            public_only=True,
        )

    async def get_product(self, product_id: str) -> ProductRecord | None:
        product = await self._repository.get(product_id)
        if (
            product is None
            or product.status is not ProductStatus.PUBLISHED
            or product.tracking_url is None
            or product.category_review_required
        ):
            return None
        return product
