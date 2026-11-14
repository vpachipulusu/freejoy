# ADR-014: Mobile app for the App Store and Google Play (Capacitor shell)

- **Status:** Proposed (needs the product owner's sign-off; written under FREEJ-70)
- **Date:** 2026-11-14
- **Deciders:** product owner (pending)

## Context

Freejoy wants an app in the Apple App Store and Google Play. The web app is a Next.js 16 server-rendered
application: server components, server actions, the httpOnly `session` cookie (`sameSite: 'lax'`, set in
`src/app/actions/auth-actions.ts`) and `src/proxy.ts` for route protection. The browser never calls FastAPI
(ADR-003, ADR-011). Any mobile plan has to keep that.

The repository already carries the Capacitor module (`docs/developer/modules.md`), but only as a template
leftover, and it cannot produce an app:

- `nextjs-frontend/capacitor.config.ts` has `webDir: 'out'` and appId `com.yourcompany.app` (read from `APP_ID`).
  The app is not a static export, so `npm run build:mobile` (`next build && npx cap sync`) has no `out/` to copy.
- The `@capacitor/*` packages are at `^6.2.0`. `ios/` and `android/` do not exist and are gitignored
  (root `.gitignore`, lines 61 to 64).
- Installed plugins: `app`, `haptics`, `keyboard`, `preferences`, `splash-screen`, `status-bar`. There is no
  browser, share or push plugin.

Facts about the app that shape the decision:

- Sign-in is email and password, plus Google and GitHub through `signInWithPopup`
  (`src/lib/firebase/auth-helpers.ts`, `src/components/auth/oauth-buttons.tsx`). Re-authentication for sensitive
  actions also uses a provider popup (`src/lib/firebase/reauth.ts`).
- Account deletion exists in the app: `deleteAccountAction` on `src/app/dashboard/security/page.tsx`.
- The Stripe billing module is linked from `/pricing` and from the Billing item in
  `src/components/dashboard/nav-items.ts`.
- There is no analytics or ad SDK. Sentry runs in the browser with traces at 0.1 and replay off
  (`src/instrumentation-client.ts`).
- Saved offers live in browser storage (`src/lib/saved/saved-store.ts`, `localStorage`).
- A merchant click goes through `/go/[offerId]`, which answers 307. `src/lib/outbound/respond.ts` counts only
  top-level navigations, using the Fetch Metadata headers.
- Alerts are email-only, behind `ALERTS_FORM_LIVE`, and the email provider (ADR-012) is still Proposed.

**What this record is based on.** The author could not browse the web while writing it. Store rules, fees and
Capacitor behaviour below come from memory of documentation as it stood in 2025 to mid 2026. Anything marked
(verify) must be checked against the current Apple, Google and Capacitor pages before sign-off. See
"To verify before sign-off".

## Decision

### 1. Shell: Capacitor loading the production site

Ship a **Capacitor shell whose WebView loads the live site**. In `capacitor.config.ts`:

- `server.url` is the production custom domain (`https://<domain>`). The WebView origin is then our own origin, so
  the `session` cookie stays first-party, server actions keep working, and `src/proxy.ts`, CORS and the
  server-action origin check need no change.
- `server.errorPath` points at a bundled offline page, shown when the site cannot be reached. `webDir` stops being
  `out` and becomes a small committed folder holding that page (and a minimal `index.html`), because `cap sync`
  needs the directory to exist.
- `server.allowNavigation` lists only our own origin. Every other origin opens outside the WebView (section 2).
- `appendUserAgent` adds a marker such as `FreejoyApp`, so server code can tell the shell apart (section 4).

Remove the unused `build:mobile` static-export assumption; the scripts become `cap sync` only.

**Risks, stated plainly.**

- Apple guideline 4.2 (minimum functionality) rejects apps that are a repackaged website. The native layer in
  section 2 exists to answer this. It is a risk, not a guarantee (verify the current wording).
- Capacitor's documentation describes `server.url` as meant for live reload during development, not for
  production (verify). The approach is widely used, but it is not the documented primary path, and a rejected
  review is possible.
- The app is useless offline beyond the offline page, and a site outage is an app outage.

### 2. Native layer, so the app is more than a wrapper

- **Push notifications** (`@capacitor/push-notifications`) for alerts. Needs a device-token table and endpoint in
  the backend and a consent step; it depends on ADR-012 being accepted. See FREEJ-75.
- **Merchant links in the system browser** (`@capacitor/browser`). `/go/[offerId]` opens there, not in the
  WebView. This also keeps the redirect a top-level navigation, which `respond.ts` requires, and may help affiliate
  attribution because the system browser holds the user's own cookies (verify with the network's tracking test).
