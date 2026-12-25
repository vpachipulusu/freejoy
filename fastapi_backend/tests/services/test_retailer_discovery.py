from datetime import UTC, datetime

import httpx
import pytest
from pydantic import SecretStr

from app.core.permissions import AdminContext
from app.core.retailer_discovery import DiscoveryCandidateInput
from app.models.platform.retailer_discovery_candidate import RetailerDiscoveryCandidate
from app.services.retailer_discovery import (
    MAX_SEARCH_RESULTS,
    SEARCH_QUERIES,
    BraveSearchClient,
    RetailerDiscoveryService,
    RetailerSearchError,
    SearchHit,
    normalize_search_hit,
)


def test_normalize_search_hit_keeps_only_a_canonical_https_page() -> None:
    candidate = normalize_search_hit(
        SearchHit(
            title="  Boots | Free samples  ",
            url="https://WWW.Boots.co.uk/offers?utm_source=search#results",
            description="  Official offer page  ",
        ),
        query=SEARCH_QUERIES[0],
    )

    assert candidate is not None
    assert candidate.domain == "boots.co.uk"
    assert candidate.source_url == "https://www.boots.co.uk/offers"
    assert candidate.title == "Boots | Free samples"
    assert candidate.snippet == "Official offer page"
    assert candidate.query == SEARCH_QUERIES[0]


@pytest.mark.parametrize(
    "url",
    [
        "http://boots.co.uk/",
        "https://127.0.0.1/",
        "https://localhost/",
        "https://invalid/",
        "javascript:alert(1)",
    ],
)
def test_normalize_search_hit_rejects_non_public_or_non_https_urls(url: str) -> None:
    assert (
        normalize_search_hit(
            SearchHit(title="Retailer", url=url, description="Offer"),
            query=SEARCH_QUERIES[0],
        )
        is None
    )


@pytest.mark.asyncio
async def test_brave_client_uses_fixed_uk_query_and_sends_key_only_in_header() -> None:
    seen: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(
            200,
            json={
                "web": {
                    "results": [
                        {
                            "title": "Retailer",
                            "url": "https://retailer.co.uk/",
                            "description": "Current offers",
                        }
                    ]
                }
            },
        )

    client = BraveSearchClient(
        SecretStr("search-key"),
        transport=httpx.MockTransport(respond),
    )
    results = await client.search(SEARCH_QUERIES[0], limit=MAX_SEARCH_RESULTS)

    assert len(results) == 1
    assert len(seen) == 1
    assert seen[0].headers["X-Subscription-Token"] == "search-key"
    assert "search-key" not in str(seen[0].url)
    assert seen[0].url.params["country"] == "GB"
    assert seen[0].url.params["count"] == str(MAX_SEARCH_RESULTS)
    assert seen[0].url.params["q"] == SEARCH_QUERIES[0]


@pytest.mark.asyncio
async def test_brave_client_fails_clearly_when_key_is_missing() -> None:
    client = BraveSearchClient(None)

    with pytest.raises(RetailerSearchError, match="search_unconfigured"):
        await client.search(SEARCH_QUERIES[0], limit=MAX_SEARCH_RESULTS)


@pytest.mark.asyncio
async def test_brave_client_rejects_an_unexpected_provider_response_shape() -> None:
    client = BraveSearchClient(
        SecretStr("search-key"),
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json={"web": {"results": "not-a-list"}})
        ),
    )

    with pytest.raises(RetailerSearchError, match="search_provider_unavailable"):
        await client.search(SEARCH_QUERIES[0], limit=MAX_SEARCH_RESULTS)


class SearchStub:
    is_configured = True

    def __init__(self, hits: list[SearchHit]) -> None:
        self.hits = hits
        self.calls: list[tuple[str, int]] = []

    async def search(self, query: str, *, limit: int) -> list[SearchHit]:
        self.calls.append((query, limit))
        return self.hits


