from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import case, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.platform.awin_run import (
    AwinCursor,
    AwinImportRun,
    AwinSelection,
    AwinSource,
)


class AwinRunRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def enqueue(
        self, actor: str, request_key: str, source: AwinSelection, dry_run: bool
    ) -> tuple[AwinImportRun, bool]:
        statement = (
            insert(AwinImportRun)
            .values(
                requested_by=actor,
                request_key=request_key,
                source=source,
                dry_run=dry_run,
                status="queued",
                attempts=0,
                results={},
                cursors={},
            )
            .on_conflict_do_nothing(constraint="uq_awin_import_runs_request")
            .returning(AwinImportRun)
        )
        inserted = await self.session.scalar(statement)
        if inserted is not None:
            return inserted, True
        existing = await self.session.scalars(
            select(AwinImportRun).where(
                AwinImportRun.requested_by == actor,
                AwinImportRun.request_key == request_key,
            )
        )
        return existing.one(), False

    async def lock_operator_queue(self, actor: str) -> None:
        await self.session.execute(
            text(
                "SELECT pg_advisory_xact_lock(hashtext('freejoy:awin:operator'), hashtext(:actor))"
            ),
            {"actor": actor},
        )

    async def request(self, actor: str, request_key: str) -> AwinImportRun | None:
        return await self.session.scalar(
            select(AwinImportRun).where(
                AwinImportRun.requested_by == actor,
                AwinImportRun.request_key == request_key,
            )
        )

    async def outstanding(self, actor: str) -> int:
        return (
            await self.session.scalar(
                select(func.count())
                .select_from(AwinImportRun)
                .where(
                    AwinImportRun.requested_by == actor,
                    AwinImportRun.status.in_(("queued", "running")),
                )
            )
            or 0
        )

    async def get(self, run_id: str) -> AwinImportRun | None:
        return await self.session.get(AwinImportRun, run_id)

    async def list(
        self, limit: int, offset: int
    ) -> tuple[Sequence[AwinImportRun], int]:
        rows = await self.session.scalars(
            select(AwinImportRun)
            .order_by(AwinImportRun.created_at.desc(), AwinImportRun.id.desc())
            .limit(limit)
            .offset(offset)
        )
        total = await self.session.scalar(
            select(func.count()).select_from(AwinImportRun)
        )
        return rows.all(), total or 0

    async def last_success(self, source: AwinSource) -> datetime | None:
        return await self.session.scalar(
            select(func.max(AwinImportRun.finished_at)).where(
                AwinImportRun.dry_run.is_(False),
                AwinImportRun.results[source]["status"].astext == "succeeded",
            )
        )

    async def cursor(self, source: AwinSource) -> AwinCursor:
        cursor = await self.session.scalar(
            select(AwinImportRun.cursors[source])
            .where(AwinImportRun.cursors.has_key(source))
            .order_by(AwinImportRun.finished_at.desc(), AwinImportRun.id.desc())
            .limit(1)
        )
        return cursor if isinstance(cursor, str) or type(cursor) is int else None

    async def claim_candidate(
        self, now: datetime, system_actor: str
    ) -> AwinImportRun | None:
        claimed = await self.session.scalar(
            text("SELECT pg_try_advisory_xact_lock(hashtext('freejoy:awin:claim'))")
        )
        if not claimed:
            return None
        running = await self.session.scalar(
            select(AwinImportRun.id).where(AwinImportRun.status == "running")
        )
        if running is not None:
            return await self.session.scalar(
                select(AwinImportRun)
                .where(AwinImportRun.id == running, AwinImportRun.lease_until <= now)
                .with_for_update(skip_locked=True)
            )
        return await self.session.scalar(
            select(AwinImportRun)
            .where(AwinImportRun.status == "queued")
            .order_by(
                case((AwinImportRun.requested_by == system_actor, 0), else_=1),
                AwinImportRun.created_at,
                AwinImportRun.id,
            )
            .limit(1)
            .with_for_update(skip_locked=True)
        )

    async def lock_claim(
        self, run_id: str, attempt: int, now: datetime
    ) -> AwinImportRun | None:
        return await self.session.scalar(
            select(AwinImportRun)
            .where(
                AwinImportRun.id == run_id,
                AwinImportRun.status == "running",
                AwinImportRun.attempts == attempt,
                AwinImportRun.lease_until > now,
            )
            .with_for_update(skip_locked=True)
        )

    async def bound_execution_statements(self) -> None:
        await self.session.execute(text("SET LOCAL statement_timeout = '15s'"))
