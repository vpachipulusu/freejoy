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
| `nextjs-frontend/capacitor.config.ts` | the config: reads `CAP_SERVER_URL`, `CAP_RELEASE` and the keystore variables; sets `webDir`, `server.url`, `server.errorPath`, `server.allowNavigation`, `appendUserAgent: FreejoyApp`, `ios.limitsNavigationsToAppBoundDomains` and the plugin settings (colours from the brand tokens in `src/app/globals.css`) |
| `nextjs-frontend/mobile-shell/` | the `webDir`: `index.html` (a placeholder so `cap sync` has something to copy) and `offline.html` (shown when a page cannot be loaded; inline CSS, light and dark, a Try again button, no network requests) |
| `nextjs-frontend/scripts/stamp-offline-page.mjs` | the `capacitor:copy:after` hook: writes `server.url` into the copied `offline.html` of each platform |
| `nextjs-frontend/scripts/cap-sync-release.mjs` | `npm run cap:sync:release`: `cap sync` with `CAP_RELEASE=1`, after checking that `WKAppBoundDomains` in `Info.plist` lists the host of `CAP_SERVER_URL` |
| `.github/workflows/mobile.yml`, `nextjs-frontend/fastlane/` (`Fastfile`, `Appfile`), `nextjs-frontend/Gemfile`, `nextjs-frontend/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` (the shared scheme, hand-written) | the release pipeline to TestFlight and the Play internal track (FREEJ-77, outside the `CI gate`): [mobile-release.md](mobile-release.md) |
| `nextjs-frontend/android/` | the Android project (Gradle, Java 21), committed |
| `nextjs-frontend/ios/` | the iOS project (Xcode with Swift Package Manager, no CocoaPods), committed |
| `nextjs-frontend/package.json` | the `@capacitor/*` dependencies (major 8), `@capacitor/cli`, the `cap:*` scripts, `capacitor:copy:after` |
| `nextjs-frontend/.env.example` | the "Capacitor mobile module" block |
| `nextjs-frontend/src/__tests__/unit/config/capacitor-config.test.ts`, `src/__tests__/unit/config/mobile-release.test.ts`, `src/__tests__/unit/scripts/stamp-offline-page.test.ts`, `src/__tests__/unit/scripts/cap-sync-release.test.ts` | the config, native-project, release-pipeline and script tests |
| root `.gitignore`, `.gitattributes`, `nextjs-frontend/.prettierignore`, `.dockerignore`, `eslint.config.mjs`, `tsconfig.json`, `vitest.config.ts` | keep generated native output and signing material out of git; line endings of the Gradle wrapper; skip the native folders in formatting, lint, typecheck and tests |

### What is committed and what is not

The native projects are committed so that plugin, permission and signing changes are reviewed. The parts that
`cap sync` generates are ignored: Android `build/`, `.gradle/`, `local.properties`, keystores, `app/release/`,
`.cxx`, `capacitor-cordova-android-plugins`, `app/src/main/assets/public`, `capacitor.config.json`,
`capacitor.plugins.json` and `res/xml/config.xml`; iOS `Pods/`, `DerivedData`, `xcuserdata`, `App/App/public`,
`App/App/capacitor.config.json`, `App/App/config.xml` and `capacitor-cordova-ios-plugins`. Signing material is
ignored everywhere in the repository: `*.keystore`, `*.jks`, `*.p12`, `*.p8`, `*.mobileprovision`,
`keystore.properties`, `google-services.json`, `GoogleService-Info.plist` and `fastlane/*.json`. Never commit one,
or a password. ESLint, Prettier, TypeScript and Vitest skip `android/`, `ios/` and `mobile-shell/`.

The bundle ID `uk.co.freejoy.app` and the app name are written into the committed native projects
(`android/app/build.gradle`, `strings.xml`, the Xcode project, `Info.plist`), so they are fixed in
`capacitor.config.ts` and cannot be overridden from the environment. To rename the app, change the config and the
native projects together.

### Platform versions (Capacitor 8.6)

Android: `minSdkVersion` 24, `compileSdkVersion` 36, `targetSdkVersion` 36 (`android/variables.gradle`), Android
Gradle Plugin 8.13, Gradle 8.14, Java 21. iOS: deployment target 15.0. The CLI needs Node 22 or newer. Whether
API 36 meets Google Play's current target requirement is an open item in ADR-014 (verify before release).

The icons and the splash artwork are still Capacitor's stock ones (FREEJ-76). On Android the launch splash comes
from `Theme.SplashScreen` in `styles.xml`, not from the `SplashScreen` plugin settings, which only control how
long it stays.

### Environment variables

`capacitor.config.ts` reads `CAP_SERVER_URL`, `CAP_RELEASE`, `ANDROID_KEYSTORE_PATH` and `ANDROID_KEYSTORE_ALIAS`
from the process environment. **The Capacitor CLI does not load `.env` or `.env.local`**, so a value written there
has no effect: export it in the shell that runs `cap sync` (`export CAP_SERVER_URL=...` in a POSIX shell,
`$env:CAP_SERVER_URL = '...'` in PowerShell), or use `npm run cap:sync:release`, which sets `CAP_RELEASE` for you.

### Everyday work

From `nextjs-frontend/`:

