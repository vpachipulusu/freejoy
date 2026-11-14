# Optional modules

Two parts of the template are modules: self-contained features you can delete without touching the rest.
Each section lists what the module owns, the few places where core code mentions it (the touch points), and
the removal steps. Run the full check set afterwards (`workflow.md`, "Before you push"): every leftover shows up
as a lint, type or test failure.

## Stripe Billing

Subscription tiers (`free`, `pro`, `enterprise`) per organisation, Stripe Checkout and Billing Portal, the
webhook that is the only writer of subscription state, admin subscription management and revenue analytics.
Docs: `backend-org-billing.md`, `backend-billing-webhook.md`, `backend-admin-subscriptions.md`,
`backend-admin-analytics.md`.

Stripe prices must be in the platform currency (GBP unless the `currency` app setting says otherwise): a price in another currency is excluded from admin MRR and shown with the platform symbol on `/pricing`.

Stays in core when the module is removed: `app/core/plans.py` and `app/services/plan_limits.py` (plan names
and the member limit; every organisation is on `free` without Stripe), the `organizations` columns
`stripe_*`, `subscription_*` and `granted_*` (part of the single Alembic baseline; harmless when unused), and
`currencies.ts` / the public `currency` setting.

### Backend files (`fastapi_backend/`)

```
app/api/v1/org_billing.py            app/services/org_billing.py          app/repositories/org_billing.py
app/api/v1/webhooks.py               app/services/stripe_webhook.py       app/repositories/billing.py
app/api/v1/admin_subscriptions.py    app/services/admin_subscriptions.py  app/repositories/admin_subscriptions.py
app/api/v1/admin_analytics.py        app/services/admin_subscription_sync.py
                                     app/services/admin_analytics.py      app/repositories/admin_analytics.py
                                     app/services/plan_prices.py
                                     app/services/price_cache.py
app/core/stripe_billing.py  app/core/stripe_admin.py  app/core/stripe_prices.py
app/core/stripe_signature.py  app/core/stripe_sync.py  app/core/stripe_webhook_body.py
app/models/platform/stripe_event.py
tests: tests/api/test_org_billing*.py, tests/api/test_stripe_webhook*.py, tests/api/test_plan_prices.py,
       tests/api/admin_subscriptions/, tests/api/admin_analytics/, tests/core/test_stripe_*.py,
       tests/services/test_org_billing.py, test_stripe_webhook.py, test_plan_prices.py, test_price_cache.py,
       test_admin_analytics.py, tests/fakes_billing.py, tests/fakes_admin_subscriptions.py,
       tests/fakes_admin_analytics.py, tests/core/test_vercel_routing.py (the webhook rewrite)
```

Backend touch points:

| Where | What |
| --- | --- |
| `app/api/v1/router.py` | the three `include_router` lines under the "Stripe Billing module" comment, plus `admin_analytics` |
| `app/core/config.py` | the Stripe settings block (`STRIPE_*`, `BILLING_RETURN_URL_ORIGINS`) |
| `app/api/v1/settings.py` | the `/plan-prices` route and `PlanPricesService` dependency |
| `app/core/permissions.py` | the `subscriptions.*` permissions |
| `app/core/rate_limit.py` | `ADMIN_SYNC_POLICY` |
| `app/api/v1/me_export.py` and its service | the subscription fields in the personal data export |
| `app/models/platform/__init__.py` | `StripeEvent` import; `stripe_events` table in the baseline (`alembic_migrations/versions/0001_baseline.py`) |
| `.env.example` | the "Stripe Billing module" block |

### Frontend files (`nextjs-frontend/`)

```
src/app/pricing/**                               src/components/pricing/**
src/app/dashboard/settings/billing/**            src/components/dashboard/billing/**
src/components/dashboard/plan-usage-meter.tsx    src/components/dashboard/subscription-success-handler.tsx
src/app/actions/subscription-actions.ts          src/app/actions/admin/analytics-actions.ts
src/lib/api/billing.ts  src/lib/api/plan-prices.ts  src/lib/api/admin-subscriptions.ts  src/lib/api/admin-analytics.ts
src/lib/stripe/**  src/lib/billing-status.ts  src/config/subscriptions.ts
src/app/(admin)/admin/subscriptions/**  src/app/(admin)/admin/analytics/**
scripts/e2e-stripe-listen.mjs
src/__tests__/e2e/{subscription,subscription-simple,billing-management,pricing,admin-analytics}.spec.ts, SUBSCRIPTION_TESTS.md
src/__tests__/unit/**: every test whose name contains billing, pricing, subscription, plan-usage or analytics
```

Frontend touch points:

| Where | What |
| --- | --- |
| `src/app/dashboard/page.tsx` | the Plan panel (`fetchBillingSummary`, `describePlanStatus`) |
| `src/components/dashboard/nav-items.ts` | the Billing entry |
| `src/components/admin/admin-nav-items.ts` | the Subscriptions and Analytics entries |
| `src/app/(admin)/admin/settings/page.tsx` | the `stripe_events` row in the system counts |
| `package.json` | `@stripe/stripe-js`, the `test:e2e:subscription` script |
| `.env.example` | the "Stripe Billing module" block |
| `.github/workflows/frontend.yml` | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` placeholder in the build step |
| `.github/workflows/e2e.yml` | the Stripe steps and `E2E_STRIPE` variable |
| root `vercel.json` | the `/webhooks/stripe` rewrite to `fastapi_backend` |

### Removing it

1. Delete the files listed above in both apps.
2. Remove each touch point; `npm run typecheck` and `uv run mypy` point at anything you missed.
3. Regenerate the OpenAPI schema and client (`workflow.md`), then run the full check set.
4. Optionally drop the Stripe columns and `stripe_events` from the baseline with a new Alembic revision.

## Capacitor (mobile shell)

An iOS and an Android app whose WebView loads the live site (ADR-014). The app is a remote shell: the
`session` cookie stays first-party and server actions keep working because the WebView origin is our own origin.
Nothing in the web code depends on it. The only thing bundled in the app is an offline page.

| Where | What |
| --- | --- |
| `nextjs-frontend/capacitor.config.ts` | the config: reads `APP_ID`, `APP_NAME`, `CAP_SERVER_URL`; sets `webDir`, `server.url`, `server.errorPath`, `server.allowNavigation`, `appendUserAgent: FreejoyApp`, and plugin colours from the brand tokens in `src/app/globals.css` |
| `nextjs-frontend/mobile-shell/` | the `webDir`: `index.html` (a placeholder so `cap sync` has something to copy) and `offline.html` (shown when the site cannot be reached; inline CSS, light and dark, a Try again button, no network requests) |
| `nextjs-frontend/android/` | the Android project (Gradle, Java 21), committed |
| `nextjs-frontend/ios/` | the iOS project (Xcode with Swift Package Manager, no CocoaPods), committed |
| `nextjs-frontend/package.json` | the `@capacitor/*` dependencies (major 8), `@capacitor/cli`, the `cap:*` scripts |
| `nextjs-frontend/.env.example` | the "Capacitor mobile module" block |
| `nextjs-frontend/src/__tests__/unit/config/capacitor-config.test.ts` | the config test |
| root `.gitignore`, `nextjs-frontend/.prettierignore`, `.dockerignore`, `eslint.config.mjs`, `tsconfig.json`, `vitest.config.ts` | keep generated native output out of git, formatting, lint, typecheck and tests |

### What is committed and what is not

The native projects are committed so that plugin, permission and signing changes are reviewed. The parts that
`cap sync` generates are ignored: Android `build/`, `.gradle/`, `local.properties`, keystores, `app/release/`,
`.cxx`, `capacitor-cordova-android-plugins`, `app/src/main/assets/public`, `capacitor.config.json` and
`capacitor.plugins.json`; iOS `Pods/`, `DerivedData`, `xcuserdata`, `App/App/public` and
`App/App/capacitor.config.json`. Never commit a keystore, `local.properties` or a password. ESLint, Prettier,
TypeScript and Vitest skip `android/`, `ios/` and `mobile-shell/`.

### Platform versions (Capacitor 8.6)

Android: `minSdkVersion` 24, `compileSdkVersion` 36, `targetSdkVersion` 36 (`android/variables.gradle`), Android
Gradle Plugin 8.13, Gradle 8.14, Java 21. iOS: deployment target 15.0. The CLI needs Node 22 or newer. Whether
API 36 meets Google Play's current target requirement is an open item in ADR-014 (verify before release).

### Everyday work

From `nextjs-frontend/`:

- `npm run cap:sync` copies `mobile-shell/` and `capacitor.config.ts` into both projects and updates the plugin
  lists. Run it after changing the config, `mobile-shell/` or a `@capacitor/*` package, and commit the changes
  under `android/` and `ios/` (not the ignored files).
- `npm run cap:open:android` opens the project in Android Studio; `npm run cap:run:android` builds and runs it on a
  device or emulator. The Android SDK must be installed; Android Studio brings its own JDK.
- `npm run cap:open:ios` and `cap:run:ios` need a Mac with Xcode.
- No web build is needed: the app loads the deployed site, so a web change reaches the app when it is deployed.
  Native changes (plugins, permissions, config, signing) need a new store build.

### Changing the server URL

The default is `https://freejoy.vercel.app`, for development builds only. Before store release the owner's custom
domain replaces it (ADR-014 section 7). To change it:

1. Set `CAP_SERVER_URL` (https, no path) when running `cap sync`, or change `DEFAULT_SERVER_URL` in
   `capacitor.config.ts` for a permanent change. A non-https URL, or one with a path, query or credentials, makes
   the config throw.
2. Change the `freejoy-server-url` meta tag in `mobile-shell/offline.html` to the same URL. The offline page is
   bundled, so it cannot read the config; the config test fails if the tag and the default differ.
3. Update the default in the config test, run `cap sync` and commit the changed native files.

`server.allowNavigation` is derived from the same URL (host only); every other origin opens outside the WebView.

### Signing

`ANDROID_KEYSTORE_PATH` and `ANDROID_KEYSTORE_ALIAS` are read from the environment. Keystore passwords are not in
the config; pass them to `cap build android` or keep them in CI secrets (ADR-014 section 6). With Play App Signing
the repository only ever sees an upload key.

### What cannot be done on Windows

- iOS: `cap add ios` and `cap sync` work on Windows (the project uses Swift Package Manager, so there is no
  CocoaPods step), but building, running, signing and Xcode project edits need macOS. All iOS builds come from CI
  (ADR-014 section 6).
- Android builds need the Android SDK and a JDK 21 (Android Studio provides both); neither is part of this
  repository.
- FREEJ-71 generated and synced the shell on a machine without them, so the first Android build, an emulator run
  and any iOS build are still to be done.

### Removing it

Delete `capacitor.config.ts`, `mobile-shell/`, `android/` and `ios/`; `npm uninstall` the `@capacitor/*` packages;
remove the `cap:*` scripts, the env block, the Capacitor block in the root `.gitignore`, and the `android`, `ios`
and `mobile-shell` entries in the lint, Prettier, TypeScript, Vitest and Docker configs.
