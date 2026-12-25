"""Fail-closed auto-publication for source-owned Awin drafts."""

from dataclasses import dataclass
from urllib.parse import parse_qsl, urlsplit

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.affiliate_hosts import destination_allowed
from app.models.platform.offer import CommercialBasis, OfferStatus, OfferType
from app.models.platform.product import ProductStatus
from app.repositories.admin_categories import AdminCategoryRepository
from app.repositories.admin_merchants import AdminMerchantRepository
from app.repositories.admin_offers import AffiliateLinkRecord, OfferRecord
from app.repositories.awin_import import IMPORT_CATEGORY_SLUG, AwinImportRepository
from app.repositories.awin_sync import AwinSyncRepository
from app.repositories.products import ProductRecord, ProductRepository
from app.services.admin_catalogue_common import Clock, utc_now
from app.services.awin_offer_import import SystemAuditor
from app.services.awin_products import Product
from app.services.awin_promotions import Promotion, source_hash
from app.services.awin_tracking import DEEP_LINK_NAMES, tracking_problem
from app.services.offer_lifecycle import (
    OfferAction,
    PublishFacts,
    next_status,
    publish_blockers,
)

APPROVALS_KEY = "awin_sync.publication_approvals"
SYSTEM_ACTOR = "app.services.awin_sync"


@dataclass(frozen=True)
class Approval:
    merchant_id: str
    merchant_host: str
    category_id: str
    product_category: str | None
    voucher_source_hash: str | None


def approval_for(
    value: object, advertiser_id: str, *, promotion_id: int | None = None
) -> Approval | None:
    if not isinstance(value, dict):
        return None
    mapping = value.get(advertiser_id)
    if not isinstance(mapping, dict) or mapping.get("uk_programme") is not True:
        return None
    merchant, category = mapping.get("merchant_id"), mapping.get("category_id")
    host = mapping.get("merchant_host")
    if (
        not isinstance(merchant, str)
        or not merchant
        or not isinstance(host, str)
        or not host
        or not isinstance(category, str)
        or not category
    ):
        return None
    products = mapping.get("product_category")
    vouchers = mapping.get("code_free_vouchers")
    digest = vouchers.get(str(promotion_id)) if isinstance(vouchers, dict) else None
    return Approval(
        merchant,
        host.lower().removeprefix("www."),
        category,
        products if isinstance(products, str) else None,
        digest if isinstance(digest, str) else None,
    )


def _host(url: str) -> str:
    return (urlsplit(url).hostname or "").removeprefix("www.")


def voucher_approval_hash(promotion: Promotion) -> str:
    scope = "uk" if promotion.explicit_uk else "unconfirmed"
    return f"v1:{scope}:{source_hash(promotion)}"


def owned_destination(
    tracking: str,
    source: str | None,
    website: str | None,
    *,
    publisher_id: int,
    advertiser_id: int,
) -> bool:
    return bool(
        source
        and website
        and _host(source)
        and _host(source) == _host(website)
        and destination_allowed(
            "awin", _host(tracking), merchant_website=None, allow_sample=False
        )
        and tracking_problem(
            tracking,
            publisher_id=publisher_id,
            advertiser_id=advertiser_id,
            source_url=source,
        )
        is None
        and any(
            name in DEEP_LINK_NAMES and value == source
            for name, value in parse_qsl(urlsplit(tracking).query, strict_parsing=True)
        )
    )


def product_display_ready(product: Product, approval: Approval) -> bool:
    return bool(
        product.locale.endswith("_GB")
        and product.price_minor is not None
        and product.price_minor > 0
        and product.currency == "GBP"
        and product.availability == "IN_STOCK"
        and product.condition == "NEW"
        and product.description
        and product.image_url
        and approval.product_category
        and product.google_product_category == approval.product_category
    )


