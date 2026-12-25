"""Reviewed source definitions and the fail-closed retailer fetch boundary."""

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from types import MappingProxyType
from typing import Literal

_HOST_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOST_TLD = r"[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?"
_PATH_SEGMENT = r"[a-zA-Z0-9._~-]+"
_PAGE_URL = re.compile(
    rf"https://(?P<host>(?:{_HOST_LABEL}\.)+{_HOST_TLD})"
    rf"(?P<path>/(?:{_PATH_SEGMENT}(?:/{_PATH_SEGMENT})*/?)?)"
)


@dataclass(frozen=True, slots=True)
class SourcePage:
    id: str
    label: str
    url: str

    def __post_init__(self) -> None:
        match = _PAGE_URL.fullmatch(self.url)
        if (
            match is None
            or len(match["host"]) > 253
            or {".", ".."}.intersection(match["path"].split("/"))
        ):
            raise ValueError("Source page must have a canonical HTTPS URL")


@dataclass(frozen=True, slots=True)
class RetailerSource:
    id: str
    name: str
    pages: Mapping[str, SourcePage] = field(hash=False)

    def __post_init__(self) -> None:
        pages = dict(self.pages)
        if any(page_id != page.id for page_id, page in pages.items()):
            raise ValueError("Source page key must match its page ID")
        object.__setattr__(self, "pages", MappingProxyType(pages))


# Only add entries backed by explicit access and reuse permission; see developer docs.
RETAILERS: dict[str, RetailerSource] = {}


@dataclass(frozen=True, slots=True)
class PageObservation:
    retailer_id: str
    page_id: str
    source_url: str
    observed_at: datetime
    body: bytes = field(repr=False)


@dataclass(frozen=True, slots=True)
class CollectionFailure:
    reason: Literal["source_not_approved", "isolation_unavailable"]


async def collect_retailer_page(
    retailer_id: str, page_id: str
) -> PageObservation | CollectionFailure:
    """Fail closed before retrieving any bytes for a parser."""
    retailer = RETAILERS.get(retailer_id)
    if retailer is None or page_id not in retailer.pages:
        return CollectionFailure("source_not_approved")
    return CollectionFailure("isolation_unavailable")
