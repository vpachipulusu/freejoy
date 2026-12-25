from dataclasses import dataclass


@dataclass(frozen=True)
class DiscoveryCandidateInput:
    domain: str
    source_url: str
    title: str
    snippet: str | None
    query: str