class AwinPublicationPolicy:
    def __init__(
        self,
        session: AsyncSession,
        auditor: SystemAuditor,
        publisher_id: int,
        clock: Clock = utc_now,
    ) -> None:
        self.state = AwinSyncRepository(session)
        self.offers = AwinImportRepository(session)
        self.products = ProductRepository(session)
        self.categories = AdminCategoryRepository(session)
        self.merchants = AdminMerchantRepository(session)
        self.auditor, self.publisher_id, self.clock = auditor, publisher_id, clock

    async def _website(self, advertiser: str, approval: Approval) -> str | None:
        if (
            await self.offers.find_merchant_id("awin", advertiser)
            != approval.merchant_id
        ):
            return None
        category = await self.categories.get(approval.category_id, lock=True)
        if (
            category is None
            or not category.enabled
            or category.slug == IMPORT_CATEGORY_SLUG
        ):
            return None
        merchant = await self.merchants.get(approval.merchant_id, lock=True)
        if merchant is None or not merchant.active or not merchant.website:
            return None
        if (
            urlsplit(merchant.website).scheme != "https"
            or _host(merchant.website) != approval.merchant_host
        ):
            return None
        return merchant.website

    async def publish_offer(
        self, promotion: Promotion, offer: OfferRecord, link: AffiliateLinkRecord
    ) -> str:
        now = self.clock()
        if (
            offer.status is not OfferStatus.DRAFT
            or promotion.kind != "voucher"
            or promotion.has_voucher_code
            or offer.offer_type is not OfferType.VOUCHER
            or offer.commercial_basis is not CommercialBasis.AFFILIATE
            or not promotion.terms
            or not promotion.description
            or promotion.start_at is None
            or promotion.end_at is None
            or not promotion.start_at <= now < promotion.end_at
            or not promotion.explicit_uk
        ):
            return "offer_evidence_missing"
        advertiser = str(promotion.advertiser_id)
        approved = approval_for(
            await self.state.setting(APPROVALS_KEY, lock=True),
            advertiser,
            promotion_id=promotion.promotion_id,
        )
        # A reviewed exact source snapshot attests the terms are sufficient and no code is needed.
        if not approved or approved.voucher_source_hash != voucher_approval_hash(
            promotion
        ):
            return "mapping_not_approved"
        if (
            offer.merchant_id != approved.merchant_id
            or offer.last_verified_at is not None
        ):
            return "offer_review_required"
        if await self.state.was_offer_published(offer.id):
            return "offer_review_required"
        website = await self._website(advertiser, approved)
        if (
            not link.active
            or link.provider != "awin"
            or link.destination_url != promotion.tracking_url
            or not owned_destination(
                link.destination_url,
                offer.source_url,
                website,
                publisher_id=self.publisher_id,
                advertiser_id=promotion.advertiser_id,
            )
        ):
            return "destination_not_approved"
        facts = PublishFacts(
            category_enabled=True,
            merchant_active=True,
            active_links=1,
            active_affiliate_links=1,
            has_source_url=bool(offer.source_url),
            end_at=offer.end_at,
            last_verified_at=now,
        )
        if publish_blockers(facts, now):
            return "offer_review_required"
        status = next_status(offer.status, OfferAction.PUBLISH)
        await self.offers.update_offer(
            offer.id,
            {
                "category_id": approved.category_id,
                "status": status,
                "last_verified_at": now,
            },
        )
        await self._audit("offers", offer.id, OfferStatus.DRAFT.value, status.value)
        return "published"

    async def publish_product(self, product: Product, record: ProductRecord) -> str:
        if (
            record.status is not ProductStatus.DRAFT
            or len(product.advertiser_ids) != 1
            or product.tracking_url is None
            or product.join_url is not None
        ):
            return "product_evidence_missing"
        advertiser = product.advertiser_ids[0]
        approved = approval_for(
            await self.state.setting(APPROVALS_KEY, lock=True), advertiser
        )
        if not approved:
            return "mapping_not_approved"
        if not product_display_ready(product, approved):
            return "product_evidence_missing"
        website = await self._website(advertiser, approved)
        if record.tracking_url != product.tracking_url or not owned_destination(
            product.tracking_url,
            product.source_url,
            website,
            publisher_id=self.publisher_id,
            advertiser_id=int(advertiser),
        ):
            return "destination_not_approved"
        await self.products.update(record.id, {"status": ProductStatus.PUBLISHED})
        await self._audit(
            "products",
            record.id,
            ProductStatus.DRAFT.value,
            ProductStatus.PUBLISHED.value,
        )
        return "published"

    async def _audit(self, name: str, item_id: str, before: str, after: str) -> None:
        await self.auditor.record_system_action(
            SYSTEM_ACTOR,
            action=f"admin.{name}.publish",
            resource="offers" if name == "offers" else "catalogue_products",
            resource_id=item_id,
            before={"status": before},
            after={"status": after},
            details={
                "reason": "awin_source_validated",
                "verification_method": "source_validation",
            },
        )