class StoreStub:
    def __init__(self) -> None:
        self.candidates: dict[str, DiscoveryCandidateInput] = {}
        self.candidate: RetailerDiscoveryCandidate | None = None

    async def upsert_candidates(
        self, candidates: list[DiscoveryCandidateInput], *, now: datetime
    ) -> tuple[int, int]:
        del now
        new_count = 0
        for candidate in candidates:
            domain = candidate.domain
            if domain not in self.candidates:
                new_count += 1
            self.candidates[domain] = candidate
        return len(candidates), new_count

    async def commit(self) -> None:
        return None

    async def get_for_update(
        self, candidate_id: str
    ) -> RetailerDiscoveryCandidate | None:
        del candidate_id
        return self.candidate

    async def list(
        self, status: object, limit: int, offset: int
    ) -> tuple[list[RetailerDiscoveryCandidate], int]:
        del status, limit, offset
        return [], 0


class AuditorStub:
    def __init__(self) -> None:
        self.records: list[tuple[object, dict[str, object]]] = []

    async def record(self, admin: object, **kwargs: object) -> None:
        self.records.append((admin, kwargs))


@pytest.mark.asyncio
async def test_discovery_is_bounded_and_deduplicates_by_registrable_domain() -> None:
    search = SearchStub(
        [
            SearchHit("Boots", "https://www.boots.co.uk/offers", "Offers"),
            SearchHit("Boots again", "https://boots.co.uk/freebies", "More offers"),
            SearchHit("Other", "https://other.co.uk/", "Offers"),
            SearchHit("Unsafe", "http://unsafe.co.uk/", "Not accepted"),
        ]
    )
    store = StoreStub()
    auditor = AuditorStub()
    service = RetailerDiscoveryService(store, search, auditor)

    admin = AdminContext(user_id="admin", role="ADMIN", permissions=frozenset())
    summary = await service.discover(admin)

    assert search.calls == [(query, MAX_SEARCH_RESULTS) for query in SEARCH_QUERIES]
    assert summary.results_seen == len(SEARCH_QUERIES) * 4
    assert summary.unique_candidates == 2
    assert summary.invalid_results == len(SEARCH_QUERIES)
    assert set(store.candidates) == {"boots.co.uk", "other.co.uk"}
    assert auditor.records[0][1]["action"] == "admin.retailer_discovery.search"


@pytest.mark.asyncio
async def test_review_records_admin_decision_and_candidate_status() -> None:
    candidate = RetailerDiscoveryCandidate(
        id="candidate-1",
        domain="boots.co.uk",
        source_url="https://www.boots.co.uk/offers",
        title="Boots",
        snippet="Offers",
        query=SEARCH_QUERIES[0],
        status="pending",
        first_seen_at=datetime(2026, 1, 1, tzinfo=UTC),
        last_seen_at=datetime(2026, 1, 1, tzinfo=UTC),
        reviewed_by=None,
        reviewed_at=None,
    )
    store = StoreStub()
    store.candidate = candidate
    auditor = AuditorStub()
    service = RetailerDiscoveryService(store, SearchStub([]), auditor)
    admin = AdminContext(user_id="admin", role="admin", permissions=frozenset())

    result = await service.review(admin, candidate.id, "approved")

    assert result.status == "approved"
    assert result.reviewed_by == admin.user_id
    assert result.reviewed_at is not None
    assert auditor.records[0][1]["before"] == {"status": "pending"}
    assert auditor.records[0][1]["after"] == {"status": "approved"}


@pytest.mark.asyncio
async def test_discovery_caps_unique_candidates_and_fails_before_search_when_unconfigured() -> (
    None
):
    hits = [
        SearchHit(f"Retailer {index}", f"https://shop{index}.co.uk/", "Offer")
        for index in range(40)
    ]
    search = SearchStub(hits)
    store = StoreStub()
    service = RetailerDiscoveryService(store, search, AuditorStub())
    admin = AdminContext(user_id="admin", role="admin", permissions=frozenset())

    summary = await service.discover(admin)

    assert summary.results_seen == 40 * len(SEARCH_QUERIES)
    assert summary.unique_candidates == 30
    assert len(store.candidates) == 30

    search.is_configured = False
    with pytest.raises(RetailerSearchError, match="search_unconfigured"):
        await service.discover(admin)
    assert len(search.calls) == len(SEARCH_QUERIES)
