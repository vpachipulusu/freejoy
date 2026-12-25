from dataclasses import replace
from datetime import UTC, date, datetime
from unittest.mock import MagicMock

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.platform.offer import CommercialBasis, Offer, OfferStatus, OfferType
from app.models.platform.product_launch import LaunchStage, LaunchStatus, ProductLaunch
from app.services.retailer_catalogue import (
    APPROVED_MAPPINGS,
    ApprovedMapping,
    CatalogueService,
    LaunchEvidence,
    OfferEvidence,
    ValidationEvidence,
    apply_discovery,
    apply_validation,
    make_snapshot,
    snapshot_validation,
)

NOW = datetime(2026, 8, 5, tzinfo=UTC)
URL = "https://shop.example/free-sample"
ITEM = OfferEvidence("sample-1", URL, "Sample", "A free sample", OfferType.FREE_SAMPLE)
MAPPING = ApprovedMapping("merchant", CommercialBasis.EDITORIAL, "category")


class Store:
    def __init__(self):
        self.provenance = {}
        self.targets = {}
        self.matches = []

    async def find_provenance(self, retailer_id, adapter_key, source_key):
        return self.provenance.get((retailer_id, adapter_key, source_key))

    async def get_provenance(self, provenance_id, *, lock=False):
        return next(
            (row for row in self.provenance.values() if row.id == provenance_id), None
        )

    async def find_matches(self, merchant_id, urls):
        return self.matches

    async def get_target(self, row, *, lock=False):
        return self.targets.get(row.offer_id or row.launch_id)

    async def lock_match(self, target):
        return None

    async def content_token(self, target):
        return str((target.title, target.status, target.updated_at))

    async def valid_references(self, merchant_id, category_id):
        return True

    async def insert_target(self, target):
        self.targets[target.id] = target

    async def insert_provenance(self, row):
        self.provenance[row.retailer_id, row.adapter_key, row.source_key] = row


class Auditor:
    def __init__(self):
        self.entries = []

    async def record_system_action(self, source, **entry):
        self.entries.append(entry)


def approved():
    store, auditor = Store(), Auditor()
    return (
        store,
        auditor,
        CatalogueService(store, auditor, {("shop", "adapter"): MAPPING}),
    )


async def discover(service, *, dry_run=False):
    return await service.apply_discovery(
        "shop", "adapter", [ITEM], dry_run=dry_run, now=NOW
    )


async def draft(store, service):
    assert (await discover(service)).created == 1
    row = next(iter(store.provenance.values()))
    return row, store.targets[row.offer_id]


async def test_persisted_draft_and_validation_use_real_catalogue_adapter(monkeypatch):
    monkeypatch.setitem(APPROVED_MAPPINGS, ("shop", "adapter"), MAPPING)
    session = MagicMock(spec=AsyncSession)
    session.scalar.side_effect = [True, None]
    session.execute.return_value = []
    result = await apply_discovery(
        session, "setting", "adapter", [ITEM], registry_id="shop", now=NOW
    )
    assert result.created == 1
    offer, provenance = [call.args[0] for call in session.add.call_args_list]
    assert offer.status == OfferStatus.DRAFT and provenance.offer_id == offer.id
    assert provenance.retailer_id == "setting"

    offer.status = OfferStatus.PUBLISHED
    session.scalars.return_value = [provenance]
    session.scalar.side_effect = [offer]
    (snapshot,) = await snapshot_validation(session, "setting", after_id="previous")
    session.scalar.side_effect = [provenance, offer, provenance]
    result = await apply_validation(
        session,
        snapshot,
        ValidationEvidence("active", ITEM.source_key, ITEM.source_url, ITEM),
        now=NOW,
    )
    assert result.active == 1 and provenance.last_checked_at == NOW
    assert offer.status == OfferStatus.PUBLISHED


async def test_no_default_commercial_basis_and_dry_run_never_writes():
    store, auditor, service = approved()
    unapproved = CatalogueService(store, auditor)

    assert (await discover(unapproved)).skipped == 1
    assert (await discover(service, dry_run=True)).created == 1
    assert store.provenance == store.targets == {}


