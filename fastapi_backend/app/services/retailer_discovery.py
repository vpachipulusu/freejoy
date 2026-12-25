"""Bounded Brave Search discovery for admin-reviewed UK retailer candidates.

Search results are untrusted metadata. This module never fetches a discovered
domain; approval only records an editorial decision for later safe onboarding.
"""

from asyncio import gather
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol
from urllib.parse import urlsplit, urlunsplit

import httpx
import tldextract
from pydantic import SecretStr

from app.core.catalogue_urls import InvalidUrl, validate_https_url
from app.core.permissions import AdminContext
from app.core.retailer_discovery import DiscoveryCandidateInput
from app.models.platform.retailer_discovery_candidate import (
    RetailerDiscoveryCandidate,
    RetailerDiscoveryStatus,
)

BRAVE_SEARCH_URL = "https://api.search.brave.com/res/v1/web/search"
MAX_SEARCH_RESULTS = 20
MAX_CANDIDATES_PER_SEARCH = 30
SEARCH_QUERIES = (
    "UK retailer free samples official brand offers",
    "UK retailer birthday rewards official programme",
    "UK retailers free trials samples rewards official",
)
_PUBLIC_SUFFIXES = tldextract.TLDExtract(suffix_list_urls=())
_NON_RETAILER_DOMAINS = frozenset(
    {
        "facebook.com",
        "instagram.com",
        "tiktok.com",
        "youtube.com",
        "x.com",
        "twitter.com",
        "reddit.com",
        "pinterest.com",
        "google.com",
        "brave.com",
        "hotukdeals.com",
        "vouchercloud.com",
        "topcashback.co.uk",
        "quidco.com",
        "trustpilot.com",
    }
)