- `npm run cap:sync` copies `mobile-shell/` and `capacitor.config.ts` into both projects, updates the plugin lists
  and stamps the server URL into each copied `offline.html`. Run it after changing the config, `mobile-shell/` or a
  `@capacitor/*` package, and commit the changes under `android/` and `ios/` (not the ignored files).
- `npm run cap:open:android` opens the project in Android Studio; `npm run cap:run:android` builds and runs it on a
  device or emulator. The Android SDK must be installed; Android Studio brings its own JDK.
- `npm run cap:open:ios` and `cap:run:ios` need a Mac with Xcode.
- No web build is needed: the app loads the deployed site, so a web change reaches the app when it is deployed.
  Native changes (plugins, permissions, config, signing) need a new store build.

### Server URL and release builds

The default `server.url` is `https://freejoy.vercel.app`, for development builds only. **A custom domain is
required before any store build** (ADR-014 section 7). Store builds use `npm run cap:sync:release` with
`CAP_SERVER_URL` exported: with `CAP_RELEASE=1` the config throws unless `CAP_SERVER_URL` is set explicitly and is
not a `*.vercel.app` host. In every mode the URL must be https with no path, query or credentials, and it is used
without a trailing slash (a slash breaks Android's origin rules).

The offline page's Try again button needs the same URL. `scripts/stamp-offline-page.mjs` runs as the
`capacitor:copy:after` hook (the CLI runs it after every copy and sync, once per platform) and writes
`server.url` into the copied `offline.html`, so nothing is kept in step by hand. The committed
`mobile-shell/offline.html` keeps a valid https fallback and is not modified. A hook failure fails the sync.

`server.allowNavigation` is derived from the same URL (host only). Every other origin opens outside the WebView on
Android. On iOS, `ios.limitsNavigationsToAppBoundDomains` is on and `WKAppBoundDomains` in
`ios/App/App/Info.plist` lists the server host and `localhost` (the bundled offline page). Capacitor iOS treats any
URL that merely starts with the `server.url` string as in-app, so without that list
`https://freejoy.vercel.app.evil.example` would load inside the app with the bridge. The plist is not generated:
**when the server host changes, edit `WKAppBoundDomains` too**; a unit test fails if its first entry differs from
the default host in the config.

### Behaviour that differs between the platforms

- **Error page.** Capacitor Android loads `errorPath` for any main-frame failure, including HTTP errors (404, 429,
  500). Capacitor iOS loads it only when the page cannot be loaded at all. `offline.html` therefore says "Freejoy
  couldn't load this page" and shows its "check your connection" hint only when `navigator.onLine` is `false`.
  It makes no claims about saved offers (that arrives with FREEJ-72).
- **Backup.** `android:allowBackup` is `false` and `usesCleartextTraffic` is `false`, so the WebView cookie store
  (the session cookie) is not copied into a device backup.
- **FileProvider.** The template exposed all of external storage; `res/xml/file_paths.xml` now lists only
  `Pictures/` under the app's external files folder and the cache, which is what Capacitor core uses for camera
  capture from file inputs. If no feature needs that, the provider can be removed.
- **Template tests.** The generated `ExampleUnitTest` and `ExampleInstrumentedTest` were removed, and with them the
  `junit`, `androidx.test` and Espresso dependencies in `android/app/build.gradle` and `variables.gradle` (no test
  sources remain; add them back together with the first test).

### Signing

`android/app/build.gradle` has a `release` signing config that applies only when `ANDROID_KEYSTORE_PATH` is set, and
then requires `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD` too; a missing one fails
the build, and there is no default password. Debug builds and `cap sync` need none of them. `versionCode` and
`versionName` come from the Gradle properties of the same names (defaults 1 and 1.0), which the release lane sets.
`capacitor.config.ts` still reads `ANDROID_KEYSTORE_PATH` and `ANDROID_KEYSTORE_ALIAS` for `cap build android`, which
the pipeline does not use. With Play App Signing the repository only ever sees an upload key (ADR-014 section 6).

The release pipeline (`.github/workflows/mobile.yml`, fastlane, GitHub Environment `mobile-release`, every secret
name, store-side setup) is in [mobile-release.md](mobile-release.md). The Gradle wrapper properties carry no
`distributionSha256Sum` yet: it needs a network lookup, and the TODO is recorded in that page.

### What cannot be done on Windows

- iOS: `cap add ios` and `cap sync` work on Windows (the project uses Swift Package Manager, so there is no
  CocoaPods step), but building, running, signing and Xcode project edits need macOS. All iOS builds come from CI
  (ADR-014 section 6).
- Android builds need the Android SDK and a JDK 21 (Android Studio provides both); neither is part of this
  repository.
- FREEJ-71 generated and synced the shell on a machine without them, so the first Android build, an emulator run
  and any iOS build are still to be done.

### Removing it

Delete `capacitor.config.ts`, `mobile-shell/`, `android/`, `ios/`, the two scripts above, `fastlane/`, `Gemfile` and
`.github/workflows/mobile.yml` (with its Environment and `docs/developer/mobile-release.md`); `npm uninstall` the
`@capacitor/*` packages; remove the `cap:*` and `capacitor:copy:after` scripts, the env block, the Capacitor and
signing blocks in the root `.gitignore`, the Gradle and `.bat` lines in `.gitattributes`, and the `android`, `ios`
and `mobile-shell` entries in the lint, Prettier, TypeScript, Vitest and Docker configs.
