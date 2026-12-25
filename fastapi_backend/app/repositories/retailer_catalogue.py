import hashlib
import json
from collections.abc import Collection

from sqlalchemy import ColumnElement, exists, literal, or_, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.platform.affiliate_link import AffiliateLink
from app.models.platform.category import Category
from app.models.platform.merchant import Merchant
from app.models.platform.offer import Offer, OfferStatus
from app.models.platform.product_launch import ProductLaunch
from app.models.platform.retailer_provenance import RetailerProvenance

type CatalogueTarget = Offer | ProductLaunch


class RetailerCatalogueRepository:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def find_provenance(
        self, retailer_id: str, adapter_key: str, source_key: str
    ) -> RetailerProvenance | None:
        return await self.session.scalar(
            select(RetailerProvenance).where(
                RetailerProvenance.retailer_id == retailer_id,
                RetailerProvenance.adapter_key == adapter_key,
                RetailerProvenance.source_key == source_key,
            )
        )

    async def get_provenance(
        self, provenance_id: str, *, lock: bool = False
    ) -> RetailerProvenance | None:
        stmt = select(RetailerProvenance).where(RetailerProvenance.id == provenance_id)
        if lock:
            stmt = stmt.with_for_update().execution_options(populate_existing=True)
        return await self.session.scalar(stmt)

    async def validation_rows(
        self, retailer_id: str, after_id: str | None, limit: int
    ) -> list[RetailerProvenance]:
        stmt = (
            select(RetailerProvenance)
            .join(Offer, Offer.id == RetailerProvenance.offer_id)
            .where(
                RetailerProvenance.retailer_id == retailer_id,
                RetailerProvenance.managed.is_(True),
                Offer.status == OfferStatus.PUBLISHED,
            )
            .order_by(RetailerProvenance.id)
            .limit(limit)
        )
        if after_id is not None:
            stmt = stmt.where(RetailerProvenance.id > after_id)
        return list(await self.session.scalars(stmt))

    async def find_matches(
        self, merchant_id: str, urls: Collection[str]
    ) -> list[CatalogueTarget]:
        direct_link = exists().where(
            AffiliateLink.offer_id == Offer.id,
            AffiliateLink.provider == "direct",
            AffiliateLink.active.is_(True),
            AffiliateLink.destination_url.in_(urls),
        )
        matching = (
            union_all(
                select(Offer.id.label("id"), literal("offer").label("kind")).where(
                    Offer.merchant_id == merchant_id,
                    or_(Offer.source_url.in_(urls), direct_link),
                ),
                select(ProductLaunch.id, literal("launch")).where(
                    ProductLaunch.merchant_id == merchant_id,
                    ProductLaunch.cta_url.in_(urls),
                ),
            )
            .limit(2)
            .subquery()
        )
        found = await self.session.execute(
            select(Offer, ProductLaunch)
            .select_from(matching)
            .outerjoin(
                Offer, (Offer.id == matching.c.id) & (matching.c.kind == "offer")
            )
            .outerjoin(
                ProductLaunch,
                (ProductLaunch.id == matching.c.id) & (matching.c.kind == "launch"),
            )
        )
        return [offer if offer is not None else launch for offer, launch in found]

    async def lock_match(self, target: CatalogueTarget) -> None:
        model = Offer if isinstance(target, Offer) else ProductLaunch
        await self.session.scalar(
            select(model.id)
            .where(
                model.id == target.id,
            )
            .with_for_update()
        )

    async def get_target(
        self, row: RetailerProvenance, *, lock: bool = False
    ) -> CatalogueTarget | None:
        if row.offer_id is not None:
            stmt = select(Offer).where(Offer.id == row.offer_id)
            if lock:
                stmt = stmt.with_for_update().execution_options(populate_existing=True)
            return await self.session.scalar(stmt)
        if row.launch_id is not None:
            launch_stmt = select(ProductLaunch).where(ProductLaunch.id == row.launch_id)
            if lock:
                launch_stmt = launch_stmt.with_for_update().execution_options(
                    populate_existing=True
                )
            return await self.session.scalar(launch_stmt)
        return None

    async def content_token(self, target: CatalogueTarget) -> str:
        # Offer link edits also take the offer lock but need not touch its updated_at.
        columns = [
            (column.key, getattr(target, column.key))
            for column in target.__table__.columns
        ]
        links = []
        if isinstance(target, Offer):
            link_rows = await self.session.execute(
                select(
                    AffiliateLink.id,
                    AffiliateLink.provider,
                    AffiliateLink.destination_url,
                    AffiliateLink.tracking_id,
                    AffiliateLink.active,
                    AffiliateLink.updated_at,
                )
                .where(AffiliateLink.offer_id == target.id)
                .order_by(AffiliateLink.id)
            )
            links = [tuple(row) for row in link_rows]
        payload = json.dumps(
            [columns, links], separators=(",", ":"), sort_keys=True, default=str
        )
        return hashlib.sha256(payload.encode()).hexdigest()

    async def valid_references(self, merchant_id: str, category_id: str | None) -> bool:
        merchant = exists().where(Merchant.id == merchant_id, Merchant.active.is_(True))
        stmt = select(merchant)
        if category_id is not None:
            category = exists().where(
                Category.id == category_id, Category.enabled.is_(True)
            )
            stmt = select(merchant & category)
        return bool(await self.session.scalar(stmt))

    async def insert_target(self, target: CatalogueTarget) -> None:
        self.session.add(target)
        await self.session.flush()

    async def insert_provenance(self, row: RetailerProvenance) -> None:
        self.session.add(row)
        await self.session.flush()

    async def offer_has_contradiction(self, offer_id: str) -> bool:
        return await self._has_contradiction(RetailerProvenance.offer_id == offer_id)

    async def launch_has_contradiction(self, launch_id: str) -> bool:
        return await self._has_contradiction(RetailerProvenance.launch_id == launch_id)

    async def _has_contradiction(self, target: ColumnElement[bool]) -> bool:
        return bool(
            await self.session.scalar(
                select(
                    exists().where(
                        target,
                        RetailerProvenance.managed.is_(True),
                        RetailerProvenance.contradictory.is_(True),
                    )
                )
            )
        )