async def test_repeat_discovery_preserves_editor_copy():
    store, _, service = approved()
    row, offer = await draft(store, service)
    offer.title = "Editor wording"

    assert (await discover(service)).matched == 1
    assert row.managed and offer.status == OfferStatus.DRAFT
    assert offer.title == "Editor wording"


async def test_material_new_evidence_flags_existing_draft_without_overwriting_copy():
    store, _, service = approved()
    row, offer = await draft(store, service)
    updated = replace(ITEM, summary="Different commercial terms")

    result = await service.apply_discovery("shop", "adapter", [updated], now=NOW)

    assert result.changed == 1 and row.contradictory
    assert offer.summary == ITEM.summary


async def test_conflicting_identity_is_not_resolved_by_validation():
    store, auditor, service = approved()
    row, offer = await draft(store, service)
    offer.status = OfferStatus.PUBLISHED
    conflicted = replace(ITEM, title="Conflicting listing")
    assert (
        await service.apply_discovery("shop", "adapter", [ITEM, conflicted], now=NOW)
    ).ambiguous

    for observation in (
        ValidationEvidence("ended", ITEM.source_key, URL),
        ValidationEvidence("active", ITEM.source_key, URL, ITEM),
    ):
        snapshot = await make_snapshot(store, row, offer)
        await service.apply_validation(snapshot, observation, now=NOW)
        assert row.contradictory and offer.status == OfferStatus.PUBLISHED
    assert not auditor.entries


async def test_fragment_is_part_of_source_identity():
    store, _, service = approved()
    item = replace(ITEM, source_url=f"{URL}#first")
    assert (await service.apply_discovery("shop", "adapter", [item], now=NOW)).created
    row = next(iter(store.provenance.values()))
    offer = store.targets[row.offer_id]
    offer.status = OfferStatus.PUBLISHED
    snapshot = await make_snapshot(store, row, offer)

    result = await service.apply_validation(
        snapshot, ValidationEvidence("ended", ITEM.source_key, f"{URL}#second"), now=NOW
    )

    assert offer.source_url == f"{URL}#first"
    assert result.inconclusive == 1 and offer.status == OfferStatus.PUBLISHED


async def test_launch_uses_explicit_release_evidence_and_never_publishes():
    store, _, service = approved()
    item = LaunchEvidence(
        "launch-1",
        "https://shop.example/new-product",
        "New product",
        "Announced for August",
        LaunchStage.COMING_SOON,
        date(2026, 8, 20),
    )

    assert (
        await service.apply_discovery("shop", "adapter", [item], now=NOW)
    ).created == 1
    row = next(iter(store.provenance.values()))
    launch = store.targets[row.launch_id]
    assert isinstance(launch, ProductLaunch)
    assert launch.launch_date == item.launch_date
    assert launch.status == LaunchStatus.DRAFT
    assert launch.category_id == "category"
    assert row.offer_id is None


async def test_launch_without_approved_category_is_skipped():
    store, auditor, _ = approved()
    service = CatalogueService(
        store,
        auditor,
        {
            ("shop", "adapter"): ApprovedMapping(
                "merchant", CommercialBasis.EDITORIAL, None
            )
        },
    )
    item = LaunchEvidence(
        "launch-uncategorised",
        "https://shop.example/new-product",
        "Uncategorised launch",
        "Announced for August",
        LaunchStage.COMING_SOON,
        date(2026, 8, 20),
    )

    result = await service.apply_discovery("shop", "adapter", [item], now=NOW)

    assert result.skipped == 1
    assert store.targets == {}
    assert store.provenance == {}


@pytest.mark.parametrize("count,outcome", [(1, "matched"), (2, "ambiguous")])
async def test_exact_cross_source_reconciliation_never_takes_ownership(count, outcome):
    store, _, service = approved()
    store.matches = [
        Offer(
            id=f"other{i}", source_url=URL, title=ITEM.title, offer_type=ITEM.offer_type
        )
        for i in range(count)
    ]

    result = await discover(service)

    assert getattr(result, outcome) == 1
    assert store.targets == {}
    row = next(iter(store.provenance.values()))
    assert not row.managed
    assert row.offer_id == ("other0" if count == 1 else None)


