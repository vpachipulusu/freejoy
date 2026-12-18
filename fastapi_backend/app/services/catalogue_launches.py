"""Public product launches service."""

from dataclasses import dataclass
from typing import Protocol

from app.repositories.catalogue import MAX_PAGE_SIZE
from app.repositories.catalogue_launches import (
    PublicLaunchFilters,
    PublicLaunchPage,
    PublicLaunchRecord,
)


class PublicLaunchStore(Protocol):
    async def list_launches(
        self, filters: PublicLaunchFilters, limit: int, offset: int
    ) -> PublicLaunchPage: ...
    async def get_by_slug(self, slug: str) -> PublicLaunchRecord | None: ...
    async def list_related(
        self,
        launch_id: str,
        merchant_id: str,
        category_id: str | None,
        limit: int = 3,
    ) -> list[PublicLaunchRecord]: ...


@dataclass(frozen=True)
class PublicLaunchDetail:
    launch: PublicLaunchRecord
    related: list[PublicLaunchRecord]


class CatalogueLaunchService:
    def __init__(self, store: PublicLaunchStore) -> None:
        self._store = store

    async def list_launches(
        self, filters: PublicLaunchFilters, limit: int, offset: int
    ) -> PublicLaunchPage:
        clamped_limit = min(max(limit, 1), MAX_PAGE_SIZE)
        clamped_offset = max(offset, 0)
        return await self._store.list_launches(filters, clamped_limit, clamped_offset)

    async def get_launch(self, slug: str) -> PublicLaunchDetail | None:
        launch = await self._store.get_by_slug(slug)
        if launch is None:
            return None
        related = await self._store.list_related(
            launch.id,
            launch.merchant.id,
            launch.category.id if launch.category else None,
            limit=3,
        )
        return PublicLaunchDetail(launch=launch, related=related)
