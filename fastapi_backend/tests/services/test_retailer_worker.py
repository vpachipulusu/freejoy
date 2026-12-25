from dataclasses import replace
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.retailer_sources import RETAILERS, RetailerSource, SourcePage
from app.models.platform.offer import OfferType
from app.models.platform.retailer_run import RetailerImportRun, RetailerImportSetting
from app.services import retailer_worker
from app.services.retailer_catalogue import (
    CatalogueResult,
    OfferEvidence,
    ValidationSnapshot,
)
from app.services.retailer_runs import Claim, RetailerRunService
from app.services.retailer_worker import CollectedPage, PageEvidence, RetailerWorker

NOW = datetime(2026, 8, 5, tzinfo=UTC)
SHOP = "shop"
PAGE = SourcePage("offers", "Offers", "https://shop.example/offers")
SECOND = SourcePage("second", "Second", "https://shop.example/second")
CLAIM = Claim("run", 1, (SHOP,), "discover", False)


@pytest.fixture
def store(monkeypatch):
    session = MagicMock(spec=AsyncSession)
    service = RetailerRunService(session, clock=lambda: NOW)
    run = RetailerImportRun(id=CLAIM.id, results={}, status="running")
    setting = RetailerImportSetting(
        id="setting",
        retailer_id=SHOP,
        enabled=True,
        version=1,
        page_ids=[PAGE.id, SECOND.id],
    )
    service.store = SimpleNamespace(
        lock_claim=AsyncMock(return_value=run), setting=AsyncMock(return_value=setting)
    )
    service.authorized = AsyncMock(return_value=True)
    monkeypatch.setitem(
        RETAILERS, SHOP, RetailerSource(SHOP, "Shop", {p.id: p for p in (PAGE, SECOND)})
    )
    return service, run, setting


async def test_discover_aggregates_results_and_preserves_dry_run(store, monkeypatch):
    service, run, _ = store
    catalogue = AsyncMock(
        side_effect=[CatalogueResult(created=1), CatalogueResult(matched=1)]
    )
    monkeypatch.setattr(retailer_worker, "apply_discovery", catalogue)

    async def fetch(shop, page):
        source = RETAILERS[shop].pages[page]
        return CollectedPage(shop, page, source.url, NOW, PageEvidence(skipped=1))

    claim = replace(CLAIM, dry_run=True)
    assert await RetailerWorker(service, collect=fetch).process(claim) == "succeeded"
    counts = run.results[SHOP]["counts"]
    assert (counts["created"], counts["matched"], counts["skipped"]) == (1, 1, 2)
    assert all(call.kwargs["dry_run"] for call in catalogue.await_args_list)
    assert run.finished_at == NOW and run.lease_until is None


@pytest.mark.parametrize(
    "change", ["paused", "revoked", "settings_changed", "lease_lost"]
)
async def test_worker_rechecks_authority_without_applying_evidence(
    store, monkeypatch, change
):
    service, run, setting = store
    catalogue = AsyncMock()
    monkeypatch.setattr(retailer_worker, "apply_discovery", catalogue)

    async def fetch(shop, page):
        if change == "revoked":
            service.authorized.return_value = False
        elif change == "lease_lost":
            service.store.lock_claim.return_value = None
        elif change == "settings_changed":
            setting.version += 1
        return CollectedPage(shop, page, PAGE.url, NOW, PageEvidence())

    collect = AsyncMock(side_effect=fetch)
    if change == "paused":
        setting.enabled = False
    result = await RetailerWorker(service, collect=collect).process(CLAIM)
    catalogue.assert_not_called()
    if change == "paused":
        collect.assert_not_called()
        assert result == "succeeded"
        assert run.results[SHOP]["reason"] == "retailer_paused_or_unapproved"
    else:
        collect.assert_awaited_once()
        if change == "revoked":
            assert run.reason == "authorization_revoked"
        elif change == "settings_changed":
            assert run.results[SHOP]["reason"] == "retailer_setting_changed"
        else:
            assert result is None and run.results == {}


@pytest.mark.parametrize(
    ("observation", "expected"),
    [
        (
            CollectedPage("unapproved", PAGE.id, PAGE.url, NOW, PageEvidence()),
            "invalid_observation",
        ),
        (
            CollectedPage(
                SHOP, PAGE.id, PAGE.url, NOW - timedelta(days=1), PageEvidence()
            ),
            "invalid_observation",
        ),
        (
            CollectedPage(
                SHOP, PAGE.id, PAGE.url, NOW, PageEvidence(candidates=(None,) * 101)
            ),
            "parser_output_limit",
        ),
    ],
)
async def test_invalid_collection_is_rejected_and_stops_other_pages(
    store, observation, expected
):
    service, run, _ = store
    fetch = AsyncMock(return_value=observation)
    assert await RetailerWorker(service, collect=fetch).process(CLAIM) == "failed"
    fetch.assert_awaited_once_with(SHOP, PAGE.id)
    assert run.results[SHOP]["reason"] == expected


