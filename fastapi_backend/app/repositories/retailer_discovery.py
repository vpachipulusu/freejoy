from datetime import datetime

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.retailer_discovery import DiscoveryCandidateInput
from app.models.platform.retailer_discovery_candidate import (
    RetailerDiscoveryCandidate,
    RetailerDiscoveryStatus,
)

MAX_STORED_CANDIDATES = 500


class RetailerDiscoveryRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def upsert_candidates(
        self, candidates: list[DiscoveryCandidateInput], *, now: datetime
    ) -> tuple[int, int]:
        if not candidates:
            return 0, 0
        await self.session.execute(
            text(
                "SELECT pg_advisory_xact_lock(hashtext('retailer_discovery_candidates'))"
            )
        )
        domains = [candidate.domain for candidate in candidates]
        existing_rows = (
            await self.session.scalars(
                select(RetailerDiscoveryCandidate)
                .where(RetailerDiscoveryCandidate.domain.in_(domains))
                .with_for_update()
            )
        ).all()
        existing = {row.domain: row for row in existing_rows}
        stored_count = await self.session.scalar(
            select(func.count()).select_from(RetailerDiscoveryCandidate)
        )
        capacity = max(0, MAX_STORED_CANDIDATES - int(stored_count or 0))
        new_count = 0
        accepted_count = 0
        for candidate in candidates:
            row = existing.get(candidate.domain)
            if row is not None:
                row.last_seen_at = now
                if row.status == "pending":
                    row.source_url = candidate.source_url
                    row.title = candidate.title
                    row.snippet = candidate.snippet
                    row.query = candidate.query
                accepted_count += 1
            elif new_count < capacity:
                self.session.add(
                    RetailerDiscoveryCandidate(
                        domain=candidate.domain,
                        source_url=candidate.source_url,
                        title=candidate.title,
                        snippet=candidate.snippet,
                        query=candidate.query,
                        status="pending",
                        first_seen_at=now,
                        last_seen_at=now,
                    )
                )
                new_count += 1
                accepted_count += 1
        await self.session.flush()
        return accepted_count, new_count

    async def list(
        self,
        status: RetailerDiscoveryStatus | None,
        limit: int,
        offset: int,
    ) -> tuple[list[RetailerDiscoveryCandidate], int]:
        statement = select(RetailerDiscoveryCandidate)
        count_statement = select(func.count()).select_from(RetailerDiscoveryCandidate)
        if status is not None:
            statement = statement.where(RetailerDiscoveryCandidate.status == status)
            count_statement = count_statement.where(
                RetailerDiscoveryCandidate.status == status
            )
        rows = (
            await self.session.scalars(
                statement.order_by(
                    RetailerDiscoveryCandidate.last_seen_at.desc(),
                    RetailerDiscoveryCandidate.id,
                )
                .limit(limit)
                .offset(offset)
            )
        ).all()
        total = int(await self.session.scalar(count_statement) or 0)
        return list(rows), total

    async def get_for_update(
        self, candidate_id: str
    ) -> RetailerDiscoveryCandidate | None:
        return await self.session.scalar(
            select(RetailerDiscoveryCandidate)
            .where(RetailerDiscoveryCandidate.id == candidate_id)
            .with_for_update()
        )

    async def commit(self) -> None:
        await self.session.commit()