class RetailerSearchError(RuntimeError):
    """A fixed, safe error code for retailer search and candidate review."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class SearchHit:
    title: str
    url: str
    description: str | None = None


@dataclass(frozen=True)
class DiscoverySummary:
    results_seen: int
    unique_candidates: int
    new_candidates: int
    invalid_results: int
    storage_limit_reached: int


class SearchClient(Protocol):
    @property
    def is_configured(self) -> bool: ...

    async def search(self, query: str, *, limit: int) -> list[SearchHit]: ...


class DiscoveryStore(Protocol):
    async def upsert_candidates(
        self, candidates: list[DiscoveryCandidateInput], *, now: datetime
    ) -> tuple[int, int]: ...

    async def list(
        self,
        status: RetailerDiscoveryStatus | None,
        limit: int,
        offset: int,
    ) -> tuple[list[RetailerDiscoveryCandidate], int]: ...

    async def get_for_update(
        self, candidate_id: str
    ) -> RetailerDiscoveryCandidate | None: ...

    async def commit(self) -> None: ...


class Auditor(Protocol):
    async def record(
        self,
        admin: AdminContext,
        *,
        action: str,
        resource: str,
        resource_id: str | None = None,
        before: object = None,
        after: object = None,
        details: object = None,
    ) -> None: ...


def _clean_text(value: object, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit]


def normalize_search_hit(
    hit: SearchHit, *, query: str
) -> DiscoveryCandidateInput | None:
    """Validate a result without resolving, following or fetching its URL."""
    try:
        safe_url = validate_https_url(hit.url)
        parts = urlsplit(safe_url)
    except (InvalidUrl, ValueError):
        return None

    host = (parts.hostname or "").lower()
    domain = _PUBLIC_SUFFIXES(host).top_domain_under_public_suffix.lower()
    if (
        not domain
        or domain in _NON_RETAILER_DOMAINS
        or any(domain.endswith(f".{blocked}") for blocked in _NON_RETAILER_DOMAINS)
        or host.endswith((".localhost", ".local", ".test", ".invalid"))
    ):
        return None

    title = _clean_text(hit.title, 200)
    snippet = _clean_text(hit.description, 400) or None
    if not title:
        title = domain
    source_url = urlunsplit(("https", host, parts.path or "/", "", ""))
    return DiscoveryCandidateInput(
        domain=domain,
        source_url=source_url,
        title=title,
        snippet=snippet,
        query=query,
    )


class BraveSearchClient:
    def __init__(
        self,
        api_key: SecretStr | None,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = api_key
        self._transport = transport

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key and self._api_key.get_secret_value().strip())

    async def search(self, query: str, *, limit: int) -> list[SearchHit]:
        if not self.is_configured:
            raise RetailerSearchError("search_unconfigured")
        if query not in SEARCH_QUERIES or not 1 <= limit <= MAX_SEARCH_RESULTS:
            raise ValueError("Unsupported retailer discovery search")
        assert self._api_key is not None
        try:
            async with httpx.AsyncClient(
                timeout=8.0,
                follow_redirects=False,
                transport=self._transport,
            ) as client:
                response = await client.get(
                    BRAVE_SEARCH_URL,
                    params={
                        "q": query,
                        "country": "GB",
                        "search_lang": "en",
                        "count": limit,
                        "safesearch": "moderate",
                    },
                    headers={
                        "Accept": "application/json",
                        "X-Subscription-Token": self._api_key.get_secret_value(),
                    },
                )
                response.raise_for_status()
                payload = response.json()
        except (httpx.HTTPError, ValueError):
            raise RetailerSearchError("search_provider_unavailable") from None

        if not isinstance(payload, dict):
            raise RetailerSearchError("search_provider_unavailable")
        web = payload.get("web")
        web_results = web.get("results") if isinstance(web, dict) else None
        if not isinstance(web_results, list):
            raise RetailerSearchError("search_provider_unavailable")
        hits: list[SearchHit] = []
        for item in web_results[:limit]:
            if not isinstance(item, dict):
                continue
            url = item.get("url")
            title = item.get("title")
            description = item.get("description")
            if isinstance(url, str) and isinstance(title, str):
                hits.append(
                    SearchHit(
                        title=title,
                        url=url,
                        description=description
                        if isinstance(description, str)
                        else None,
                    )
                )
        return hits


class RetailerDiscoveryService:
    def __init__(
        self,
        store: DiscoveryStore,
        search_client: SearchClient,
        auditor: Auditor,
    ) -> None:
        self.store = store
        self.search_client = search_client
        self.auditor = auditor

    async def discover(self, admin: AdminContext) -> DiscoverySummary:
        if not self.search_client.is_configured:
            raise RetailerSearchError("search_unconfigured")
        results_seen = 0
        invalid_results = 0
        candidates: list[DiscoveryCandidateInput] = []
        domains: set[str] = set()
        result_batches = await gather(
            *(
                self.search_client.search(query, limit=MAX_SEARCH_RESULTS)
                for query in SEARCH_QUERIES
            )
        )
        for query, hits in zip(SEARCH_QUERIES, result_batches, strict=True):
            results_seen += len(hits)
            for hit in hits:
                candidate = normalize_search_hit(hit, query=query)
                if candidate is None:
                    invalid_results += 1
                elif (
                    candidate.domain not in domains
                    and len(candidates) < MAX_CANDIDATES_PER_SEARCH
                ):
                    candidates.append(candidate)
                    domains.add(candidate.domain)
        now = datetime.now(UTC)
        accepted, new_count = await self.store.upsert_candidates(candidates, now=now)
        await self.auditor.record(
            admin,
            action="admin.retailer_discovery.search",
            resource="retailer_discovery_candidates",
            details={
                "query_count": len(SEARCH_QUERIES),
                "results_seen": results_seen,
                "unique_candidates": len(candidates),
                "accepted_candidates": accepted,
                "new_candidates": new_count,
                "invalid_results": invalid_results,
            },
        )
        await self.store.commit()
        return DiscoverySummary(
            results_seen=results_seen,
            unique_candidates=len(candidates),
            new_candidates=new_count,
            invalid_results=invalid_results,
            storage_limit_reached=len(candidates) - accepted,
        )

    async def review(
        self,
        admin: AdminContext,
        candidate_id: str,
        status: RetailerDiscoveryStatus,
    ) -> RetailerDiscoveryCandidate:
        candidate = await self.store.get_for_update(candidate_id)
        if candidate is None:
            raise RetailerSearchError("candidate_not_found")
        before = candidate.status
        candidate.status = status
        candidate.reviewed_by = admin.user_id
        candidate.reviewed_at = datetime.now(UTC)
        await self.auditor.record(
            admin,
            action="admin.retailer_discovery.review",
            resource="retailer_discovery_candidates",
            resource_id=candidate.id,
            before={"status": before},
            after={"status": status},
        )
        await self.store.commit()
        return candidate


def get_brave_search_client(api_key: SecretStr | None) -> BraveSearchClient:
    return BraveSearchClient(api_key)
