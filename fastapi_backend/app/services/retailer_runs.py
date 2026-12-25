from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.permissions import AdminContext, effective_permissions
from app.core.retailer_sources import RETAILERS
from app.models.platform.retailer_run import (
    RetailerImportRun,
    RetailerImportSetting,
    RetailerMode,
    RetailerRunStatus,
)
from app.repositories.admin import AdminRepository
from app.repositories.audit import AuditRepository
from app.repositories.retailer_runs import RetailerRunRepository
from app.services.admin_catalogue_common import AuditRecorder
from app.services.audit import AuditService

SYSTEM_ACTOR = "system:retailer"
LEASE = timedelta(minutes=12)
MAX_ATTEMPTS = 2
MAX_OUTSTANDING = 12
MAX_RETAILERS = 12


class RetailerRequestError(Exception):
    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


@dataclass(frozen=True)
class Claim:
    id: str
    attempt: int
    retailer_ids: tuple[str, ...]
    mode: RetailerMode
    dry_run: bool
    terminal_status: RetailerRunStatus | None = None


def approved_selection(retailer_id: str, page_ids: list[str]) -> bool:
    source = RETAILERS.get(retailer_id)
    return source is not None and set(page_ids) <= source.pages.keys()


def result_status(statuses: list[str]) -> RetailerRunStatus:
    if not statuses or all(state in ("succeeded", "skipped") for state in statuses):
        return "succeeded"
    if any(state in ("succeeded", "partial") for state in statuses):
        return "partial"
    return "failed"


class RetailerRunService:
    def __init__(
        self,
        session: AsyncSession,
        auditor: AuditRecorder | None = None,
        *,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.session = session
        self.store = RetailerRunRepository(session)
        self.auditor = auditor
        self.clock = clock

    async def configure(
        self, admin: AdminContext, retailer_id: str, enabled: bool, page_ids: list[str]
    ) -> RetailerImportSetting:
        if retailer_id not in RETAILERS:
            raise RetailerRequestError("retailer_unknown")
        if (
            len(set(page_ids)) != len(page_ids)
            or not approved_selection(retailer_id, page_ids)
            or (enabled and not page_ids)
        ):
            raise RetailerRequestError("invalid_pages")
        await self.store.serialize_requests()
        setting = await self.store.setting(retailer_id, lock=True)
        before = {
            "enabled": setting.enabled if setting else False,
            "page_ids": setting.page_ids if setting else [],
        }
        pages = sorted(page_ids)
        if setting is None:
            setting = RetailerImportSetting(
                retailer_id=retailer_id, enabled=enabled, page_ids=pages, version=1
            )
            self.session.add(setting)
        elif (setting.enabled, setting.page_ids) != (enabled, pages):
            setting.enabled = enabled
            setting.page_ids = pages
            setting.version += 1
            setting.validation_cursor = None
            setting.validation_next_page = None
        assert self.auditor is not None
        await self.auditor.record(
            admin,
            action="admin.retailer_imports.configure",
            resource="retailer_import_settings",
            resource_id=retailer_id,
            before=before,
            after={"enabled": enabled, "page_ids": pages},
        )
        await self.session.commit()
        return setting

    async def enqueue(
        self,
        mode: RetailerMode,
        dry_run: bool,
        retailer_ids: list[str] | None,
        request_key: str | None = None,
        *,
        admin: AdminContext | None = None,
    ) -> tuple[str, RetailerRunStatus]:
        actor = admin.user_id if admin else SYSTEM_ACTOR
        key = request_key or str(uuid4())
        if retailer_ids is not None and (
            not retailer_ids or len(set(retailer_ids)) != len(retailer_ids)
        ):
            raise RetailerRequestError("invalid_retailers")
        requested = sorted(retailer_ids) if retailer_ids is not None else None
        await self.store.serialize_requests()
        existing = await self.store.request(actor, key)
        if existing is not None:
            if (existing.mode, existing.dry_run, existing.requested_ids) != (
                mode,
                dry_run,
                requested,
            ):
                raise RetailerRequestError("request_conflict")
            result = existing.id, existing.status
            await self.session.commit()
            return result
        if await self.store.outstanding() >= MAX_OUTSTANDING:
            raise RetailerRequestError("queue_full")
        settings = await self.store.settings()
        enabled = {
            row.retailer_id
            for row in settings.values()
            if row.enabled
            and row.page_ids
            and approved_selection(row.retailer_id, row.page_ids)
        }
        if requested is not None and not set(requested) <= enabled:
            raise RetailerRequestError("retailer_not_enabled")
        targets = requested if requested is not None else sorted(enabled)
        if len(targets) > MAX_RETAILERS:
            raise RetailerRequestError("invalid_retailers")
        if not targets and admin is not None:
            raise RetailerRequestError("retailer_not_enabled")
        run = RetailerImportRun(
            requested_by=actor,
            request_key=key,
            mode=mode,
            dry_run=dry_run,
            retailer_ids=targets,
            requested_ids=requested,
            status="queued",
            results={},
            attempts=0,
        )
        self.session.add(run)
        await self.session.flush()
        details = {"mode": mode, "retailer_ids": targets, "dry_run": dry_run}
        if admin is not None:
            assert self.auditor is not None
            await self.auditor.record(
                admin,
                action="admin.retailer_imports.enqueue",
                resource="retailer_import_runs",
                resource_id=run.id,
                details=details,
            )
        else:
            await AuditService(AuditRepository(self.session)).record_system_action(
                "commands.sync_retailers",
                action="admin.retailer_imports.enqueue",
                resource="retailer_import_runs",
                resource_id=run.id,
                details=details,
            )
        result = run.id, run.status
        await self.session.commit()
        return result

    async def authorized(self, run: RetailerImportRun, *, lock: bool = False) -> bool:
        if run.requested_by == SYSTEM_ACTOR:
            return True
        grant = await AdminRepository(self.session).get_grant_by_user_id(
            run.requested_by, lock=lock
        )
        required = (
            {"offers.write"} if run.dry_run else {"offers.write", "offers.publish"}
        )
        return grant is not None and required <= effective_permissions(
            grant.role, grant.permissions
        )

    async def claim(self) -> Claim | None:
        now = self.clock()
        async with self.session.begin():
            run = await self.store.claim_candidate(now)
            if run is None:
                return None
            if run.attempts >= MAX_ATTEMPTS or not await self.authorized(run):
                run.status = "partial" if run.results else "failed"
                run.reason = (
                    "interrupted"
                    if run.attempts >= MAX_ATTEMPTS
                    else "authorization_revoked"
                )
                run.finished_at = now
                run.lease_until = None
                return Claim(
                    run.id, run.attempts, (), run.mode, run.dry_run, run.status
                )
            run.status = "running"
            run.attempts += 1
            run.started_at = run.started_at or now
            run.lease_until = now + LEASE
            return Claim(
                run.id, run.attempts, tuple(run.retailer_ids), run.mode, run.dry_run
            )
