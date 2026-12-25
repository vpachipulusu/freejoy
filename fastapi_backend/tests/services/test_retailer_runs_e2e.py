import asyncio
import os
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.database import build_engine
from app.core.permissions import AdminContext
from app.core.retailer_sources import RETAILERS, RetailerSource, SourcePage
from app.models.platform.category import Category
from app.models.platform.merchant import Merchant
from app.models.platform.offer import CommercialBasis, Offer, OfferStatus, OfferType
from app.models.platform.retailer_run import RetailerImportRun
from app.services.retailer_catalogue import (
    APPROVED_MAPPINGS,
    ApprovedMapping,
    OfferEvidence,
    ValidationEvidence,
)
from app.services.retailer_runs import LEASE, RetailerRequestError, RetailerRunService
from app.services.retailer_worker import CollectedPage, PageEvidence, RetailerWorker
from tests.fakes_admin_catalogue import FakeAuditor
from tests.schema_once import clean_head_schema

NOW = datetime(2026, 12, 24, 12, tzinfo=UTC)
ADMIN = AdminContext(
    "retailer-editor", "admin", frozenset({"offers.write", "offers.publish"})
)
PAGE = SourcePage("offers", "Fixture offers", "https://retailer.example/offers")
ITEM = OfferEvidence(
    source_key="voucher-1",
    source_url="https://retailer.example/offers/voucher-1",
    title="Fixture voucher",
    summary="Fixed saving on eligible UK items.",
    offer_type=OfferType.VOUCHER,
    eligibility="UK only",
    availability="Online",
)


@pytest.fixture
async def sessions(monkeypatch):
    if not (url := os.getenv("TEST_DATABASE_URL")):
        pytest.skip("requires a local PostgreSQL test database")
    engine = build_engine(clean_head_schema(url))
    monkeypatch.setitem(
        RETAILERS, "retailer", RetailerSource("retailer", "Fixture", {PAGE.id: PAGE})
    )
    make = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with make.begin() as session:
            merchant = Merchant(name="Fixture", slug="fixture")
            category = Category(
                name="Fixture",
                slug="fixture",
                short_name="Fix",
                intro="Fixture",
                description="Fixture",
                tint="lilac",
            )
            session.add_all((merchant, category))
            await session.flush()
            monkeypatch.setitem(
                APPROVED_MAPPINGS,
                ("retailer", PAGE.id),
                ApprovedMapping(merchant.id, CommercialBasis.EDITORIAL, category.id),
            )
        yield make
    finally:
        await engine.dispose()


async def collect(retailer_id, page_id):
    assert (retailer_id, page_id) == ("retailer", PAGE.id)
    return CollectedPage(
        retailer_id, page_id, PAGE.url, NOW, PageEvidence(candidates=(ITEM,))
    )


async def test_pause_idempotency_and_audits_prevent_queued_fetch(sessions):
    audit = FakeAuditor()
    async with sessions() as session:
        service = RetailerRunService(session, audit, clock=lambda: NOW)
        with pytest.raises(RetailerRequestError, match="invalid_pages"):
            await service.configure(ADMIN, "retailer", True, ["not-approved"])
        await service.configure(ADMIN, "retailer", True, [PAGE.id])
        first = await service.enqueue(
            "discover", True, ["retailer"], "retry", admin=ADMIN
        )
        assert first == await service.enqueue(
            "discover", True, ["retailer"], "retry", admin=ADMIN
        )
        with pytest.raises(RetailerRequestError, match="request_conflict"):
            await service.enqueue(
                "validate_published", True, ["retailer"], "retry", admin=ADMIN
            )
        await session.rollback()
        run_id, _ = await service.enqueue("discover", True, None, "before-pause")
        await service.configure(ADMIN, "retailer", False, [PAGE.id])
        assert [row["action"] for row in audit.rows] == [
            "admin.retailer_imports.configure",
            "admin.retailer_imports.enqueue",
            "admin.retailer_imports.configure",
        ]
        assert (
            await session.scalar(select(func.count()).select_from(RetailerImportRun))
            == 2
        )
        await session.rollback()
        # The operator's grant is absent at execution time.
        denied = await service.claim()
        assert denied is not None and denied.terminal_status == "failed"
        assert (await service.store.get(first[0])).reason == "authorization_revoked"
        await session.rollback()
        claim = await service.claim()
        assert claim is not None and claim.id == run_id

        async def forbidden_fetch(*args):
            pytest.fail("a paused retailer must not be fetched")

        assert (
            await RetailerWorker(service, collect=forbidden_fetch).process(claim)
            == "succeeded"
        )
        assert (await service.store.get(claim.id)).results["retailer"][
            "status"
        ] == "skipped"


