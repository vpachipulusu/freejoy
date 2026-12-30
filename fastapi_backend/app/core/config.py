import ipaddress
import re
from typing import Annotated
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url

from app.core.env_file import settings_env_file
from app.core.totp import TotpCodec, TotpUnavailable

LOCAL_ENVIRONMENTS = frozenset({"local", "test"})
VERCEL_NON_PRODUCTION = frozenset({"preview", "development"})
EMAIL_PROVIDERS = frozenset({"", "brevo", "fake"})


def _is_public_https_origin(origin: str) -> bool:
    """True for an https origin whose host is not localhost, a ``.localhost`` name or a loopback or unspecified address."""
    try:
        site = urlsplit(origin)
        host = (site.hostname or "").lower()
    except ValueError:
        return False
    if site.scheme != "https" or not host:
        return False
    if host == "localhost" or host.endswith(".localhost"):
        return False
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return True
    return not (address.is_loopback or address.is_unspecified)


class Settings(BaseSettings):
    # Application
    APP_NAME: str = "GrabYourPerks API"
    APP_VERSION: str = "0.1.0"
    LOG_LEVEL: str = "INFO"

    # OpenAPI docs
    OPENAPI_URL: str = "/openapi.json"
    # Testing phase only (FREEJ-48, ADR-003): serve /docs, /redoc and the schema in production too.
    # Relaxes nothing else. Remove the variable at go-live.
    API_DOCS_ENABLED: bool = False

    # Partner API (ADR-013). Off by default: while false every path under /partner/v1 answers the
    # same 404 as an unknown path. Nothing is served there yet; this is the switch for later stories.
    # Blank means off; any other non-boolean value stops startup.
    PARTNER_API_ENABLED: bool = False
    # The restricted database role the partner surface connects as (ADR-013, ``commands/sql/partner_role.sql``).
    # Required when PARTNER_API_ENABLED is true, and it must not be the owner's DATABASE_URL; unused otherwise.
    PARTNER_DATABASE_URL: SecretStr | None = None

    # Database
    DATABASE_URL: str
    EXPIRE_ON_COMMIT: bool = False

    # Deployment environment. Defaults to "production" so a deployment that forgets
    # to set it gets the strict checks. Only "local" and "test" are relaxed.
    ENVIRONMENT: str = "production"
    # Set by Vercel itself (production, preview or development). When present it
    # wins: preview and development relax the rate limit guard, production is strict.
    VERCEL_ENV: str | None = None

    # Rate limiting (ADR-007). Optional only when ENVIRONMENT is local or test, where
    # unset means rate limiting is disabled. Any other environment must set both.
    UPSTASH_REDIS_REST_URL: str | None = None
    UPSTASH_REDIS_REST_TOKEN: SecretStr | None = None

    # Error reporting. Sentry is initialised only when SENTRY_DSN is set;
    # leave it unset locally and in tests. The release comes from Vercel.
    SENTRY_DSN: SecretStr | None = None
    VERCEL_GIT_COMMIT_SHA: str | None = None

    # ADR-003: separate server-only keys per environment; never NEXT_PUBLIC_*.
    BACKEND_INTERNAL_KEY: SecretStr | None = None
    BACKEND_INTERNAL_KEY_NEXT: SecretStr | None = None
    # GitHub Actions schedule controls. Manual workflow dispatches are independent of these flags.
    HOUSEKEEPING_AUTO_ENABLED: bool = False
    AWIN_SYNC_AUTO_ENABLED: bool = False
    # Dedicated read-only credential for GitHub Actions to query the schedule flags.
    JOB_SCHEDULES_API_KEY: SecretStr | None = None
    RATE_LIMIT_EMAIL_KEY: SecretStr | None = None
    FIREBASE_ADMIN_PROJECT_ID: str | None = None
    FIREBASE_ADMIN_CLIENT_EMAIL: str | None = None
    FIREBASE_ADMIN_PRIVATE_KEY: SecretStr | None = None
    # Tolerated clock drift (seconds) when verifying Firebase tokens and judging
    # re-authentication freshness. Out of range stops startup.
    FIREBASE_CLOCK_SKEW_SECONDS: Annotated[int, Field(ge=0, le=60)] = 10
    TOTP_ENCRYPTION_KEY: SecretStr | None = None
    # Name shown in the authenticator app next to the account (the brand, as on the website).
    TOTP_ISSUER: str = "GrabYourPerks"

    # Stripe Billing (optional module). Unset webhook secret means the webhook answers 503.
    STRIPE_WEBHOOK_SECRET: SecretStr | None = None
    STRIPE_PRICE_ID_PRO_MONTHLY: str | None = None
    STRIPE_PRICE_ID_PRO_YEARLY: str | None = None
    STRIPE_PRICE_ID_ENTERPRISE_MONTHLY: str | None = None
    STRIPE_PRICE_ID_ENTERPRISE_YEARLY: str | None = None

    # Organisation billing endpoints. Unset secret key means they answer 503.
    STRIPE_SECRET_KEY: SecretStr | None = None
    # Comma separated origins (scheme://host[:port]) that Checkout and the customer
    # portal may return to. Unset means every return URL is rejected.
    BILLING_RETURN_URL_ORIGINS: str = ""

    # Alerts email (ADR-012). Backend only. EMAIL_PROVIDER unset means nothing is ever sent.
    # "brevo" is the real provider; "fake" records messages and is refused outside local/test.
    EMAIL_PROVIDER: str = ""
    EMAIL_PROVIDER_API_KEY: SecretStr | None = None
    EMAIL_PROVIDER_LIST_ID: str = ""
    EMAIL_FROM: str = ""
    EMAIL_FROM_NAME: str = "GrabYourPerks"
    # Where the "fake" provider appends each message as a JSON line (local/test only).
    EMAIL_FAKE_OUTBOX: str = ""
    # Public origin of the website, used for the links in emails (no path).
    PUBLIC_SITE_URL: str = "http://localhost:3000"
    # HMAC secret for confirm and unsubscribe tokens. Required outside local/test.
    SUBSCRIBER_TOKEN_SECRET: SecretStr | None = None

    # Awin offers importer (docs/developer/backend-awin-import.md). Optional for the app; the
    # command refuses to run without both. The token is only ever sent in an Authorization header.
    AWIN_PUBLISHER_ID: Annotated[int, Field(gt=0)] | None = None
    AWIN_OAUTH_API_TOKEN: SecretStr | None = None
    AWIN_PRODUCT_LOCALE: str = "en_GB"
    AWIN_AUTO_PUBLISH: bool = False

    RETAILER_IMPORT_WORKER_ENABLED: bool = False
    RETAILER_IMPORT_DAILY_DRY_RUN: bool = True
    # Optional UK retailer candidate discovery. Search results are not fetched or imported.
    BRAVE_SEARCH_API_KEY: SecretStr | None = None

    model_config = SettingsConfigDict(
        env_file=settings_env_file(),
        env_file_encoding="utf-8",
        extra="ignore",
        # A validation error must not echo the input values (they include secrets).
        hide_input_in_errors=True,
    )

    @model_validator(mode="after")
    def require_rate_limit_config_outside_local(self) -> "Settings":
        configured = bool(self.UPSTASH_REDIS_REST_URL and self.UPSTASH_REDIS_REST_TOKEN)
        if self.VERCEL_ENV:
            relaxed = self.VERCEL_ENV in VERCEL_NON_PRODUCTION
        else:
            relaxed = self.ENVIRONMENT in LOCAL_ENVIRONMENTS
        if not configured and not relaxed:
            raise ValueError(
                "UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set "
                f"in production (ENVIRONMENT='{self.ENVIRONMENT}', "
                f"VERCEL_ENV='{self.VERCEL_ENV}'); rate limiting can only be disabled "
                "for local, test, Vercel preview and Vercel development"
            )
        return self

    @model_validator(mode="after")
    def validate_totp_config(self) -> "Settings":
        if self.TOTP_ENCRYPTION_KEY is not None:
            try:
                TotpCodec(self.TOTP_ENCRYPTION_KEY.get_secret_value())
            except TotpUnavailable:
                raise ValueError(
                    "TOTP_ENCRYPTION_KEY must be a valid Fernet key"
                ) from None
        return self

    @field_validator(
        "SUBSCRIBER_TOKEN_SECRET",
        "EMAIL_PROVIDER_API_KEY",
        "BRAVE_SEARCH_API_KEY",
        "JOB_SCHEDULES_API_KEY",
        mode="before",
    )
    @classmethod
    def blank_secret_is_unset(cls, value: object) -> object:
        """A blank value (``NAME=`` copied from .env.example) means "not set", never an empty secret."""
        return None if value == "" else value

    @field_validator("PARTNER_API_ENABLED", mode="before")
    @classmethod
    def blank_partner_switch_is_off(cls, value: object) -> object:
        """``PARTNER_API_ENABLED=`` (blank, as copied from .env.example) means the default, off.

        Any other value that is not a boolean still stops startup: a typo must not leave the
        surface in a state nobody chose.
        """
        return False if isinstance(value, str) and not value.strip() else value

    @field_validator("PARTNER_DATABASE_URL", mode="before")
    @classmethod
    def clean_partner_database_url(cls, value: object) -> object:
        """Blank (or only spaces) means unset; a stray space or newline around a pasted URL is dropped."""
        if not isinstance(value, str):
            return value
        return value.strip() or None

    @model_validator(mode="after")
    def validate_partner_database(self) -> "Settings":
        """The partner surface needs its own, restricted database role before it can be switched on."""
        if not self.PARTNER_API_ENABLED:
            return self
        url = self.PARTNER_DATABASE_URL
        if url is None:
            raise ValueError(
                "PARTNER_DATABASE_URL must be set when PARTNER_API_ENABLED is true"
            )
        # Compare the role, not the text: the owner URL with another driver prefix, a query string, a different
        # host spelling or the default port dropped is still the owner. The URLs are never put in the message.
        try:
            partner_user = make_url(url.get_secret_value()).username
            owner_user = make_url(self.DATABASE_URL).username
        except Exception:  # noqa: BLE001 - make_url errors can quote the URL
            raise ValueError(
                "PARTNER_DATABASE_URL is not a valid database URL"
            ) from None
        if not partner_user or partner_user == owner_user:
            raise ValueError(
                "PARTNER_DATABASE_URL must use the restricted partner role, not the role of DATABASE_URL"
            )
        # Every offer in a click report carries a link to its public page, built from PUBLIC_SITE_URL, which defaults
        # to http://localhost:3000. A production surface must not hand retailers that. The value is never quoted.
        if not self.relaxed_environment and not _is_public_https_origin(
            self.PUBLIC_SITE_URL
        ):
            raise ValueError(
                "PUBLIC_SITE_URL must be an https origin that is not localhost "
                "when PARTNER_API_ENABLED is true in production"
            )
        return self

    @field_validator("AWIN_PUBLISHER_ID", mode="before")
    @classmethod
    def blank_publisher_id_is_unset(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("AWIN_OAUTH_API_TOKEN", mode="before")
    @classmethod
    def clean_awin_token(cls, value: object) -> object:
        """Blank means unset; otherwise the token must be usable as a header value as it stands."""
        if not isinstance(value, str):
            return value
        token = value.strip()
        if not token:
            return None
        if not all("!" <= char <= "~" for char in token):  # printable ASCII, no spaces
            raise ValueError(
                "AWIN_OAUTH_API_TOKEN must be printable ASCII without whitespace"
            )
        return token

    @field_validator("AWIN_PRODUCT_LOCALE")
    @classmethod
    def validate_awin_product_locale(cls, value: str) -> str:
        if re.fullmatch(r"[a-z]{2}_[A-Z]{2}", value, re.ASCII) is None:
            raise ValueError("AWIN_PRODUCT_LOCALE must use language_REGION form")
        return value

    @model_validator(mode="after")
    def validate_email_config(self) -> "Settings":
        """Alerts email (ADR-012): a half-configured provider stops startup, not the first signup."""
        provider = self.EMAIL_PROVIDER
        if provider not in EMAIL_PROVIDERS:
            raise ValueError("EMAIL_PROVIDER must be unset, 'brevo' or 'fake'")
        relaxed = self.relaxed_environment
        site = urlsplit(self.PUBLIC_SITE_URL)
        if (
            site.scheme not in ("http", "https")
            or not site.netloc
            or site.path not in ("", "/")
            or site.query
            or site.fragment
        ):
            raise ValueError("PUBLIC_SITE_URL must be an origin such as https://host")
        secret = self.SUBSCRIBER_TOKEN_SECRET
        if secret is not None and len(secret.get_secret_value()) < 32:
            raise ValueError("SUBSCRIBER_TOKEN_SECRET must have at least 32 characters")
        if secret is None and not relaxed:
            raise ValueError("SUBSCRIBER_TOKEN_SECRET must be set in production")
        # ENVIRONMENT only: a Vercel preview must not be able to switch the fake provider on.
        if provider == "fake" and self.ENVIRONMENT not in LOCAL_ENVIRONMENTS:
            raise ValueError("EMAIL_PROVIDER=fake is only allowed in local and test")
        if provider == "brevo":
            if not (
                self.EMAIL_PROVIDER_API_KEY
                and self.EMAIL_FROM
                and self.EMAIL_PROVIDER_LIST_ID.isdigit()
            ):
                raise ValueError(
                    "EMAIL_PROVIDER=brevo requires EMAIL_PROVIDER_API_KEY, EMAIL_FROM "
                    "and a numeric EMAIL_PROVIDER_LIST_ID"
                )
            if site.scheme != "https" and not relaxed:
                raise ValueError("PUBLIC_SITE_URL must use https in production")
        return self

    @property
    def relaxed_environment(self) -> bool:
        """True for local/test (and Vercel preview/development), where checks relax."""
        if self.VERCEL_ENV:
            return self.VERCEL_ENV in VERCEL_NON_PRODUCTION
        return self.ENVIRONMENT in LOCAL_ENVIRONMENTS

    @model_validator(mode="after")
    def validate_auth_config(self) -> "Settings":
        for name in (
            "BACKEND_INTERNAL_KEY",
            "BACKEND_INTERNAL_KEY_NEXT",
            "JOB_SCHEDULES_API_KEY",
            "RATE_LIMIT_EMAIL_KEY",
        ):
            key = getattr(self, name)
            if key is not None and len(key.get_secret_value()) < 32:
                raise ValueError(f"{name} must have at least 32 characters")
        relaxed = (
            self.VERCEL_ENV in VERCEL_NON_PRODUCTION
            if self.VERCEL_ENV
            else self.ENVIRONMENT in LOCAL_ENVIRONMENTS
        )
        required = (
            "BACKEND_INTERNAL_KEY",
            "RATE_LIMIT_EMAIL_KEY",
            "FIREBASE_ADMIN_PROJECT_ID",
            "FIREBASE_ADMIN_CLIENT_EMAIL",
            "FIREBASE_ADMIN_PRIVATE_KEY",
        )
        if not relaxed and any(not getattr(self, name) for name in required):
            raise ValueError(
                "Production authentication requires internal key, email HMAC key and Firebase Admin credentials"
            )
        return self


# Required field (DATABASE_URL) comes from the environment, so the
# app fails at startup when they are missing.
settings = Settings()  # type: ignore[call-arg]
