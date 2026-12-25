from datetime import UTC, datetime
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.retailer_discovery import DiscoveryCandidateInput
from app.models.platform.retailer_discovery_candidate import RetailerDiscoveryCandidate
from app.repositories.retailer_discovery import (
    MAX_STORED_CANDIDATES,
    RetailerDiscoveryRepository,
)

NOW = datetime(2026, 12, 25, tzinfo=UTC)


def candidate(
    domain: str, *, status: str = "pending", title: str | None = None
) -> RetailerDiscoveryCandidate:
    return RetailerDiscoveryCandidate(
        id=f"candidate-{domain}",
        domain=domain,
        source_url=f"https://{domain}/offers",
        title=title or domain,
        snippet="Offer page",
        query="UK retailer free samples official brand offers",
        status=status,
        first_seen_at=NOW,
        last_seen_at=NOW,
        reviewed_by=None,
        reviewed_at=None,
    )


def candidate_input(domain: str, title: str) -> DiscoveryCandidateInput:
    return DiscoveryCandidateInput(
        domain=domain,
        source_url=f"https://{domain}/new",
        title=title,
        snippet="Updated excerpt",
        query="UK retailer birthday rewards official programme",
    )


def repository_with(
    rows: list[RetailerDiscoveryCandidate], *, count: int
) -> tuple[RetailerDiscoveryRepository, AsyncSession]:
    session = MagicMock(spec=AsyncSession)
    session.execute = AsyncMock()
    session.scalars = AsyncMock(
        return_value=MagicMock(all=MagicMock(return_value=rows))
    )
    session.scalar = AsyncMock(return_value=count)
    session.flush = AsyncMock()
    session.commit = AsyncMock()
    return RetailerDiscoveryRepository(session), session


@pytest.mark.asyncio
async def test_upsert_refreshes_pending_candidates_but_preserves_reviewed_status() -> (
    None
):
    pending = candidate("pending.co.uk")
    approved = candidate("approved.co.uk", status="approved")
    repository, session = repository_with([pending, approved], count=2)

    accepted, created = await repository.upsert_candidates(
        [
            candidate_input(pending.domain, "Updated pending"),
            candidate_input(approved.domain, "Updated approved"),
            candidate_input("new.co.uk", "New retailer"),
        ],
        now=NOW,
    )

    assert (accepted, created) == (3, 1)
    assert pending.title == "Updated pending"
    assert pending.snippet == "Updated excerpt"
    assert approved.title == "approved.co.uk"
    assert approved.status == "approved"
    assert pending.last_seen_at == approved.last_seen_at == NOW
    added = session.add.call_args.args[0]
    assert added.domain == "new.co.uk" and added.status == "pending"
    session.flush.assert_awaited_once()


@pytest.mark.asyncio
async def test_upsert_stops_at_storage_cap_and_skips_database_for_empty_batch() -> None:
    repository, session = repository_with([], count=MAX_STORED_CANDIDATES)

    assert await repository.upsert_candidates(
        [candidate_input("full.co.uk", "Full")], now=NOW
    ) == (0, 0)
    session.add.assert_not_called()

    empty_repository, empty_session = repository_with([], count=0)
    assert await empty_repository.upsert_candidates([], now=NOW) == (0, 0)
    empty_session.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_candidate_list_filters_and_commit_uses_the_request_session() -> None:
    item = candidate("pending.co.uk")
    repository, session = repository_with([item], count=7)

    items, total = await repository.list("pending", 10, 20)
    await repository.commit()

    assert items == [item]
    assert total == 7
    session.scalars.assert_awaited_once()
    session.commit.assert_awaited_once()