async def test_discover_dry_run_replay_and_published_validation(sessions):
    async with sessions() as session, sessions() as competing:
        service = RetailerRunService(session, FakeAuditor(), clock=lambda: NOW)
        other = RetailerRunService(competing, clock=lambda: NOW)
        await service.configure(ADMIN, "retailer", True, [PAGE.id])
        worker = RetailerWorker(service, collect=collect)
        for dry, request_id in [
            (True, "preview"),
            (False, "import"),
            (False, "replay"),
        ]:
            run_id, _ = await service.enqueue("discover", dry, None, request_id)
            claim = await service.claim()
            assert claim is not None and claim.id == run_id
            assert await other.claim() is None
            assert await worker.process(claim) == "succeeded"
            offers = list(await session.scalars(select(Offer)))
            if dry:
                assert offers == []
            else:
                assert len(offers) == 1 and offers[0].status == OfferStatus.DRAFT
            await session.rollback()
        offer = await session.scalar(select(Offer))
        offer.status = OfferStatus.PUBLISHED
        offer.last_verified_at = NOW
        await session.commit()

        async def missing(retailer_id, page_id):
            return CollectedPage(retailer_id, page_id, PAGE.url, NOW, PageEvidence())

        async def confirmed_end(retailer_id, page_id):
            return CollectedPage(
                retailer_id,
                page_id,
                PAGE.url,
                NOW,
                PageEvidence(
                    validations=(
                        ValidationEvidence("ended", ITEM.source_key, ITEM.source_url),
                    )
                ),
            )

        for run_key, dry, fetch, expected in [
            ("missing", False, missing, OfferStatus.PUBLISHED),
            ("preview-end", True, confirmed_end, OfferStatus.PUBLISHED),
            ("confirmed-end", False, confirmed_end, OfferStatus.EXPIRED),
        ]:
            await service.enqueue("validate_published", dry, None, run_key)
            claim = await service.claim()
            assert claim is not None
            assert (
                await RetailerWorker(service, collect=fetch).process(claim)
                == "succeeded"
            )
            await session.refresh(offer)
            assert offer.status == expected
            await session.rollback()


async def test_lost_claim_cannot_apply_after_recovery(sessions):
    now = NOW
    entered = asyncio.Event()
    release = asyncio.Event()

    async def delayed(*args):
        entered.set()
        await release.wait()
        return replace(await collect(*args), observed_at=now)

    async with sessions() as session, sessions() as other_session:
        service = RetailerRunService(session, FakeAuditor(), clock=lambda: now)
        other = RetailerRunService(other_session, clock=lambda: now)
        await service.configure(ADMIN, "retailer", True, [PAGE.id])
        await service.enqueue("discover", False, None, "recovery")
        claim = await service.claim()
        assert claim is not None
        async with asyncio.timeout(6), asyncio.TaskGroup() as group:
            running = group.create_task(
                RetailerWorker(service, collect=delayed).process(claim)
            )
            await entered.wait()
            now += LEASE + timedelta(seconds=1)
            recovered = await other.claim()
            assert (
                recovered is not None
                and recovered.id == claim.id
                and recovered.attempt == 2
            )
            release.set()
        assert running.result() is None
        assert await session.scalar(select(func.count()).select_from(Offer)) == 0