async def test_match_changed_by_editor_while_locking_is_not_attached():
    store, _, service = approved()
    store.matches = [
        Offer(id="other", source_url=URL, title=ITEM.title, offer_type=ITEM.offer_type)
    ]

    async def lock_and_edit(target):
        store.matches = []

    store.lock_match = lock_and_edit

    assert (await discover(service)).stale == 1
    assert store.provenance == store.targets == {}


async def test_same_url_with_incompatible_offer_type_is_ambiguous():
    store, _, service = approved()
    store.matches = [
        Offer(
            id="voucher", source_url=URL, title=ITEM.title, offer_type=OfferType.VOUCHER
        )
    ]

    assert (await discover(service)).ambiguous == 1
    row = next(iter(store.provenance.values()))
    assert row.needs_review and row.offer_id is None


async def test_return_of_prior_evidence_does_not_clear_an_unreviewed_contradiction():
    store, _, service = approved()
    row, _ = await draft(store, service)
    await service.apply_discovery(
        "shop", "adapter", [replace(ITEM, title="New title")], now=NOW
    )

    result = await discover(service)

    assert result.flagged == 1
    assert row.contradictory and row.needs_review


async def test_repeated_inconclusive_and_contradiction_do_not_expire():
    store, auditor, service = approved()
    row, offer = await draft(store, service)
    offer.status = OfferStatus.PUBLISHED

    for _ in range(3):
        snapshot = await make_snapshot(store, row, offer)
        assert (
            await service.apply_validation(
                snapshot,
                ValidationEvidence("inconclusive", ITEM.source_key, URL),
                now=NOW,
            )
        ).inconclusive == 1
    assert row.needs_review and offer.status == OfferStatus.PUBLISHED
    assert not auditor.entries

    snapshot = await make_snapshot(store, row, offer)
    result = await service.apply_validation(
        snapshot, ValidationEvidence("active", ITEM.source_key, URL, ITEM), now=NOW
    )
    assert result.active == 1 and not row.needs_review


async def test_exact_ended_evidence_uses_lifecycle_and_system_audit():
    store, auditor, service = approved()
    row, offer = await draft(store, service)
    offer.status = OfferStatus.PUBLISHED
    snapshot = await make_snapshot(store, row, offer)
    ended = ValidationEvidence("ended", ITEM.source_key, URL)

    result = await service.apply_validation(snapshot, ended, now=NOW)

    assert result.expired == 1 and offer.status == OfferStatus.EXPIRED
    assert len(auditor.entries) == 1
    assert auditor.entries[0]["action"] == "admin.offers.expire"


async def test_preexisting_editor_terms_change_prevents_automated_expiry():
    store, auditor, service = approved()
    row, offer = await draft(store, service)
    offer.status = OfferStatus.PUBLISHED
    offer.eligibility = "Different audience and terms"
    snapshot = await make_snapshot(store, row, offer)

    result = await service.apply_validation(
        snapshot, ValidationEvidence("ended", ITEM.source_key, URL), now=NOW
    )

    assert result.flagged == 1 and result.expired == 0
    assert offer.status == OfferStatus.PUBLISHED
    assert not auditor.entries


async def test_stale_editor_snapshot_cannot_expire():
    store, auditor, service = approved()
    row, offer = await draft(store, service)
    offer.status = OfferStatus.PUBLISHED
    snapshot = await make_snapshot(store, row, offer)
    offer.title = "A newer editor change"

    result = await service.apply_validation(
        snapshot, ValidationEvidence("ended", ITEM.source_key, URL), now=NOW
    )

    assert result.stale == 1 and offer.status == OfferStatus.PUBLISHED
    assert not auditor.entries


async def test_ended_evidence_for_different_source_cannot_expire():
    store, auditor, service = approved()
    row, offer = await draft(store, service)
    offer.status = OfferStatus.PUBLISHED
    snapshot = await make_snapshot(store, row, offer)

    result = await service.apply_validation(
        snapshot, ValidationEvidence("ended", "some-other-source", URL), now=NOW
    )

    assert result.inconclusive == 1 and offer.status == OfferStatus.PUBLISHED
    assert not auditor.entries
