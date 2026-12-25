"""Platform database models (ADR-004).

Importing this package registers every table on `Base.metadata`, which Alembic
autogenerate and the metadata test rely on.
"""

from app.models.platform.admin_user import AdminUser
from app.models.platform.affiliate_link import AffiliateLink
from app.models.platform.app_setting import AppSetting
from app.models.platform.audit_log import AuditLog
from app.models.platform.awin_run import AwinImportRun
from app.models.platform.catalogue_import import MerchantImport, OfferImport
from app.models.platform.category import Category
from app.models.platform.click_event import ClickEvent, UserAgentClass
from app.models.platform.email_subscriber import (
    AlertFrequency,
    EmailSubscriber,
    SubscriberStatus,
)
from app.models.platform.email_template import EmailTemplate
from app.models.platform.feature_flag import FeatureFlag
from app.models.platform.invitation import Invitation, InvitationStatus
from app.models.platform.membership import Membership, MembershipRole
from app.models.platform.merchant import Merchant
from app.models.platform.network_report import CommissionStatus, NetworkReportRow
from app.models.platform.offer import (
    CommercialBasis,
    Offer,
    OfferFreshness,
    OfferStatus,
    OfferType,
    PostageKind,
)
from app.models.platform.organization import Organization
from app.models.platform.partner_api_key import PartnerApiKey
from app.models.platform.partner_submission import PartnerSubmission
from app.models.platform.product import CatalogueProduct, ProductStatus
from app.models.platform.product_launch import (
    LaunchStage,
    LaunchStatus,
    ProductLaunch,
)
from app.models.platform.retailer_discovery_candidate import RetailerDiscoveryCandidate
from app.models.platform.retailer_provenance import RetailerProvenance
from app.models.platform.retailer_run import RetailerImportRun, RetailerImportSetting
from app.models.platform.seo_meta import SeoMeta
from app.models.platform.stripe_event import StripeEvent
from app.models.platform.url_redirect import UrlRedirect
from app.models.platform.user import LoginHistory, Notification, User, UserSettings

__all__ = [
    "AdminUser",
    "AffiliateLink",
    "AlertFrequency",
    "AppSetting",
    "AuditLog",
    "AwinImportRun",
    "CatalogueProduct",
    "Category",
    "ClickEvent",
    "CommercialBasis",
    "CommissionStatus",
    "EmailSubscriber",
    "EmailTemplate",
    "FeatureFlag",
    "Invitation",
    "InvitationStatus",
    "LaunchStage",
    "LaunchStatus",
    "LoginHistory",
    "Membership",
    "MembershipRole",
    "Merchant",
    "MerchantImport",
    "NetworkReportRow",
    "Notification",
    "Offer",
    "OfferFreshness",
    "OfferImport",
    "OfferStatus",
    "OfferType",
    "Organization",
    "PartnerApiKey",
    "PartnerSubmission",
    "PostageKind",
    "ProductLaunch",
    "ProductStatus",
    "RetailerDiscoveryCandidate",
    "RetailerImportRun",
    "RetailerImportSetting",
    "RetailerProvenance",
    "SeoMeta",
    "StripeEvent",
    "SubscriberStatus",
    "UrlRedirect",
    "User",
    "UserAgentClass",
    "UserSettings",
]