async def test_pause_during_collection_discards_evidence_and_stops_later_pages(
    sessions, monkeypatch
):
    other = SourcePage("second", "Second page", "https://retailer.example/second")
    monkeypatch.setitem(
        RETAILERS,
        "retailer",
        RetailerSource("retailer", "Fixture", {PAGE.id: PAGE, other.id: other}),
    )
    async with sessions() as session, sessions() as admin_session:
        service = RetailerRunService(session, FakeAuditor(), clock=lambda: NOW)
        admin = RetailerRunService(admin_session, FakeAuditor(), clock=lambda: NOW)
        await admin.configure(ADMIN, "retailer", True, [PAGE.id, other.id])
        await service.enqueue("discover", False, None, "in-flight-pause")

        async def pause_after_fetch(retailer_id, page_id):
            assert page_id == PAGE.id
            await admin.configure(ADMIN, "retailer", False, [PAGE.id, other.id])
            return await collect(retailer_id, page_id)

        claim = await service.claim()
        assert claim is not None
        assert (
            await RetailerWorker(service, collect=pause_after_fetch).process(claim)
            == "succeeded"
        )
        result = (await service.store.get(claim.id)).results["retailer"]
        assert (result["status"], result["reason"]) == (
            "skipped",
            "retailer_setting_changed",
        )
        assert await session.scalar(select(func.count()).select_from(Offer)) == 0


async def test_validation_gives_unvisited_page_a_turn_after_timeout(
    sessions, monkeypatch
):
    other = SourcePage("second", "Second page", "https://retailer.example/second")
    monkeypatch.setitem(
        RETAILERS,
        "retailer",
        RetailerSource("retailer", "Fixture", {PAGE.id: PAGE, other.id: other}),
    )
    monkeypatch.setitem(
        APPROVED_MAPPINGS,
        ("retailer", other.id),
        APPROVED_MAPPINGS["retailer", PAGE.id],
    )
    other_item = replace(ITEM, source_key="voucher-2", source_url=other.url)

    async def discover(retailer_id, page_id):
        if page_id == PAGE.id:
            return await collect(retailer_id, page_id)
        return CollectedPage(
            retailer_id, page_id, other.url, NOW, PageEvidence(candidates=(other_item,))
        )

    visited = []

    async def validate(retailer_id, page_id):
        visited.append(page_id)
        if page_id == PAGE.id:
            raise TimeoutError
        return CollectedPage(
            retailer_id,
            page_id,
            other.url,
            NOW,
            PageEvidence(
                validations=(
                    ValidationEvidence(
                        "active",
                        other_item.source_key,
                        other_item.source_url,
                        other_item,
                    ),
                )
            ),
        )

    async with sessions() as session:
        service = RetailerRunService(session, FakeAuditor(), clock=lambda: NOW)
        await service.configure(ADMIN, "retailer", True, [PAGE.id, other.id])
        await service.enqueue("discover", False, None, "two-page-import")
        claim = await service.claim()
        assert claim is not None
        assert (
            await RetailerWorker(service, collect=discover).process(claim)
            == "succeeded"
        )
        await session.execute(
            update(Offer).values(status=OfferStatus.PUBLISHED, last_verified_at=NOW)
        )
        await session.commit()

        for key, dry in (
            ("timeout-preview", True),
            ("timeout-write", False),
            ("rotated-write", False),
        ):
            await service.enqueue("validate_published", dry, None, key)
            claim = await service.claim()
            assert claim is not None
            assert await RetailerWorker(service, collect=validate).process(claim) == (
                "partial" if key == "rotated-write" else "failed"
            )
            run = await service.store.get(claim.id)
            counts = run.results["retailer"]["counts"]
            assert counts["not_checked"] == (0 if key == "rotated-write" else 1)
            assert counts["active"] == (1 if key == "rotated-write" else 0)
            await session.rollback()
        assert visited == [PAGE.id, PAGE.id, other.id, PAGE.id]