- **Native share sheet** (`@capacitor/share`) on offer pages.
- **Universal Links and App Links** for `/freebies/*` and `/alerts/confirm`, so an alert email opens the app.
  Needs `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` served from the site,
  unredirected, and `src/proxy.ts` must pass them through.
- **Saved offers in `@capacitor/preferences`**, behind the existing saved-store, because WebView storage can be
  cleared by the OS. The web build keeps `localStorage`.

### 3. Authentication: email and password only inside the shell, for v1

- Popups do not work in a WebView, and Google blocks OAuth in embedded WebViews.
- Offering Google or GitHub would pull in Apple guideline 4.8, which requires Sign in with Apple or an equivalent
  privacy-preserving login alongside other social logins (verify the current wording).
- The shell therefore hides the Google and GitHub buttons, and reauthentication uses the password path.

The later option is `@capacitor-firebase/authentication` with native Google and Apple, exchanging the result
through `signInWithCredential` and then the existing `verifyTokenAction`. The backend flow does not change.

Users who signed up with Google or GitHub have no password, so in v1 they cannot sign in to the app. The mitigation
is that the shell's sign-in screen links to "reset password", so such a user can add a password to the same
account (verify that Firebase's password reset adds a password provider to an existing Google or GitHub account).
This lockout is the main reason to bring native social sign-in forward if many users turn out to be OAuth-only.

### 4. Billing is hidden in the shell

Pricing and Billing are not shown in the shell (guideline 3.1.1: digital purchases inside an app must use Apple's
in-app purchase, with Google Play Billing the equivalent on Android; verify current exceptions). The server reads
the `appendUserAgent` marker and omits `/pricing` and the Billing nav item. This is **presentation only**: the
backend still enforces plan limits and subscription state on the organisation, and the marker is spoofable and
not trusted for access.

Hiding content server-side on the marker makes the affected pages vary by request: they become dynamic, and need
`Vary: User-Agent` if they are cached. FREEJ-73 chooses between server-side and client-side hiding with that in mind.

### 5. Platform: upgrade Capacitor first, commit the native projects

Upgrade `@capacitor/*` to the current major before generating `ios/` and `android/`. Capacitor 6 targets Android
API 34 and Google Play now requires a newer target (verify the level). Then remove `nextjs-frontend/ios/` and
`android/` from the gitignore and **commit the native projects**, so plugin and signing changes are reviewed.

### 6. Build and release

- A GitHub Actions workflow, `.github/workflows/mobile.yml`, path-filtered to `nextjs-frontend/ios/**`,
  `android/**`, `capacitor.config.ts` and the workflow itself, on a macOS runner with fastlane for both stores.
  It is **not part of the `CI gate`**; it runs on its own and on release tags.
- Signing material (iOS certificates and profiles, App Store Connect key, Android upload keystore, Play service
  account) lives in **GitHub Environment secrets**, never in the repository. Android uses Play App Signing, so the
  repository only ever holds an upload key.
- Fallback if Actions macOS minutes or fastlane setup prove costly: **Codemagic**.
- iOS cannot be built on the owner's Windows machine; all iOS builds come from CI.

### 7. Prerequisites the owner must provide

- **A custom domain.** Associated domains and `server.url` are baked into the binaries; a `*.vercel.app` host
  should not be used. The hostname question in ADR-013 should be settled at the same time.
- **A permanent bundle ID** (`<bundle id>`), used for iOS and as the Android application ID. It cannot be changed
  after release. Replace the `com.yourcompany.app` placeholder.
- Apple Developer and Google Play developer accounts.

### 8. Privacy

- No App Tracking Transparency prompt, because the app has no cross-app tracking and no ad SDK.
- The store privacy labels declare: email address, user ID, Sentry crash and performance data, and the push
  token. Whether Sentry events are linked to the user decides the wording (verify against the Sentry config).
- An app-level `PrivacyInfo.xcprivacy` is likely needed for required-reason APIs used by Capacitor and its plugins
  (verify).
- The privacy page and the Play data-safety form must match the labels.

## To verify before sign-off

Each item is from memory and may have changed by late 2026:

- Google Play's required target API level for new apps and updates.
- Apple's required minimum Xcode and iOS SDK for submissions.
- The exact wording of Apple guideline 4.8 (login services), and of 4.2 and 3.1.1.
- Apple and Google developer fees (believed to be an annual Apple fee and a one-off Google fee).
- The Google Play rule that a new personal developer account needs a closed test with at least 12 testers for 14
  days before production.
- Whether Google Play requires a public web URL where a user can request account deletion, in addition to the
  in-app path.
- Capacitor's current major version, its minimum Node and Xcode, and its guidance on `server.url` and
  `server.errorPath`.
- Whether the affiliate network's terms allow traffic from an app and how attribution behaves in the system
  browser.

## Alternatives considered

- **Static export (`output: 'export'`) into the bundle.** SSR, server actions and cookie sessions do not survive
  a static export, so it is a rewrite. It would also force the browser to call FastAPI directly, which breaks the
  rule that it never does (ADR-003).
- **Expo or React Native rewrite.** Best native feel, but a second UI codebase for a content site that already
  works, and every page, form and server action would be rebuilt.
- **PWA only.** No store presence, which is the goal. Kept as the web fallback; `src/app/manifest.ts` already
  exists.
- **Trusted Web Activity (Android only).** Cheap, but it covers one store.

## Consequences

- One codebase and one deployment keep serving web and app. Web releases reach the app at once, with no store
  review for content changes. Native changes (plugins, deep links, signing) still need a store release.
- The app depends on store review outcomes that this record cannot guarantee. If 4.2 rejects the shell, the
  fallback is a larger native layer (section 2) or a rewrite; revisit at the first review.
- Hiding billing and social sign-in means some web features are missing in the app. The web stays complete.
- Google and GitHub users cannot sign in to the app in v1 until they add a password through "reset password"
  (verify it works for them). If many users are OAuth-only, native social sign-in should come forward.
- The repository gains native projects and a macOS CI cost. Signing secrets and store accounts become owner
  responsibilities.
- This record amends nothing yet. It updates the Capacitor section of `docs/developer/modules.md` once FREEJ-71
  lands.

## Story map

| Story | Scope |
| --- | --- |
| FREEJ-71 | Shell and Capacitor upgrade: config, offline page, generate and commit `ios/` and `android/`. Done with Capacitor 8.6 (Android target and compile SDK 36, minimum SDK 24, iOS 15.0), bundle ID `uk.co.freejoy.app`; `server.url` defaults to `https://freejoy.vercel.app` until the custom domain exists (section 7). Nothing built yet. Platform difference found in review: Capacitor Android shows the offline page for any main-frame HTTP error (404, 429, 500), iOS only for load failures, so the page is worded neutrally; iOS needs `WKAppBoundDomains` because it treats any URL starting with `server.url` as in-app. Store builds must use `npm run cap:sync:release` with the custom domain. Details: `docs/developer/modules.md` |
| FREEJ-72 | Native bridge: browser, share, preferences-backed saved store |
| FREEJ-73 | Shell auth and billing gating: hide OAuth, Pricing and Billing in the shell |
| FREEJ-74 | Deep links: Universal Links and App Links, `.well-known` files |
| FREEJ-75 | Push notifications: device tokens, consent, sending |
| FREEJ-76 | Icons and splash screens (the current web icons are SVG) |
| FREEJ-77 | Release pipeline: `mobile.yml`, fastlane, signing secrets, store listings. Written, never run (no network or store access when it was written): `mobile.yml` (manual or `mobile-v*` tag, outside the `CI gate`, Environment `mobile-release`), fastlane lanes for TestFlight and the Play internal track with `match` signing, Gradle release signing from env, and the `WKAppBoundDomains` release guard. Open: `distributionSha256Sum`, two actions pinned by tag, `Gemfile.lock`, store listings. Details: `docs/developer/mobile-release.md` |
| FREEJ-78 | Privacy copy: privacy page, store labels, data-safety form, `PrivacyInfo.xcprivacy` |

## Open questions

- Which custom domain, and which bundle ID?
- Which developer account type will the owner use (personal or organisation)? It decides the Play closed-test rule.
- Should push wait for ADR-012 to be accepted, or ship with a different sender?
