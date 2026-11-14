# Mobile release pipeline

How the Freejoy app reaches TestFlight and the Google Play internal track (FREEJ-77, ADR-014 section 6). The shell
itself is described in [modules.md](modules.md#capacitor-mobile-shell); this page covers building, signing and
uploading it.

**Status: written, never run.** The pipeline was written without network access and without fastlane, Gradle, Xcode,
GitHub or either store available. Nothing in it has been executed. Read "What has not been verified" before the first
release, and expect the first run to need small fixes.

**Fail closed: no real secrets until the network-only follow-ups are done.** Two actions are referenced by tag, not
commit SHA, and there is no `Gemfile.lock`. The `plan` job refuses to run without the lock file, but the unpinned
actions cannot be refused automatically: **do not put real signing material, store keys or tokens into the
`mobile-release` or `mobile-signing-bootstrap` environments until both actions are pinned to commit SHAs** (see
"Network-only follow-ups"). A mutable tag lets whoever controls the action run code in a job that holds the
secrets.

## What it does

`.github/workflows/mobile.yml` is a standalone workflow. It has no pull request trigger, is not called from
`ci.yml` and is not part of the `CI gate`: a failing or missing release can never block a merge.

| Starts when | Result |
| --- | --- |
| Someone pushes a tag `mobile-vX.Y.Z` | Both apps are built with marketing version `X.Y.Z` and uploaded |
| Someone runs it from the Actions tab ("Run workflow") | The platform you pick (android, ios or both) is built |

```text
plan (checks the commit is on main and Gemfile.lock exists, validates inputs, works out version and build number)
  |-- android (ubuntu)  cap:sync:release -> fastlane android internal -> Play internal track, draft release
  |-- ios     (macos)   cap:sync:release -> fastlane ios beta         -> TestFlight
  `-- bootstrap-signing (macos, one-off, own environment)  fastlane ios bootstrap_signing -> match repository
```

The two store jobs target the GitHub Environment `mobile-release`. The one-off signing bootstrap targets a separate
Environment, `mobile-signing-bootstrap`, with its own, more powerful credentials, so a normal release can never
create a certificate or write the signing repository. Each environment's secrets, required reviewers and
deployment rules apply to its jobs. With required reviewers, expect one approval request per job.

**Release only from main.** The `plan` job fetches the full history of the repository (this job only) and fails
unless the commit being released is an ancestor of `origin/main`. A tag or a manual run on an unmerged branch is
refused before any job that holds a secret starts.

What a store job does, in order:

1. Checks that the environment's secrets and variables are set (names only; values are never printed). This runs
   before checkout, so the step sets its own working directory.
2. Android only: validates the Gradle wrapper (`gradle/actions/wrapper-validation`) and installs JDK 21 (Temurin).
3. Installs Node 22 and runs `npm ci` with no secrets in the environment.
4. `npm run cap:sync:release -- android` (or `ios`): see "Release guard" below.
5. Installs fastlane with Bundler from the committed `nextjs-frontend/Gemfile.lock`, frozen (`BUNDLE_FROZEN`):
   a missing or out-of-date lock file fails the job instead of resolving fresh versions.
6. Android: decodes the upload keystore into `$RUNNER_TEMP` (never the workspace), runs `fastlane android internal`,
   and deletes the keystore in a final `if: always()` step. The Play service account key is **not written to disk**:
   it stays in an environment variable and reaches fastlane as `json_key_data`. iOS: runs `fastlane ios beta`; the
   App Store Connect key also stays in an environment variable and the certificate in a temporary keychain, so no
   signing file is written and nothing needs deleting.
7. Uploads the AAB or IPA as a workflow artifact kept for 7 days.

The bootstrap job runs only the first-step check, checkout, the frozen fastlane install and `fastlane ios
bootstrap_signing`. It runs no `npm ci` and no `cap:sync:release`, so it needs neither Node nor the custom domain.

Secrets are given only to the steps that need them. Decoded values (the Play private key, the App Store Connect key
lines) are masked with `::add-mask::`. Release jobs use no caches, so no restored cache can influence a build that
holds signing material.

## Version and build number

Nothing is edited and committed per release; the lanes inject the numbers.

| Value | Source | Where it lands |
| --- | --- | --- |
| Marketing version (`X.Y.Z`) | The `mobile-v*` tag, or the `marketing_version` input | Android `versionName` (`-PversionName`), iOS `MARKETING_VERSION` (xcodebuild) |
| Build number | `GITHUB_RUN_NUMBER`, or the `build_number` input | Android `versionCode` (`-PversionCode`), iOS `CURRENT_PROJECT_VERSION` |

`android/app/build.gradle` reads `versionCode` and `versionName` from Gradle properties and defaults to 1 and 1.0
for local builds; `Info.plist` already reads both iOS values from build settings.

Both stores reject an upload whose build number is not higher than an earlier one (Android: any earlier upload;
iOS: for the same marketing version). The run number rises on every run, so this holds, with two cases to know:

- **Re-running a failed run keeps its run number.** If the first attempt already uploaded, the re-run is rejected. Start
  a new run instead (re-pushing the tag needs a new tag; "Run workflow" on the tag is simplest).
- **Renaming or recreating `mobile.yml` restarts the run number at 1.** Pass `build_number` above your last upload
  until the counter has caught up.

Google Play caps `versionCode` at 2100000000; the plan job checks the range.

## Inputs of "Run workflow"

| Input | Values | Notes |
| --- | --- | --- |
| `platform` | `android`, `ios`, `both` | A tag push means `both` |
| `track` | `default`, `internal`, `testflight` | `default` is the Play internal track on Android and TestFlight on iOS. `internal` needs `platform: android` and `testflight` needs `platform: ios`; anything else is refused before a job starts |
| `marketing_version` | `1.2.3` | Blank: the tag the run was started on (`mobile-v1.2.3`). A run started on a branch with no version is refused |
| `build_number` | whole number | Blank: the run number |
| `ios_bootstrap_signing` | true or false | One-off, needs `platform: ios`: runs only the `bootstrap-signing` job (environment `mobile-signing-bootstrap`) instead of building. See "iOS signing" |

## Release guard (`npm run cap:sync:release`)

Both jobs sync with `cap:sync:release`, which refuses to continue when:

- `CAP_SERVER_URL` is unset, is not an https origin, or is a `*.vercel.app` host (`capacitor.config.ts`, with
  `CAP_RELEASE=1`);
- `ios/App/App/Info.plist` `WKAppBoundDomains` does not list the host of `CAP_SERVER_URL`
  (`scripts/cap-sync-release.mjs`, FREEJ-77). iOS refuses to load a host that is not in that list, so without the
  check a store build for a new domain would open to a blank offline page.

In the workflow `CAP_SERVER_URL` comes from the variable `MOBILE_SERVER_URL`. When the custom domain exists, add its
host to `WKAppBoundDomains` as an additional entry (keep `freejoy.vercel.app` first and keep `localhost`; a unit test
compares the first entry with the development default).

## Secrets and variables

Create them in **two Environments** (Settings, Environments), never as repository secrets. The split is the point:
the release environment holds only credentials that can upload builds and read the signing repository; the powerful
ones live in a second environment that only the one-off bootstrap job can reach.

### Environment `mobile-release` (the Android and iOS release jobs)

| Name | Kind | Used by | What it is |
| --- | --- | --- | --- |
| `MOBILE_SERVER_URL` | variable | both | The live site's https origin with no path, for example `https://www.example.com`. Must be the custom domain (ADR-014 section 7), not `*.vercel.app` |
| `ANDROID_KEYSTORE_BASE64` | secret | Android | The upload keystore file, base64 on one line |
| `ANDROID_KEYSTORE_PASSWORD` | secret | Android | Its store password |
| `ANDROID_KEY_ALIAS` | variable | Android | The key alias inside the keystore (not secret) |
| `ANDROID_KEY_PASSWORD` | secret | Android | The key password. For a PKCS12 keystore (the default) it equals the store password |
| `PLAY_SERVICE_ACCOUNT_JSON_BASE64` | secret | Android | The Google Cloud service account key file, base64 on one line. Never written to disk by the pipeline |
| `APPLE_TEAM_ID` | variable | iOS | The 10-character Apple Developer team id (not secret) |
| `ASC_KEY_ID` | secret | iOS | App Store Connect API key id of a **least-privilege** key: one that can upload builds to TestFlight and nothing else (see "Apple") |
| `ASC_ISSUER_ID` | secret | iOS | App Store Connect issuer id |
| `ASC_KEY_P8_BASE64` | secret | iOS | That key's downloaded `AuthKey_XXXX.p8` file, base64 on one line |
| `MATCH_GIT_URL` | secret | iOS | Clone URL of the private repository that stores the encrypted certificate and profile |
| `MATCH_PASSWORD` | secret | iOS | The passphrase that encrypts that repository's contents |
| `MATCH_GIT_BASIC_AUTHORIZATION` | secret | iOS | Needed when `MATCH_GIT_URL` is a private https URL: base64 of `username:token`, where the token is **read-only** on the match repository |
| `MOBILE_XCODE_VERSION` | variable, optional | iOS | An Xcode version installed on the runner image, such as `26.1`. Unset: the image default. Apple only accepts uploads from recent Xcode versions |

### Environment `mobile-signing-bootstrap` (the one-off `bootstrap-signing` job)

| Name | Kind | What it is |
| --- | --- | --- |
| `APPLE_TEAM_ID` | variable | The same team id |
| `ASC_BOOTSTRAP_KEY_ID` | secret | Key id of an App Store Connect API key that can **create certificates** (Admin role) |
| `ASC_BOOTSTRAP_ISSUER_ID` | secret | The issuer id |
| `ASC_BOOTSTRAP_KEY_P8_BASE64` | secret | That key's `.p8` file, base64 on one line |
| `MATCH_GIT_URL` | secret | The same clone URL |
| `MATCH_PASSWORD` | secret | The same passphrase |
| `MATCH_BOOTSTRAP_GIT_BASIC_AUTHORIZATION` | secret | base64 of `username:token`, where the token can **write** to the match repository |

The bootstrap job maps the `*_BOOTSTRAP_*` secrets onto the generic names the fastlane lane reads
(`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`, `MATCH_GIT_BASIC_AUTHORIZATION`). The distinct secret names are
deliberate: a release environment that gets a bootstrap secret by mistake does nothing with it (a unit test keeps
every `BOOTSTRAP` name out of the other jobs).

### Settings of both environments

- **Required reviewers:** the owner, with **"Prevent self-review" on** (when more than one person can start a run, the
  person who started it cannot approve their own run). Nothing is signed or uploaded without a click.
- **Deployment branches and tags:** "Selected branches and tags" with two rules, `main` and `mobile-v*`. Without a
  rule, a modified copy of the workflow on any branch could request the secrets (the reason `housekeeping` is set up
  the same way, see [workflow.md](workflow.md#owner-setup-scheduled-housekeeping)). The `plan` job additionally
  refuses any commit that is not on `main`.
- **A tag ruleset for `mobile-v*`** (Settings, Rules, Rulesets, New tag ruleset): target the pattern `mobile-v*`,
  restrict creations (and updates and deletions) to the owner or a small release team, and block force pushes.
  Otherwise anyone with write access can push a `mobile-v*` tag. The deployment rule above lets the tag through to
  the environment, where the approval is the next gate, and a tag can only be released if its commit is on `main`.

Base64 on one line: PowerShell `[Convert]::ToBase64String([IO.File]::ReadAllBytes('file')) | Set-Clipboard`, or
`base64 -w0 file` (Linux, Git Bash; on macOS `base64 -i file`). Paste the clipboard into the secret; never into a
file in the repository. Signing files are ignored by git (`*.jks`, `*.keystore`, `*.p8`, `*.p12`,
`*.mobileprovision`, `fastlane/*.json`) as a second line of defence.

## What the owner must create

### Apple

1. An Apple Developer Program membership (needed to ship at all; the fee is the owner's; see ADR-014 "To verify").
2. The bundle ID `uk.co.freejoy.app` registered under Certificates, Identifiers and Profiles (Identifiers). It
   cannot change after release.
3. The app record in App Store Connect (My Apps, New App) with that bundle ID. TestFlight needs it.
4. An **App Store Connect API key**: Users and Access, Integrations, App Store Connect API, Team Keys. Download the
   `.p8` once (Apple shows it only once), note the key id and the issuer id. Make **two keys**: a bootstrap key
   (Admin role, which creating certificates needs) for the `mobile-signing-bootstrap` environment, and a release key
   with the narrowest role that can upload builds (App Manager is the usual candidate; unverified, see below) for
   `mobile-release`. Delete or rotate the bootstrap key afterwards if you like: it is only needed to create or
   renew the certificate.
5. The team id (Membership details).
6. The signing setup, see "iOS signing" below.
7. **Export compliance.** `Info.plist` has no `ITSAppUsesNonExemptEncryption` key, so App Store Connect will ask the
   export compliance question for every build before testers can install it. For an app that uses only HTTPS and
   standard system cryptography the usual answer is that it is exempt, and the key can then be set to `false` in
   `Info.plist`. That is a legal declaration, so it is the owner's decision and has not been added.

### Google

1. A Google Play Console developer account. A new personal account must run a closed test with at least 12 testers
   for 14 days before production (ADR-014 "To verify"; this does not affect the internal track).
2. The app, created in the Play Console with the package name `uk.co.freejoy.app`.
3. **Play App Signing.** Enrol the app (Test and release, Setup, App signing). Google then holds the key that signs
   what users install, and the repository only ever holds an **upload key**, which Google can reset if it is lost.
4. The **upload keystore**, created once on any machine with a JDK:

   ```bash
   keytool -genkeypair -v -storetype PKCS12 -keystore upload-keystore.jks \
     -alias freejoy-upload -keyalg RSA -keysize 2048 -validity 10000
   ```

   `keytool` asks for the password and the name fields. Remember the alias (`ANDROID_KEY_ALIAS`) and the password
   (`ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_PASSWORD`, the same for PKCS12). Keep a backup of the file and the
   password in the owner's password manager. The first uploaded bundle registers this key as the upload key.
5. A **service account** for the upload: in a Google Cloud project enable the "Google Play Android Developer API",
   create a service account and a JSON key, then in the Play Console (Users and permissions) invite the service
   account's email address and give it release permission for the app (at least releasing to testing tracks).
   Permissions can take a while to propagate.
6. An **internal testing** list of testers (Test and release, Testing, Internal testing, Testers), so the draft can be
   rolled out to someone.
7. Possibly a first manual upload: Play may require the first release of a brand new app to go through the console
   before the API accepts uploads (unverified; the lane uploads a draft, which is the status Play allows for an app
   that has never been published).

### GitHub

1. Create the Environments `mobile-release` and `mobile-signing-bootstrap` with the settings above, and the tag
   ruleset for `mobile-v*`.
2. Add every variable and secret from the two tables, each to its own environment.
3. Not before the network-only follow-ups are done (see below): put real secrets in. Until then the environments stay
   empty and the first-step checks fail by design.

## iOS signing: match (recommended) or manual certificate secrets

**Recommended: fastlane `match` with git storage.** The distribution certificate and the App Store provisioning
profile are stored encrypted (`MATCH_PASSWORD`) in a private git repository (`MATCH_GIT_URL`). CI runs `match` read
only, so a pipeline run can never create or revoke a certificate. Reasons for choosing it:

- The owner works on Windows and has no Mac: `ios bootstrap_signing` creates the certificate and profile from the
  Actions tab through the App Store Connect bootstrap key, so no Keychain Access or Xcode is needed.
- Renewing the certificate or profile is one run, not four secrets to re-export and re-paste.
- Nothing about the certificate is in GitHub secrets except the passphrase and an access token.

Setup:

1. Create an empty **private** repository for it (for example `freejoy-signing`). It is not this repository.
2. Create **two** fine-grained personal access tokens on that repository (Contents): one with write access, for
   `MATCH_BOOTSTRAP_GIT_BASIC_AUTHORIZATION` in `mobile-signing-bootstrap`, and one **read-only**, for
   `MATCH_GIT_BASIC_AUTHORIZATION` in `mobile-release`. Each secret is `base64("username:token")`. Put the clone URL in
   `MATCH_GIT_URL` and a long random passphrase in `MATCH_PASSWORD` (in both environments). Store the passphrase in a
   password manager: without it the repository is useless.
3. Run "Mobile release" with `platform: ios` and `ios_bootstrap_signing: true`, from `main`. Approve the
   `mobile-signing-bootstrap` job. It runs `fastlane ios bootstrap_signing`, which writes the certificate and profile
   to the signing repository. The job needs no custom domain.
4. Release runs use `fastlane ios beta`, which reads them (`match` with `readonly: true`, and a token that could not
   write anyway), switches the `App` target to manual signing with that profile **in the CI checkout only**, builds
   and uploads. Nothing is committed back.
5. Apple certificates and profiles expire after a year. A failing `match` step in a release is the sign to run the
   bootstrap again.

**Alternative (documented, not wired): manual certificate and profile secrets.** Export the Apple Distribution
certificate with its private key as a `.p12` from a Mac's Keychain Access, download the App Store profile from the
developer portal, and store them as secrets (`APPLE_DIST_CERT_P12_BASE64`, `APPLE_DIST_CERT_PASSWORD`,
`APPLE_PROVISIONING_PROFILE_BASE64`). The workflow would import the certificate into a temporary keychain with
`security`, copy the profile to `~/Library/MobileDevice/Provisioning Profiles/`, and the lane would skip `match` and
pass the profile name to `update_code_signing_settings` and `build_app`. This needs a Mac once, and the three secrets
are re-pasted every year. Choose it only if a private signing repository is unacceptable. Switching means editing
`mobile.yml` (the environment variables and an import step) and the `beta` lane.

## Running a release

Prerequisites: everything above is created, the network-only follow-ups are done, the site is deployed on the custom
domain, and `WKAppBoundDomains` lists that domain (the sync step enforces this).

1. Merge what you want to ship to `main` (the pipeline refuses anything else). Native changes (plugins, permissions, config, signing) need a store
   release; web changes reach the app on their own when the site is deployed (ADR-014).
2. Tag and push: `git tag mobile-v1.0.0 && git push origin mobile-v1.0.0`. Or open Actions, "Mobile release", Run
   workflow, choose the tag (or `main` with `marketing_version`), the platform and `default` track.
3. Approve each job in the `mobile-release` environment (and, for the one-off bootstrap, in
   `mobile-signing-bootstrap`).
4. Watch the run. The first run for a store is expected to need a fix; see the checklist below.
5. Android: in the Play Console, open Test and release, Testing, Internal testing. The upload sits there as a **draft
   release**: review it and roll it out to the testers. Nothing reaches users until a person clicks.
6. iOS: the upload goes to App Store Connect and Apple processes it (minutes). When it is done, the build appears
   under TestFlight and is available to internal testers (add them in App Store Connect). External testing and App
   Store review are separate, manual steps and are not part of this pipeline.

Production rollout, store listings, screenshots, privacy forms and review submissions are not automated here
(FREEJ-76 icons and splash, FREEJ-78 privacy).

## `distributionSha256Sum` (open item)

`nextjs-frontend/android/gradle/wrapper/gradle-wrapper.properties` has no `distributionSha256Sum`. It could not be
looked up offline, and an invented value would break every build.

**TODO (FREEJ-77 follow-up, needs network):** copy the SHA-256 for `gradle-8.14.3-all.zip` from
<https://gradle.org/release-checksums/> into `distributionSha256Sum=` in that file, and update it whenever the
Gradle version changes. Until then the wrapper jar is covered by the `gradle/actions/wrapper-validation` step, which
checks `gradle-wrapper.jar` against Gradle's published checksums; the downloaded distribution is not
checksum-verified (it is fetched over https from `services.gradle.org`, and `validateDistributionUrl=true`).

## What has not been verified

Nothing in this pipeline has run. In particular:

- **The workflow on GitHub.** `actionlint` 1.7.12 passed on `mobile.yml` and the YAML loads, but no run has happened.
  Whether the `mobile-release` environment, its rules and the secrets behave as described is unchecked.
- **Unpinned actions.** `gradle/actions/wrapper-validation@v4` and `actions/setup-java@v4` are referenced by tag, not
  commit SHA, because the SHAs could not be looked up offline. Both lines carry a `TODO(FREEJ-77)`; a unit test keeps
  the list of exceptions at exactly these two. **No real secrets until they are pinned** (see the top of this page).
  Whether `v4` is still the current major is also unchecked.
- **fastlane.** The Fastfile and Appfile were written from memory of fastlane 2.x. No lane has run, and `bundle
  install` has not been tried. There is **no `Gemfile.lock`** (it cannot be resolved offline), so the `plan` job
  fails by design until one is committed. Dependabot's `bundler` entry for `/nextjs-frontend` exists but has nothing
  to update until the lock file does.
- **Ruby on the runners.** Both jobs use the Ruby and Bundler that come with `ubuntu-latest` and `macos-latest`
  rather than `ruby/setup-ruby` (no pinned SHA available). A runner image without a usable Bundler fails the "Install
  fastlane" step.
- **Gradle build.** `bundleRelease`, the signing config (`android/app/build.gradle`) and the version properties have
  not been built; the JDK, Gradle and the Android SDK are not installed here. The Android SDK that `ubuntu-latest`
  provides is assumed to cover compile SDK 36.
- **Google Play.** Whether the service account has the right permission, whether the first release must be uploaded
  by hand, whether API level 36 meets the current target requirement (ADR-014), and whether Play accepts the bundle.
- **Xcode build.** The shared scheme `ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme` was written by hand
  (the `App` target's BlueprintIdentifier from `project.pbxproj`, Release for Archive; a unit test checks the
  identifier) and has **never been opened in Xcode**. If Xcode rewrites it or `build_app` rejects it, replace it with
  one saved from Xcode (Product, Scheme, Manage Schemes, tick Shared). Swift Package Manager resolution on the runner,
  `update_code_signing_settings` against this project file, the export options and the profile mapping are all
  untried. The runner's default Xcode may be too old for Apple's current upload requirement (`MOBILE_XCODE_VERSION`).
- **match and App Store Connect.** The bootstrap lane, whether a non-Admin API key (App Manager) can run the release
  lane's read-only `match` and the TestFlight upload, whether a read-only token is enough for `match` with
  `readonly: true`, and TestFlight processing.
- **The `plan` job's main check.** `git merge-base --is-ancestor` against `origin/main` after a full-history checkout,
  including on a tag push, is untested on GitHub.
- **Release guard.** Unit-tested (`src/__tests__/unit/scripts/cap-sync-release.test.ts`), including the entry point,
  but `cap sync` itself was not run in this change.
- **Artifact paths.** The AAB (`android/app/build/outputs/bundle/release/*.aab`) and IPA
  (`build/mobile/ios/*.ipa`) paths follow the tools' defaults; if a path is wrong the upload step only warns.

What can be exercised without the owner's accounts: the unit tests, `actionlint`, and the sync guard locally
(`CAP_SERVER_URL=https://example.com npm run cap:sync:release` fails on the plist check).

## Network-only follow-ups

None of these could be done offline. Do them in this order, before any real secret goes into an environment:

1. **Pin `gradle/actions/wrapper-validation` and `actions/setup-java` to commit SHAs** (the SHA of the release tag,
   with the version in a comment, like the other actions), and remove their `TODO(FREEJ-77)` lines. Then update the
   exception list in `mobile-release.test.ts` (it should become empty).
2. **Replace the runner's bundled Ruby with `ruby/setup-ruby`**, pinned to a SHA, with a Ruby version fastlane
   supports, so the version is not whatever the runner image ships. Needs the action's SHA.
3. **Create and commit `nextjs-frontend/Gemfile.lock`**: run `bundle install` in `nextjs-frontend/` on a machine with
   Ruby (a Mac, Linux or WSL), then `bundle lock --add-checksums` where the installed Bundler supports it so the lock
   file carries gem checksums, and commit the result. Until it exists the `plan` job refuses to run.
4. **Add `distributionSha256Sum`** to `android/gradle/wrapper/gradle-wrapper.properties` (the section above).

## First-run checklist

1. Do the network-only follow-ups above.
2. Create the two environments, their variables and secrets, the tag ruleset and the reviewer settings.
3. Run once with `platform: ios`, `ios_bootstrap_signing: true`, from `main`.
4. Run with `platform: android` on a tag, and approve. Fix whatever the first run shows.
5. Run with `platform: ios`.
6. Update this page: change "never run" to what is now verified.
