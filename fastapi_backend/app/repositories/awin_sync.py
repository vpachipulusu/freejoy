"""Private queries for source auto-publication."""

from sqlalchemy import select

from app.models.platform.app_setting import AppSetting
from app.models.platform.audit_log import AuditLog
from app.repositories.base import BaseRepository


class AwinSyncRepository(BaseRepository):
    async def setting(self, key: str, *, lock: bool = False) -> object:
        query = select(AppSetting.value).where(AppSetting.key == key)
        if lock:
            query = query.with_for_update(read=True)
        return await self._session.scalar(query)

    async def was_offer_published(self, offer_id: str) -> bool:
        query = select(AuditLog.id).where(
            AuditLog.resource == "offers",
            AuditLog.resource_id == offer_id,
            AuditLog.action.in_(("admin.offers.publish", "admin.offers.unpublish")),
        )
        return (await self._session.scalar(select(query.exists()))) is True