async def test_validation_preview_distinguishes_failed_page_from_unvisited_page(
    store, monkeypatch
):
    service, run, setting = store
    snapshots = [
        MagicMock(
            spec=ValidationSnapshot,
            adapter_key=page.id,
            source_key=page.id,
            source_url=page.url,
        )
        for page in (PAGE, SECOND)
    ]
    monkeypatch.setattr(
        retailer_worker, "snapshot_validation", AsyncMock(return_value=snapshots)
    )
    apply = AsyncMock(return_value=CatalogueResult(inconclusive=1))
    monkeypatch.setattr(retailer_worker, "apply_validation", apply)
    fetch = AsyncMock(side_effect=TimeoutError)

    claim = replace(CLAIM, mode="validate_published", dry_run=True)
    assert await RetailerWorker(service, collect=fetch).process(claim) == "failed"
    counts = run.results[SHOP]["counts"]
    assert (counts["inconclusive"], counts["not_checked"], counts["pages_timeout"]) == (
        1,
        1,
        1,
    )
    assert apply.await_args.args[1] is snapshots[0]
    assert apply.await_args.args[2].outcome == "inconclusive"
    assert apply.await_args.kwargs["dry_run"]
    assert setting.validation_next_page is None


async def test_run_deadline_marks_pending_retailers_without_claiming_success(
    store, monkeypatch
):
    service, run, _ = store
    worker = RetailerWorker(service)
    monkeypatch.setattr(worker, "_process", AsyncMock(side_effect=TimeoutError))
    assert await worker.process(CLAIM) == "failed"
    assert run.reason == run.results[SHOP]["reason"] == "run_deadline"


async def test_default_collector_fails_closed_without_applying_evidence(store):
    service, run, _ = store
    assert await RetailerWorker(service).process(CLAIM) == "failed"
    assert run.results[SHOP]["reason"] == "isolation_unavailable"


async def test_off_host_and_tracking_destinations_never_reach_catalogue(
    store, monkeypatch
):
    service, run, _ = store
    item = OfferEvidence(
        "voucher", PAGE.url, "Voucher", "Online voucher", OfferType.VOUCHER
    )
    candidates = tuple(
        replace(item, source_url=url)
        for url in (
            PAGE.url,
            SECOND.url + "?track=1",
            "https://other.example/",
            "https://[",
        )
    )
    catalogue = AsyncMock(return_value=CatalogueResult())
    monkeypatch.setattr(retailer_worker, "apply_discovery", catalogue)

    async def fetch(shop, page):
        if page == SECOND.id:
            raise TimeoutError
        return CollectedPage(
            shop, page, PAGE.url, NOW, PageEvidence(candidates=candidates)
        )

    assert await RetailerWorker(service, collect=fetch).process(CLAIM) == "partial"
    assert catalogue.await_args.args[3] == (item,)
    assert run.results[SHOP]["counts"]["skipped"] == 3


async def test_validation_advances_only_one_bounded_window(store, monkeypatch):
    service, run, setting = store
    snapshot = MagicMock(
        spec=ValidationSnapshot,
        id="first",
        adapter_key=PAGE.id,
        source_key="voucher",
        source_url=PAGE.url,
    )
    monkeypatch.setattr(retailer_worker, "VALIDATION_BATCH", 1)
    monkeypatch.setattr(
        retailer_worker,
        "snapshot_validation",
        AsyncMock(return_value=[snapshot, object()]),
    )
    apply = AsyncMock(return_value=CatalogueResult(inconclusive=1))
    monkeypatch.setattr(retailer_worker, "apply_validation", apply)
    fetch = AsyncMock(
        return_value=CollectedPage(SHOP, PAGE.id, PAGE.url, NOW, PageEvidence())
    )
    claim = replace(CLAIM, mode="validate_published")
    assert await RetailerWorker(service, collect=fetch).process(claim) == "succeeded"
    fetch.assert_awaited_once_with(SHOP, PAGE.id)
    assert run.results[SHOP]["counts"]["inconclusive"] == 1
    assert setting.validation_cursor == snapshot.id
    assert setting.validation_next_page == SECOND.id
