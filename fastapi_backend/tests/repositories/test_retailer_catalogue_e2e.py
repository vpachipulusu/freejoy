from dataclasses import replace
from datetime import UTC, datetime

import pytest
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models.platform.audit_log import AuditLog
from app.models.platform.offer import CommercialBasis, Offer, OfferStatus, OfferType
from app.models.platform.retailer_provenance import RetailerProvenance
from app.models.platform.retailer_run import RetailerImportSetting
from app.repositories.audit import AuditRepository
from app.repositories.retailer_catalogue import RetailerCatalogueRepository
from app.services.audit import AuditService
from app.services.retailer_catalogue import (
    ApprovedMapping,
    CatalogueService,
    OfferEvidence,
    ValidationEvidence,
    apply_validation,
    snapshot_validation,
)
from tests import catalogue_e2e_support as support

pytestmark = support.requires_database
database_url, engine, client = support.database_url, support.engine, support.client
NOW = datetime(2026, 8, 5, tzinfo=UTC)
ITEM = OfferEvidence(
    "sample-1",
    "https://shop.example/free-sample",
    "Sample",
    "A free sample",
    OfferType.FREE_SAMPLE,
)


@pytest.fixture
async def world(engine, client):
    await support.seed_admin(engine, "editor", support.EDITOR)
    category, merchant = await support.create_references(
        client, support.as_user("editor")
    )
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions.begin() as session:
        await session.execute(text("TRUNCATE retailer_import_settings CASCADE"))
        setting = RetailerImportSetting(
            retailer_id="shop",
            enabled=True,
            page_ids=["page"],
            version=1,
        )
        session.add(setting)
        await session.flush()
        settings_id = setting.id
    return (
        sessions,
        settings_id,
        ApprovedMapping(merchant, CommercialBasis.EDITORIAL, category),
    )


def catalogue(session, mapping):
    return CatalogueService(
        RetailerCatalogueRepository(session),
        AuditService(AuditRepository(session)),
        {("shop", "page"): mapping},
    )


async def test_reconcile_existing_exact_match_without_taking_ownership(world):
    sessions, settings_id, mapping = world
    alternate = replace(ITEM, source_key="alternate")
    async with sessions.begin() as session:
        service = catalogue(session, mapping)
        for item in (ITEM, alternate):
            await service.apply_discovery(
                settings_id, "page", [item], registry_id="shop", now=NOW
            )
        linked = list(await session.scalars(select(RetailerProvenance)))

    imported = {row.source_key: row for row in linked}
    assert imported[ITEM.source_key].offer_id == imported["alternate"].offer_id
    assert imported[ITEM.source_key].managed and not imported["alternate"].managed


async def publish_imported_offer(world):
    sessions, settings_id, mapping = world
    async with sessions.begin() as session:
        service = catalogue(session, mapping)
        await service.apply_discovery(
            settings_id, "page", [ITEM], registry_id="shop", now=NOW
        )
        offer_id = await session.scalar(select(RetailerProvenance.offer_id))
        await session.execute(
            update(Offer)
            .where(Offer.id == offer_id)
            .values(status=OfferStatus.PUBLISHED, last_verified_at=NOW)
        )
    return offer_id


async def test_published_snapshot_fences_editor_updates(world):
    sessions, settings_id, _ = world
    offer_id = await publish_imported_offer(world)
    async with sessions() as session:
        (snapshot,) = await snapshot_validation(session, settings_id)

    async with sessions.begin() as editor:
        await editor.execute(
            update(Offer).where(Offer.id == offer_id).values(title="Editor copy")
        )

    ended = ValidationEvidence("ended", ITEM.source_key, ITEM.source_url)
    async with sessions.begin() as session:
        assert (await apply_validation(session, snapshot, ended, now=NOW)).stale == 1
        (fresh,) = await snapshot_validation(session, settings_id)
        result = await apply_validation(session, fresh, ended, now=NOW)
        assert result.changed == result.flagged == 1
        assert result.expired == 0

    async with sessions() as session:
        row = await session.get(Offer, offer_id)
        assert row.title == "Editor copy" and row.status == OfferStatus.PUBLISHED


async def test_unchanged_published_offer_expires_with_audit(world):
    sessions, settings_id, _ = world
    offer_id = await publish_imported_offer(world)
    ended = ValidationEvidence("ended", ITEM.source_key, ITEM.source_url)
    async with sessions.begin() as session:
        (snapshot,) = await snapshot_validation(session, settings_id)
        assert (await apply_validation(session, snapshot, ended, now=NOW)).expired == 1

    async with sessions() as session:
        row = await session.get(Offer, offer_id)
        assert row.status == OfferStatus.EXPIRED
        audit = await session.scalar(
            select(AuditLog).where(
                AuditLog.action == "admin.offers.expire",
                AuditLog.resource_id == offer_id,
            )
        )
        assert audit.metadata_["details"]["reason"] == "retailer_confirmed_ended"
