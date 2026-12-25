from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.platform.retailer_run import RetailerImportRun, RetailerImportSetting


class RetailerRunRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def serialize_requests(self) -> None:
        await self.session.execute(
            text("SELECT pg_advisory_xact_lock(hashtext('freejoy:retailer:requests'))")
        )

    async def settings(self) -> dict[str, RetailerImportSetting]:
        rows = await self.session.scalars(select(RetailerImportSetting))
        return {row.retailer_id: row for row in rows}

    async def setting(
        self, retailer_id: str, *, lock: bool = False
    ) -> RetailerImportSetting | None:
        query = (
            select(RetailerImportSetting)
            .where(RetailerImportSetting.retailer_id == retailer_id)
            .execution_options(populate_existing=True)
        )
        return await self.session.scalar(query.with_for_update() if lock else query)

    async def request(self, actor: str, key: str) -> RetailerImportRun | None:
        return await self.session.scalar(
            select(RetailerImportRun).where(
                RetailerImportRun.requested_by == actor,
                RetailerImportRun.request_key == key,
            )
        )

    async def outstanding(self) -> int:
        return (
            await self.session.scalar(
                select(func.count())
                .select_from(RetailerImportRun)
                .where(RetailerImportRun.status.in_(("queued", "running")))
            )
            or 0
        )

    async def get(self, run_id: str) -> RetailerImportRun | None:
        return await self.session.get(RetailerImportRun, run_id)

    async def list(
        self, limit: int, offset: int
    ) -> tuple[Sequence[RetailerImportRun], int]:
        rows = await self.session.scalars(
            select(RetailerImportRun)
            .order_by(RetailerImportRun.created_at.desc(), RetailerImportRun.id.desc())
            .limit(limit)
            .offset(offset)
        )
        total = await self.session.scalar(
            select(func.count()).select_from(RetailerImportRun)
        )
        return rows.all(), total or 0

    async def last_success(self, retailer_id: str) -> datetime | None:
        return await self.session.scalar(
            select(func.max(RetailerImportRun.finished_at)).where(
                RetailerImportRun.mode == "discover",
                RetailerImportRun.dry_run.is_(False),
                RetailerImportRun.results[retailer_id]["status"].astext == "succeeded",
            )
        )

    async def claim_candidate(self, now: datetime) -> RetailerImportRun | None:
        if not await self.session.scalar(
            text("SELECT pg_try_advisory_xact_lock(hashtext('freejoy:retailer:claim'))")
        ):
            return None
        running = await self.session.scalar(
            select(RetailerImportRun.id).where(RetailerImportRun.status == "running")
        )
        candidate = (
            select(RetailerImportRun).where(
                RetailerImportRun.id == running, RetailerImportRun.lease_until <= now
            )
            if running is not None
            else select(RetailerImportRun)
            .where(RetailerImportRun.status == "queued")
            .order_by(RetailerImportRun.created_at, RetailerImportRun.id)
            .limit(1)
        )
        return await self.session.scalar(candidate.with_for_update(skip_locked=True))

    async def lock_claim(
        self, run_id: str, attempt: int, now: datetime
    ) -> RetailerImportRun | None:
        return await self.session.scalar(
            select(RetailerImportRun)
            .where(
                RetailerImportRun.id == run_id,
                RetailerImportRun.status == "running",
                RetailerImportRun.attempts == attempt,
                RetailerImportRun.lease_until > now,
            )
            .with_for_update()
        )
