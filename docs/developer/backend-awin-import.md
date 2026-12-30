# Awin offers importer (`commands.import_awin_offers`)

One command that reads the promotions and vouchers of the Awin programmes you have **joined** (UK only) and turns
them into **DRAFT** offers for an editor to review. It is backend only: no route, no UI, no OpenAPI change.

```bash
# fastapi_backend/, with AWIN_PUBLISHER_ID and AWIN_OAUTH_API_TOKEN set (and DATABASE_URL unless --dry-run)
uv run python -m commands.import_awin_offers --dry-run      # fetch and validate, write nothing
uv run python -m commands.import_awin_offers                # import
uv run python -m commands.import_awin_offers --limit 100 --max-pages 2 --updated-since 2026-11-01
```

Code: `commands/import_awin_offers.py` (arguments, output, exit codes, Sentry), `app/services/awin_import_run.py` (the
paging loop), `app/services/awin_offer_import.py` (create, refresh, edit protection, audit),
`app/services/awin_promotions.py` (one item as untrusted input), `app/services/awin_shape_report.py` (the names-only
shape report of `--show-shape`), `app/services/awin_offer_mapping.py` (item to rows,
slugs, the edit fingerprint), `app/repositories/awin_import.py` (SQL), `app/core/awin_client.py` (the HTTP client),
`app/core/call_limiter.py` (the 20-per-minute limiter), `app/core/plain_text.py` (HTML and control-character
removal), `app/models/platform/catalogue_import.py` and migration `0004` (provenance tables).

The same client also reads Awin's transaction report for revenue (a separate command, `commands.import_awin_reports`,
see [backend-network-reports.md](backend-network-reports.md)); this one never touches revenue.

> **Not verified against the live Awin API.** Everything here was built and tested against fakes
> (`tests/fakes_awin.py`, `httpx.MockTransport`); no request has ever been sent to Awin and the code never uses a real
> token. Awin's documentation ([promotions](https://help.awin.com/apidocs/promotions), read 2026-11-09) does not say
> several things the parser needs; the [assumptions](#unverified-assumptions-the-first-dry-run-confirms-or-breaks)
> below are guesses, written so that a wrong guess fails with a reason code instead of importing something odd. The
> owner's first `--dry-run` with the real token is what confirms them.

## What it never does

- **It never publishes, verifies or features anything.** Every offer is created `DRAFT`, `featured = false`,
  `last_verified_at = null`, no freshness label. Nothing in the importer calls a lifecycle action.
- **An imported draft cannot be published until an editor acts.** It sits in a disabled category named "Imported
  (uncategorised)" on an inactive merchant and is unverified, so `publish_blockers` returns `category_disabled`,
  `merchant_inactive` and `not_verified` until an editor picks a real category (enabled), activates the merchant and
  verifies the offer. A test drives the real admin publish path and asserts exactly those three.
- **It never overwrites an editor's work** (see [edit protection](#edit-protection)).
- **It never requests anything but the promotions endpoint**, never a tracking link or a merchant site.
- **It never prints, logs or sends** a URL, the token, a voucher code or advertiser copy. Skipped items are logged as
  a promotion id (an integer) and a reason code.

## Settings

| Variable | Notes |
| --- | --- |
| `AWIN_PUBLISHER_ID` | Positive integer. Optional for the app (a blank value means unset). |
| `AWIN_OAUTH_API_TOKEN` | `SecretStr`, trimmed; a value with whitespace inside stops startup (without echoing it). Optional for the app. |

Both are in `fastapi_backend/.env.example` with no values. The command exits **2** naming the missing variable when
either is empty (a `--dry-run` also needs them: it calls the API). The token is **only** ever sent in an
`Authorization: Bearer` header. Awin also accepts an `accessToken` query parameter; it is never used. The API host
(`https://api.awin.com`) is a constant, not a setting.

## Flags and exit codes

| Flag | Default | Meaning |
| --- | --- | --- |
| `--dry-run` | off | Fetch and validate, write nothing, open no database connection, print counts. |
| `--limit N` | 500 (1 to 5000) | Most promotions read in one run (valid or not). The page size follows it, within Awin's 10 to 200. |
| `--max-pages N` | 10 (1 to 50) | Most pages fetched. Awin allows 20 calls a minute, so 50 pages take about 2 minutes (20, 20 and 10 calls). |
| `--max-seconds N` | 1200 (1 to 86400) | Time limit for the **whole run**, fetching and writing. On expiry the run fails (`run_deadline`, exit 1; stderr says "already committed and kept (at least)" because a batch cancelled inside its own commit may be committed and not counted) and what was committed stays; a rerun carries on. |
| `--updated-since YYYY-MM-DD` | unset | Only promotions Awin updated since that date (exactly that shape). |
| `--membership {joined,notJoined,all}` | `joined` | Which programmes to ask Awin for. **Dry run only**: with any value but `joined` and no `--dry-run` the command exits 2. See [the probe](#the-dry-run-probe-membership-and-show-shape). |
| `--show-shape` | off | After the counts, print counts and a bounded set of key, host, path and date-outline labels of what Awin returned (never values; see the probe section). **Dry run only**: without `--dry-run` the command exits 2. |

| Exit | Meaning |
| --- | --- |
| `0` | The run completed. Skipped items and a stop at a limit do **not** change this. |
| `1` | The run failed. stderr names the stage and a reason code or error **type** (never text) and how much had been committed; those batches stay committed and a rerun carries on. One Sentry event is sent (below). |
| `2` | Bad arguments (out of range, unknown flag or `--membership` value, a malformed date, `--membership` other than `joined` or `--show-shape` without `--dry-run`) or missing `AWIN_*` settings. Checked before the settings are read and before any client or database unit is built. |

stdout is counts only:

```
import-awin-offers: fetched 45 promotion(s) in 1 page(s); 41 valid, 4 skipped.
import-awin-offers: created 30, updated 5, unchanged 5, source changed and not applied 1, skipped 4.
import-awin-offers: skipped by reason: not_joined 2, tracking_host_not_allowed 2.
```

A dry run adds a line naming the filters sent (for example `filters sent: membership=joined, type=all, status=active,
regionCodes=GB`), so a result of 0 explains itself; with `membership=joined` and nothing returned it also points at the
probe below. A real run prints no filters line.

"Valid" counts items that passed validation; an item skipped later as `slug_unavailable` is counted in both
"valid" and "skipped".

Skip reasons (`SkipReason`): `invalid_item`, `invalid_id`, `unsupported_type`, `invalid_advertiser`, `not_joined`,
`invalid_title`, `invalid_text`, `field_too_long`, `invalid_start_date`, `invalid_end_date`, `invalid_window`, `ended`, `invalid_url`,
`source_url_on_tracking_host`, `missing_tracking_url`, `invalid_tracking_url`, `tracking_host_not_allowed`,
`tracking_shape_unrecognised`, `tracking_owner_mismatch`, `tracking_destination_mismatch`, `region_mismatch`, `invalid_voucher`, `duplicate_in_feed`, `slug_unavailable`.

## How a run works

1. Request page 1 (`POST /publisher/{id}/promotions`, filters `membership=joined`, `type=all`, `status=active`,
   `regionCodes=["GB"]`, optional `updatedSince`, `pagination {page, pageSize}`). `membership` is another value only
   in a dry run (see the probe below); `run_import` refuses a run that writes with any value but `joined` before the
   first fetch (`membership_not_joined`: nothing fetched, nothing written), so importing programmes you have not
   joined is impossible, not only unreachable from the command line.
2. Treat every item as untrusted (`parse_promotion`, below), drop duplicates, then write the valid ones in
   **batches of 50**, each in its own database transaction that commits once. A failure stops the run; earlier batches
   stay. A rerun is idempotent, so it carries on.
3. Stop when a page is empty; or, when the response said how many pages exist (`pagination.totalPages`), when this
   was the last (the total is believed over a short page); or, when it did not, when a page holds fewer items than
   asked for. Also stop when `--limit` items were read or a page was cut by it (`stopped at --limit`), or
   `--max-pages` pages were fetched while the last was full (`stopped at --max-pages`). A page whose promotion ids were all seen on earlier
   pages is not trusted: the run fails with `pagination_repeat`.

Concurrent runs take turns: each batch starts with `pg_advisory_xact_lock`, so two runs can never both create the same
offer (tested with two simultaneous runs). Nothing schedules the command; run it by hand or add a schedule (a daily
run would do). It needs outbound HTTPS to `api.awin.com`, `DATABASE_URL`, and optionally `SENTRY_DSN`.

## Validation of each item

`parse_promotion` returns a `Promotion` or a `Rejected(reason)`; a rejection never carries the item.

- **Types:** ids are positive integers (not strings or booleans), `type` is `promotion` or `voucher`,
  `advertiser.joined` must be the boolean `true` (`false` is `not_joined`, anything else `invalid_advertiser`).
- **Text** (`app/core/plain_text.py`): tags removed by a small linear scanner (not `html.parser`, which takes
  quadratic time on input like `"<a " * 6000`; re-run on its own output so `&lt;b&gt;` cannot come back as markup;
  `script` and `style` content dropped), entities decoded once, NFC, control characters and zero-width or
  bidirectional formatting characters dropped before and after stripping (so `<` + zero-width space + `script`
  cannot glue into a tag), a final step deleting any `<` that still starts something tag-like, whitespace collapsed. Lengths are the admin
  API's (title 200, summary 300, paragraph 2000 and at most 20 of them, terms 500): longer text is cut on a word with
  an ellipsis, text over 20,000 characters rejects the item (`field_too_long`), a title or advertiser name that is empty
  after cleaning rejects it. Only plain text is stored.
- **Dates** (`startDate`, `endDate`; FREEJ-66): an ISO 8601 instant that names one moment, and nothing else
  (`parse_instant`). `YYYY-MM-DD`, then `T` or a single space, then `HH:MM:SS` (seconds required), an optional fraction of
  1 to 9 digits (cut to microseconds), then either no zone (read as UTC), `Z`, or an offset `+HH:MM`, `+HHMM`, `-HH:MM`
  or `-HHMM` (hours at most 23, minutes at most 59), which is converted to UTC. Refused: a date alone, a time without
  seconds, a number or an epoch (as a number or a string of digits), any other text, an out-of-range component, a
  lowercase `t` or `z`, an hour-only offset, and a year outside 2000 to 2100 (as written, and again after conversion to UTC). A start that is refused
  is `invalid_start_date`, an end that is refused `invalid_end_date` (the start is reported when both fail). An end not
  after the start is `invalid_window`; an end already passed is `ended`; both are judged on the UTC instants. Missing
  or empty is open. The transaction report parser keeps the strict rule (`parse_utc_timestamp`: `T`, no offset), see
  [backend-network-reports.md](backend-network-reports.md).
- **URLs:** `url` (optional) and `urlTracking` (required) go through `validate_https_url`. `urlTracking` must also be on
  an Awin host via `affiliate_hosts` (`awin1.com` and subdomains; `awin1.com.evil.example`, `evilawin1.com`, other
  networks' hosts and user-info or port tricks are refused). `url` must not be on any network's tracking host.
- **Regions:** the request asks for GB; an item that says it is for somewhere else is `region_mismatch`.

## What is written

| Thing | Value |
| --- | --- |
| Offer status, `featured`, `last_verified_at`, `freshness` | `DRAFT`, `false`, `null`, `null` |
| `offer_type` | `VOUCHER` for both `voucher` and `promotion` (the closest existing type). Never `FREE_SAMPLE`; an editor changes it if the offer is something else. |
| Postage, card | `postage_kind = CHECK_TERMS`, no amount; `requires_card = false`. Nothing is claimed that the feed does not say. |
| Title, summary, description | The cleaned title; the first paragraph of the description (or the title); the description paragraphs. |
| `eligibility` | The promotion's terms, or "See the offer terms on the merchant's site before you claim." |
| `availability` | A fixed "Listed for UK customers. Check the merchant's terms for dates and exclusions." |
| Image | Placeholder: tint `cream`, label = the advertiser name (40 characters), neutral alt text ("Illustration of an offer"). |
| `start_at`, `end_at` | The parsed dates (see the assumption about the end date). |
| `source_url` | The promotion's own `url`. |
| `publisher_notes` (internal, never serialised) | "Imported from Awin (promotion N). Awin type: promotion (no code); choose the offer type. Review every field before publishing." A voucher says "voucher (code listed at Awin, not stored: add it by hand)" or "voucher (no code listed)". Both Awin types import as `VOUCHER`, so this line is how the editor learns which it was. |
| Affiliate link | One `awin` link, `destination_url` = `urlTracking`, active, only after the link is pinned to our publisher id and the advertiser (see [the tracking link](#the-tracking-link-is-pinned)). Never rewritten in place by a later run. |
| Slug | The title slug plus `-<promotionId>` (for example `10-off-everything-1001`), else `awin-<id>`. Generated once and never changed, so it is stable for one promotion. A slug taken by a person's offer falls back to `awin-<id>`; if that is taken too the item is skipped (`slug_unavailable`). |

**Voucher codes are not stored.** The offer model has no field for one, and putting a code in free text would hide it
from review. A voucher with a code only gets a line in `publisher_notes` saying one exists at Awin. The editor adds the
code by hand. A change of code alone is therefore not seen as a change at the source.

### Category and merchant

- **Category.** `offers.category_id` is `NOT NULL` and the constraint is untouched. The importer creates (once, at
  run time, audited) the category "Imported (uncategorised)", slug `imported-uncategorised`, `enabled = false`, and puts
  every draft in it. It is disabled, so a draft in it cannot be published (`category_disabled`) and it is not shown on
  the site. If it is ever found enabled, the importer refuses to run (`import_category_enabled`) rather than create
  offers that could be published into a public category. It is created by the command rather than by the migration so
  that the downgrade needs no data handling.
- **Merchant.** `merchant_imports` maps an Awin advertiser id to a merchant (by id, never by name). A new advertiser
  gets a new merchant: `active = false` (so `merchant_inactive` blocks publishing), the cleaned advertiser name, no logo
  and **no website**: the editor sets it when activating the merchant (a `direct` affiliate link may only point at the
  merchant's website host, so that host is an editor's decision, not a feed value). The slug is always the name plus the
  advertiser id (for example `acme-stores-77`), else `awin-advertiser-<id>`, so an import never reserves a bare brand
  slug. An existing merchant with the same name is **never reused or touched**. Merchants are created once and never
  refreshed or activated by a later run. A promotion id that later arrives under a different advertiser is not
  refreshed under the old merchant (see below).

## Provenance model

Two new tables (migration `0004`, models in `app/models/platform/catalogue_import.py`), chosen over nullable columns on
`offers` and `merchants` so the catalogue tables are untouched and the importer's bookkeeping can change on its own:

- `offer_imports`: `provider`, `external_id` (the promotion id), `offer_id` (FK, cascade, unique), `source_hash`,
  `applied_source_hash`, `applied_content_hash`, `applied_at`, `source_changed_at`. Unique `(provider, external_id)`.
  CHECKs: provider matches `^[a-z][a-z0-9_]{0,39}$`, external id 1 to 64 characters, each hash 64 characters.
- `merchant_imports`: `provider`, `external_id` (the advertiser id), `merchant_id` (FK, cascade, unique). Unique
  `(provider, external_id)`.

The downgrade drops both tables (offers and merchants stay; a later import would recreate the promotions as new
drafts), so run it only on a throwaway database or before any import.

## Edit protection

An offer's row in `offer_imports` says whether the offer is still an untouched import:

- `source_hash` is the latest source content seen (the **normalised** promotion, hashed, so an unused key appearing in
  the response never counts as a change). `applied_source_hash` is the source content the offer currently reflects.
- `applied_content_hash` is a **fingerprint of the offer and its links as the importer left them**: every field an
  editor can change (`EDITABLE_FIELDS`) **except `commercial_basis`** (see below), plus `status` and `last_verified_at`, plus each link's provider, destination,
  tracking id and active flag (not ids, slugs or timestamps).

Imported offers are written with `commercial_basis` **`AFFILIATE`** (commission through the network); an editor may change
it. The importer writes it once, when it creates the draft, and a refresh never rewrites it. It is left out of the
fingerprint on purpose: including it would change every stored hash and mark every existing import as edited. The create
audit row carries it.

On each item the importer compares hashes, in this order:

| Situation | Result |
| --- | --- |
| No provenance row | Create (`created`). |
| `source_hash` equals the new hash | Nothing is written (`unchanged`). A second run changes nothing, not even `updated_at`. |
| Source changed, the offer is `DRAFT` **and** has exactly one link **and** its fingerprint equals `applied_content_hash` **and** that link's destination equals the new tracking URL **and** the offer's `source_url` equals the item's `url` **and** the merchant mapped from the item's advertiser id is the offer's merchant | Refresh the imported **text** fields, re-store both hashes (`updated`). A link is never rewritten. |
| Source changed (or a marker is pending), anything else (edited, published, expired, archived, **or only the tracking URL moved, or the advertiser changed**) | **Content is never written.** `source_hash` is updated and `source_changed_at` is set (`source_changed`, audit `admin.offers.source_changed`), so a later review queue can list `WHERE source_changed_at IS NOT NULL`. If the source returns to what the offer reflects, the marker is cleared; if the editor reverts every edit, the next run
refreshes the offer with the pending source. A change already recorded is not noted or audited again. |

The fingerprint lives in `app/services/offer_fingerprint.py` (`fingerprint`, `FINGERPRINT_FIELDS`, `FINGERPRINT_VERSION`), next to the
admin API's `review_token`, which is a separate, wider hash (it adds link ids and order, the merchant and the category), so
changes to the token never touch the hashes stored here. `tests/services/test_offer_fingerprint.py` pins the digest of a
known offer. Bumping `FINGERPRINT_VERSION` makes every stored fingerprint stop matching: nothing is refreshed until a
person edits and reverts.

**Why a fingerprint and not `updated_at`.** `updated_at` also moves for the importer's own writes and for housekeeping
that is not an edit (expiry, `last_verified_at` bookkeeping), so comparing it would either miss edits or treat every
refresh as an edit. The fingerprint changes exactly when a person changes what the offer says or where its links go.
Editing any field, adding or deactivating a link, choosing a category, verifying the offer or changing its status
all end the import's right to overwrite it. (Choosing a category counts: an editor who has done that has started
reviewing it.) A test per editable field proves it, a pinned list of the fingerprinted fields (`FINGERPRINT_VERSION`) makes adding an
editable field a deliberate change (stored fingerprints would stop matching, which fails safe: nothing is refreshed),
 an e2e test edits through the real admin service, and another holds
the offer's row lock as an editor would: the importer waits for it and then judges the saved offer.

## The tracking link is pinned

`validate_https_url` and the Awin host allowlist only prove a link is on an Awin host. `awin_tracking.tracking_problem`
pins the link itself (fail closed; the shapes are an [unverified assumption](#unverified-assumptions-the-first-dry-run-confirms-or-breaks)):

- No fragment; the path is `/cread.php` (`awinmid` = advertiser id, `awinaffid` = publisher id) or `/awclick.php`
  (`mid` = advertiser id, `id` = publisher id).
- The query is parsed strictly (no `;` separators, no malformed pairs) and **every parameter name must be on an
  allowlist**, exact and case-sensitive after decoding: the shape's two id names, the deep-link names `ued` and `p`
  (the same for both shapes) and the passive names `clickref`, `clickref2` to `clickref6`. Any other name (`UED`,
  `ued[]`, `AwinAffId`, `awinaffid[]`, a name with a space, a parameter nobody listed) is
  `tracking_shape_unrecognised`, so no look-alike of an id or deep-link parameter can sit beside a valid one. Passive
  values must match `[A-Za-z0-9_.-]{0,64}`.
- Each id parameter appears exactly once; the publisher one equals `AWIN_PUBLISHER_ID` and the advertiser one equals the
  item's advertiser id (`tracking_owner_mismatch` otherwise).
- A deep link is read from **whichever** deep-link name carries it, on either shape. More than one in total is refused
  (`tracking_shape_unrecognised`); the one there must be a clean https URL, not on any network tracking host, and on the
  same host as the item's `url` (`www.` may differ), else `tracking_destination_mismatch`.
- An item **without** a `url` cannot vouch for a deep link, so a deep link on such an item is
  `tracking_destination_mismatch`. No `url` and no deep link is accepted.
- A later source change that only moves the item's `url` (or the tracking URL) is never written over an untouched
  draft: it leaves a source-change marker (`admin.offers.source_changed`) for the editor.

A genuine link that carries a parameter that is not listed is **skipped** with `tracking_shape_unrecognised` and shows in
the dry-run report; the allowlist is extended in a reviewed change, never relaxed.

## Audit

Every create, refresh and source-change marker writes an `audit_logs` row through
`AuditService.record_system_action` (the path `check_offer_health` uses): `user_id` is null and `metadata.actor` is
`commands.import_awin_offers`. Actions reuse the admin vocabulary: `admin.categories.create`,
`admin.merchants.create`, `admin.offers.create`, `admin.offer_links.create`, `admin.offers.update` (with
`details.reason = source_refreshed` and the field names, never the text) and `admin.offers.source_changed`. Rows hold ids,
enums, slugs, counts and a link's destination **host**; never a title, description, terms, a full URL, a code or a
token (a test greps the stored rows). A slug is a lossy copy of the words it was made from (an offer slug of its title,
a merchant slug of the advertiser name), the same as the admin create rows already hold.

## Reporting and Sentry

A failed run (exit 1) sends **one** event, `Awin offers import run failed`, level `error`, context `awin_import`:
`stage`, `cause` (a reason code or an exception type name), `dry_run`, page and item counts, the outcome counts and the
skip-reason histogram. Nothing in it can hold a URL, copy or token. A run that completes sends nothing. Sentry is
started only **after** every request has finished (`report_to_sentry`, like `check_offer_health`), because the SDK's httpx
integration would otherwise record each request. A test asserts it is not initialised while the client is called.
Without `SENTRY_DSN` nothing is sent; if sending fails stderr names the error type and the exit code is unchanged.

## The HTTP client (`app/core/awin_client.py`)

httpx, fixed host, TLS verification on, `trust_env=False` (proxy variables ignored), redirects **not followed** (a
redirect is `redirected`; following one would carry the header elsewhere), timeouts (connect 5 s, read 20 s, write 10 s,
pool 5 s) and a 30 s deadline per attempt, a 4 MiB response cap enforced while streaming over an unencoded body (`Accept-Encoding: identity`, and a response with any other `Content-Encoding` is refused as `unsupported_encoding`, so the cap counts real bytes), error bodies never read.
Failures become a reason code and nothing else (`AwinError`): `auth_failed` (401 or 403: stop at once), `rate_limited`
(429), `server_error` (5xx), `timeout`, `connection_error`, `tls_error` (not retried), `client_error` (other 4xx),
`redirected`, `unexpected_status`, `response_too_large`, `unsupported_encoding`, `invalid_json`, `unrecognised_response`. Only 429, 5xx,
timeouts and dropped connections are retried: at most 4 attempts, backoff 1, 2, 4 seconds, `Retry-After` honoured (whole
seconds, capped at 60 s). The error is raised outside the `except` block, so it has no `__cause__` or `__context__` that
could hold a library message.

**Throttle.** Awin allows 20 calls a minute per user. `SlidingWindowLimiter` guarantees no more than 20 calls in any
60 seconds (checked in tests with a fake clock over hundreds of calls and concurrent callers), and **every attempt,
retries included, passes through it**. The limit is per Awin user, so another tool using the same token shares it; a
429 is retried, then reported.

## Unverified assumptions the first dry-run confirms or breaks

> **2026-11-10: the first real dry run** (`--dry-run --limit 20 --max-pages 1`) exited 0 with `fetched 0 promotion(s) in
> 1 page(s); 0 valid, 0 skipped`. That confirmed the token, the publisher id and the envelope (assumption 1, at least for
> an empty page), and that the account has **no joined programme** with an active UK promotion. It returned no item, so
> assumptions 2 to 11 are **still unverified**. The probe below exists to look at items from programmes that are not
> joined.

Awin's page does not document these. Each is handled defensively; the **first dry-run** shows which are true.

1. **Response envelope.** The parser accepts a bare JSON list, or an object whose `data` is a list with an optional
   `pagination.totalPages` (a non-negative integer, used only as a hint to stop early). Anything else fails as
   `unrecognised_response` (nothing is guessed). *If the real envelope is different, the dry-run fails on page 1.*
2. **Last page.** Assumed to be an empty or short page (fewer than `pageSize` items). If Awin keeps returning full pages
   past the end, the repeat check stops the run (`pagination_repeat`); if it returns a short page before the end the run
   stops early silently, which only an item count against Awin's UI would show.
3. **`page` is 1-based** and `pageSize` can be any value 10 to 200 (the documented range).
4. **Item shapes and types.** `promotionId` and `advertiser.id` are integers, `advertiser.joined` a boolean,
   `regions.list[].countryCode` upper-case, dates an ISO 8601 instant (Awin documents `YYYY-MM-DDT00:00:00.000`, UTC; the
   parser also takes a space for the `T`, a `Z` and an explicit offset, see Dates above). An item that differs is
   skipped with a reason code, so a wrong assumption shows as a skip count (for example everything
   `invalid_start_date`, `invalid_end_date` or `invalid_id`). *The first real dry run that read joined programmes (`membership=joined`,
   GB) fetched 10 promotions and skipped all 10 as `invalid_date` (the single code the importer used then), so the real
   date shape is not the documented one and was not known. FREEJ-66 widened the parser and made `--show-shape` print the
   outline of `startDate` and `endDate` so the next run shows the shape; until a real run reads valid items, the date
   format is still unverified.*
5. **`endDate` semantics.** Read as the instant given in UTC. If Awin means "through the end of that day", a promotion
   on its last day is skipped as `ended` (a midnight end date has already passed), and an imported offer is treated as
   ending up to a day early (the expiry job would expire a published one early). Check one real promotion.
6. **`urlTracking` host and shape.** Assumed to be on `awin1.com` (or a subdomain), the one host the allowlist holds, which is
   itself unverified. If Awin uses another domain, every item is skipped as `tracking_host_not_allowed` and nothing is
   imported; fix by adding the confirmed host to `PROVIDER_HOSTS` in a reviewed change
   ([freejoy-affiliate.md](freejoy-affiliate.md#provider-host-allowlist)), never by relaxing the check. The link's *shape* is a second assumption, below (11).
7. **`url` is the merchant's own page** (not a tracking URL). It becomes `source_url`, and the tracking link's deep link must point at the same host.
8. **A `voucher` object exists only on vouchers, `code` may be null**, and `voucher.code` is a string when set.
9. **Error status codes.** 401 or 403 mean a bad token, 429 a throttle; error bodies are never read, so their shape does
   not matter.
10. **`updatedSince`** filters on a date Awin maintains and takes `yyyy-MM-dd`.
11. **The shape of a tracking link** (`app/services/awin_tracking.py`). Awin's promotions documentation says nothing about
    the URL. The importer assumes the two shapes Awin links are commonly written in: `/cread.php` with `awinmid`
    (advertiser id) and `awinaffid` (publisher id), or `/awclick.php` with `mid` and `id`, with an optional deep link in
    `ued` or `p` and optional `clickref` to `clickref6`, and **no other parameter**. **Unverified against live Awin.** If real
    links differ, or carry a parameter that is not listed, the item is skipped as `tracking_shape_unrecognised` and shows
    in the dry-run report. See [the tracking link](#the-tracking-link-is-pinned).

### The dry-run probe (`--membership` and `--show-shape`)

`--dry-run --membership all --show-shape` asks Awin for the promotions of **all** programmes, joined or not, and
describes the shape of what comes back. Nothing is written, no database is opened, and the flags are refused without
`--dry-run` (exit 2, before the settings are read); the service also refuses a real run for any membership but
`joined`, because a tracking link only works for a joined programme.

`membership` takes the three values Awin's [promotions documentation](https://help.awin.com/apidocs/promotions) lists
(read 2026-11-10): `joined`, `notJoined` and `all`. The importer itself sends `joined`, the default.

The shape report prints **counts, reason codes and a bounded set of labels**, not values. It is built to leak as little
as possible from data it does not control, and this is exactly what it can print:

- counts: pages, items, items that are not objects, `urlTracking` / `url` values that are missing, too long (over the
  importer's `MAX_URL_LENGTH`) or without a valid host, and how many items have `advertiser.joined` true, false, or
  missing or not a boolean;
- the envelope (a bare list, or an object with `data`) and, for object pages, on how many `pagination.totalPages` was
  present and on how many it was usable (a non-negative integer);
- **object keys** (top level, and one level under `advertiser`, `voucher` and `regions`) and **query parameter names**
  of `urlTracking`, but only a name that is letters and underscores with at most two trailing digits (`NAME_SHAPE`).
  Every other name (an id, a code, a sentence, an empty name) is only counted, on a separate line
  `<list>, other names (not printed): N`;
- the **path** of `urlTracking`, as it is only when it is one the importer knows (`/cread.php`, `/awclick.php`); any other
  path as an outline (letters `a`, digits `9`, `/ . - _` kept, anything else `?`: `/a/424242/77/cread` prints
  `/a/9/9/a`);
- the **hosts** of `urlTracking` and `url`, as they are (they are compared with `PROVIDER_HOSTS`), but only when the host
  passes the importer's own hostname grammar and is at most 253 characters; anything else counts as unreadable. The
  publisher id is replaced by `#` and any run of five or more digits is masked as `#`;
- the **schemes** of `urlTracking` (through the name rule), and counts of `urlTracking` values that the importer's
  `validate_https_url` accepts (N of the object items), that carry a fragment, or whose query is not strictly parseable
  (the importer refuses all three);
- the outcome of the importer's own tracking-link check, **as if the programme were joined**, per reason code
  (`accepted`, `tracking_host_not_allowed`, `tracking_shape_unrecognised`, ...). Items of programmes you have not joined
  are skipped as `not_joined` before that check, so the skip counts alone cannot show these;
- the **date outlines** (FREEJ-66) of `startDate` and `endDate`, each a sorted set of `outline xCOUNT` pairs on the
  lines `startDate outlines` and `endDate outlines`. An outline has its own small vocabulary, because a date needs
  nothing more: a digit is `9`; a run of ASCII letters is itself only when it is a single `T`, `Z`, `t` or `z`, and
  otherwise `a`; `-`, `:`, `.` and `+` stay; exactly one space is `_`; everything else (a tab, a no-break space, `/`,
  `_`, `[`, `]`, `%`, `<`, `>`, a control character, any non-ASCII character) is `?`. So `2026-11-01T00:00:00.000`
  prints as `9999-99-99T99:99:99.999`, `2026-11-01 00:00:00` as `9999-99-99_99:99:99` and an offset `+01:00` as
  `+99:99` (a space in its place would be `_99:99`). A value that is not a string prints as `<null>`, `<int>`,
  `<float>`, `<bool>`, `<object>` or `<array>` (`<other>` for a type JSON cannot produce, which does not happen in
  practice), a key that is absent as `<missing>` and an empty string as `<empty>`. The value itself is never
  printed: a word, a code or a URL in a date field collapses to `a` and `?` (`SAVE20NOW` is `a99a`,
  `https://evil.example/claim-prize` is `a:??a.a?a-a`), and `<` and `>` cannot come out of a value, so a string
  cannot forge a marker. The sets use the same caps as the others (40 shown, `(+N more)`; 1000 tracked,
  `(+N or more)`; 60 characters per outline).

It never prints the token, the publisher id, a query value, a fragment, user info, a port, a voucher code, a title, a
description, terms or a full URL. Every other label is made of `A-Z a-z 0-9 . _ - / [ ] % :` (and `#` from the mask; the date outlines above use their smaller set), so a
response cannot put a space, comma, parenthesis, backtick, `@`, angle bracket, control character or line break into a
line, and no name can imitate the `(none)` marker. Each printed set is sorted and holds at most 40 labels
(`MAX_ENTRIES`, then `(+N more)`), each label at most 60 characters (`MAX_NAME_LENGTH`); each set the report tracks stops
growing at 1000 (`NAME_CAP`) and then says `(+N or more)`. No page is kept: the collector reads each page as it is
fetched.

**Residual risk.** A host is printed (a merchant, or a short-link service), and so is a short alphabetic token that
happens to sit in a name position. The skip log lines that appear before the report (`awin item skipped:
promotion_id=...`) carry promotion ids, so a whole-terminal paste is not "names only"; paste only the `shape:` lines.
`items in the fetched pages` counts every item in the pages that were fetched, which can be more than `fetched N` in the
first line when `--limit` cut a page. If the report cannot be built it prints `shape: not available (<ExceptionType>).`
and the counts and exit code are unchanged; if the run fails after some pages, the shape of those pages is printed under
`partial: N page(s) before the failure` and the exit code is still 1. Code: `app/services/awin_shape_report.py` (the
collector and pure helpers) and `commands/awin_shape_print.py` (formatting).

### The owner's first run (a real token is an owner step)

1. Put `AWIN_PUBLISHER_ID` and `AWIN_OAUTH_API_TOKEN` in `fastapi_backend/.env` (never commit it).
2. `uv run python -m commands.import_awin_offers --dry-run --limit 20 --max-pages 1`. It touches no database. The output
   names the filters sent; `fetched 0` with `membership=joined` means the account has no joined programme with an
   active UK promotion (this is what the 2026-11-10 run returned).
3. **The probe, when step 2 returns nothing:**
   `uv run python -m commands.import_awin_offers --dry-run --membership all --show-shape --limit 20 --max-pages 1`.
   Read the shape lines against the numbered assumptions below:
   - `envelope` and `pagination.totalPages` (present, usable) check assumption 1 (and, with the number of items, 2);
   - `item keys`, their `other names` count and `advertiser.joined: true/false/missing` check 4 (an `advertiser.joined`
     of `false` is expected for programmes you have not joined, so this probe cannot show a `true`);
   - `voucher keys` check 8, `regions keys` the region shape in 4;
   - `urlTracking hosts` check 6 (compare with `PROVIDER_HOSTS`: a short-link host there means the tracking host
     assumption is wrong); `urlTracking paths` (the outline of an unknown path shows how the real one is built),
     `urlTracking query parameters` and its `other names` count check 11;
   - `urlTracking schemes`, `accepted as an https URL: N of M`, `with a fragment` and `not strictly parseable` show what
     the importer would refuse before any shape check (6 and 11), and `importer check, as if joined` runs the
     importer's own tracking-link check on every item and counts the reason codes, which the skip counts cannot show
     while the items are `not_joined`: `accepted` for all of them would support 6 and 11 for these links;
   - `url hosts` check 7 (a merchant host, not a tracking host);
   - `startDate outlines` and `endDate outlines` check the date shape in 4: `9999-99-99T99:99:99.999` is the documented
     shape; any other outline is what Awin really sends, and tells whether the parser (Dates above) already accepts it
     or needs another shape. `<null>` and `<missing>` are open-ended dates, not failures.

   Values are not shown, so 4's id format, 5, 9 and 10 stay unverified until a joined programme returns items,
   and the dry-run skip counts (`invalid_start_date`, `invalid_end_date`, `invalid_id`, `ended`) are what check them. Items of programmes you have not joined should
   be skipped as `not_joined`, so expect `0 valid`.
4. With joined programmes, read the counts. Exit 0 with mostly `valid` means 1, 3 and 4 held. `unrecognised_response` breaks 1;
   `invalid_start_date`, `invalid_end_date` or `invalid_id` breaks 4 (the date outlines from `--show-shape` show which shape); `tracking_host_not_allowed` breaks 6; `tracking_shape_unrecognised`,
   `tracking_owner_mismatch` or `tracking_destination_mismatch` in numbers break 11 (or the publisher id is wrong);
   `auth_failed` is the token or publisher id.
5. Only then run it without `--dry-run` against a database you own, then open the admin offers list: the drafts are in
   "Imported (uncategorised)".

## Known limits

- **The text of an untouched draft can still be refreshed during a review, but it can no longer be approved unseen.**
  An editor who has read an imported draft may find the importer rewrote its title, summary, description, terms or dates
  (it was still an untouched import) before they clicked verify. A moved tracking link is never written, but text can
  be. Since FREEJ-47 the admin verify and publish actions require the offer's `review_token` (a hash of the offer, its links, its merchant and
  its category, see [backend-admin-catalogue.md](backend-admin-catalogue.md#the-review-token))
  and answer 409 `offer_changed`, writing nothing, when any of them changed since the editor loaded it. The
  importer takes the offer row lock before it refreshes, as the transition does before it compares, so the two cannot
  interleave. The editor reloads, reads the refreshed text and verifies again. It remains kinder to the editor not to run
  the importer while drafts are being reviewed: each refresh costs them a reload.
- **Growth.** Nothing bounds the number of drafts and merchants across runs, only within one: a run creates at most
  `--limit` new offers and merchants (the item cap). Repeated runs against a feed that keeps adding promotions keep adding
  drafts.
- **A server-side page-size cap would end a run quietly.** If Awin returns fewer items per page than asked for and the
  response has no `pagination.totalPages`, the run reads a short page as the last one, stops after page 1 and exits 0
  (a `totalPages`, when present, is believed over a short page).
- **Not in the feed any more.** An offer whose promotion has left the feed (ended, left the programme) is not
  archived or expired by this command; drafts stay drafts, and published offers still expire through
  `check_offer_health` when their `end_at` passes.
- **An item that stops validating** (for example its tracking host changed) is skipped and counted; its existing offer is
  left alone and **not** marked as changed.
- **The review queue reads the marker** (see [the review queue and the importer's hashes](#the-review-queue-and-the-importers-hashes)).
  There is still no admin action to map an advertiser to an existing merchant, so an editor who wants an existing
  merchant changes the offer's merchant and leaves the imported one inactive.
- **No public exposure.** Drafts are never in the public catalogue. The holding category is hidden only because it is
  disabled: an admin who enables it by hand would make every draft in it eligible to publish (the importer then refuses
  to run, but does not undo that).
- `HASH_VERSION` (in `awin_promotions.py`) must be bumped when the normalisation changes; after a bump every promotion
  reads as changed once (untouched drafts refresh, edited offers get a marker).
- Copy is the merchant's, not original editorial writing: the editor reviews it before publishing.

## The review queue and the importer's hashes

The admin API ([backend-admin-catalogue.md](backend-admin-catalogue.md#review-queue)) lists the offers that *need
review*: imported offers (an `offer_imports` row) that are drafts or whose `source_changed_at` is set, never archived,
never an offer made by hand. `source_changed_at` is the importer's flag; the admin's **dismiss source change** is the
only other thing that writes it.

**What dismissing writes.** Only `source_changed_at = NULL`. `source_hash`, `applied_source_hash`,
`applied_content_hash` and `applied_at` stay exactly as they were. The brief for this story proposed also setting
`applied_source_hash = source_hash`; that is not needed and would be wrong, for two reasons found by reading
`_import_one`, `_note_source_change` and `_may_refresh`:

- **Not re-flagged without it.** The first check of `_import_one` is `known.source_hash == digest and
  known.source_changed_at is None` -> `unchanged`, written nowhere. After a dismissal `source_hash` already holds the
  source the editor looked at and the marker is gone, so the next run with the same source returns before any hash
  comparison. A source that differs from it (a newer change) goes to `_reconcile`; an offer that is not an untouched
  import then reaches `_note_source_change`, where the digest differs from `applied_source_hash`, and the marker is set
  again with a new `admin.offers.source_changed` row.
- **`applied_source_hash` means "the source content the offer currently reflects".** A dismissal does not make the
  offer reflect the new source (its text was not touched), so storing the new hash there would make the field false. It
  would also make the importer treat a later return of the source to what the offer really reflects as a change:
  `_note_source_change` clears the marker when `digest == applied_source_hash`, and with the new hash stored that
  comparison would fail and flag a source that is back to normal. Leaving the field alone keeps that rule true.
  Nothing else reads `applied_source_hash` (`_may_refresh` uses the content fingerprint, the status, the link, the
  source URL and the merchant, not this hash).

After a dismissal, then: the same source is `unchanged`; a different source is `source_changed` again (marker set to
that run's time, audited); the source returning to what the offer reflects is `unchanged` with no marker. An untouched
draft is still refreshed when its source changes and nothing else moved. One consequence to know: if the editor reverts
all their edits after dismissing, a pending source change is no longer applied by a later run (the pending change has
been acknowledged), which a marker that stays set would have allowed.
`tests/services/test_awin_offer_import.py` (the importer on the in-memory catalogue) and
`tests/commands/test_import_awin_offers_e2e.py` (a real dismissal through `AdminOfferService`, then two runs against
Postgres) pin all of this.

## The same refresh rule for retailer submissions

The partner API ([backend-partner-api.md](backend-partner-api.md#offer-submissions-freej-58)) applies the rule `_may_refresh` uses: an untouched
draft may be refreshed, anything else only gets a proposal and the marker. The shared part, `is_untouched_draft` (status `DRAFT`, exactly one
link, the stored `applied_content_hash` still equal to `fingerprint(offer, links)`), and `fingerprint` itself live in
`app/core/offer_fingerprint.py`; `_may_refresh` calls it and adds its Awin-only conditions (the tracking URL, the source URL and the
merchant). `app/services/offer_fingerprint.py` re-exports `fingerprint`, so the bytes in `tests/services/test_offer_fingerprint.py` are the
same contract for both writers. Partner rows use provider `partner` in `offer_imports`; the importer only looks up provider `awin`.

## Tests

`tests/core/test_awin_config.py`, `test_awin_client.py` (request shape, header-only token asserted against the URL, logs,
output, `repr`, exceptions and `__cause__`; every status, retry, `Retry-After`, redirect, size cap, malformed JSON, every
envelope, deadlines, `trust_env`), `test_call_limiter.py` (never more than 20 in any 60 s, fake clock),
`test_plain_text.py`; `tests/services/test_awin_promotions.py` (every rejection, look-alike hosts, dates, lengths),
`test_awin_offer_mapping.py`, `test_offer_fingerprint.py` (the fingerprint per editable field, its pinned field list and a pinned digest) and `test_awin_offer_import.py` (create, idempotency, refresh,
the protection cases, merchants, slugs, audit), `test_awin_import_run.py` (paging, limits, batching, failure accounting,
dry run), `test_awin_import_run_membership.py` (a real run with another membership is refused before the first fetch), `test_awin_import_run_ids.py` (a promotion id is logged only when it is in range),
`test_awin_shape_report.py` (content, bounds, sanitising, no value ever printed); `tests/core/test_awin_client_membership.py`
(the filter JSON per membership, the default request body unchanged, the envelope facts);
`tests/commands/test_import_awin_offers.py` (flags, output, exit codes, settings, Sentry content and
ordering), `test_import_awin_offers_probe.py` (the probe flags, their usage errors, the filters line, the printed report); `tests/commands/test_import_awin_offers_e2e.py` against Postgres (migration and constraints, cascades,
downgrade, upserts, audit rows, the real admin edit and publish paths, an importer refresh making an editor's review token stale, simultaneous runs, a failing batch, a held row
lock, and subprocess runs of the CLI with a fake client in a process whose non-loopback connections are blocked,
`tests/commands/awin_cli_runner.py`). The e2e file runs only with `TEST_DATABASE_URL` set to a local `*_test` database.

## Awin product feed importer

`commands.import_awin_products` imports individual products from the publisher product feed as **DRAFT** catalogue records for admin review. Promotions and vouchers continue to use `commands.import_awin_offers`; the two feeds have separate contracts and importers.

```bash
# fastapi_backend/, with AWIN_PUBLISHER_ID and AWIN_OAUTH_API_TOKEN set
uv run python -m commands.import_awin_products --dry-run
uv run python -m commands.import_awin_products
uv run python -m commands.import_awin_products --locale en_GB --limit 100 --max-pages 2
```

The product client uses the documented `GET https://api.awin.com/public/v1/publishers/{publisherId}/products` publisher endpoint. The token is sent only as `Authorization: Bearer`; the publisher account needs product-feed access (Viewer access is sufficient). A documented locale filter is required (`AWIN_PRODUCT_LOCALE`, default `en_GB`); pagination uses `limit` (maximum 100) and `pageToken`/`nextPageToken`. The product API contract and required account access were checked against Awin's publisher products documentation before implementation; no credentials or live request were used for this work.

`--dry-run` fetches and validates without connecting to the database. The default run is bounded to 500 records, 20 pages and 1,200 seconds; hard maxima are 5,000 records, 100 pages and 86,400 seconds. The command prints counts and sanitized reason codes only. An empty response reports the selected locale and advises checking product-feed access or another documented locale.

Records are keyed by provider plus feed product ID and locale. New products stay unpublished. A repeat run refreshes source-managed values only while the draft remains untouched; if source data changes after editorial review, it preserves the editor's content and records a source-change marker for the admin review page. A changed AWIN tracking URL is not silently replaced. The admin page is `/admin/products`; individual publication is an explicit action and requires a valid AWIN tracking URL. The admin can also publish up to 20 selected drafts from the current page with `POST /v1/admin/products/bulk-publish`, sending each product's review token; the response reports each product's outcome independently. Public records are listed at `/v1/catalogue/products`, and the browser goes through the first-party `/go/products/{productId}` route to resolve the destination.

The product persistence model and importer are migration `0009` and `commands/import_awin_products.py`. The importer uses the bounded shared HTTP client (TLS verification, redirects disabled, response caps and call limiting) and does not request advertiser sites or resolve feed product links. `--dry-run` is safe for diagnosis, but it still makes a live Awin API request when real credentials are supplied.
## Daily worker and rollout

The storefront admin Awin page queues runs; it does not call Awin from the browser or start a request-scoped background task. The API under `/v1/admin/awin/import-runs` accepts `POST` (202 and a `Location` status link), paginated `GET`, and `GET /{run_id}`. `offers.read` grants history access; `offers.write` grants queueing dry runs, and live requests also require `offers.publish`. Reuse the optional UUID `request_id` if retrying a submission. A dry run performs no catalogue writes; a live run writes drafts unless the worker's auto-publish switch and all eligibility checks permit publication.

The separate **Scheduled Awin sync** workflow can run at 03:43 UTC when `AWIN_SYNC_AUTO_ENABLED=true` in FastAPI/Vercel backend settings, or by manual dispatch, only from `main`. Automatic mode is off by default and does not replace the `AWIN_SYNC_ENABLED` master processing opt-in. Configure a dedicated `awin-sync` GitHub Environment restricted to `main`, with `JOB_SCHEDULES_API_URL` (the public site origin) and `JOB_SCHEDULES_API_KEY` for the read-only schedule query, `AWIN_SYNC_DATABASE_URL` and `AWIN_OAUTH_API_TOKEN` as environment secrets, and `AWIN_PUBLISHER_ID` as an environment variable. Use `?sslmode=verify-full` and a database role scoped to the queue, import, catalogue and audit writes; it also needs read access to `admin_users` for queued permission rechecks and `app_settings` for publication approvals. Deploy the additive migration and exercise an operator job with that restricted role in non-production. Do not copy these settings to the storefront or repository-wide secrets.

1. Leave `AWIN_SYNC_ENABLED` and `AWIN_AUTO_PUBLISH` unset. Dispatch **probe** using an authorized environment and confirm real read-only access to both Awin sources, joined UK scope and the data shapes/terms needed by the policy. A probe neither writes catalogue records nor consumes the queue. Verify migration and worker behaviour against a non-production database first.
2. Set `AWIN_SYNC_ENABLED=true` only after the probe succeeds. Dispatch **daily** to queue the UTC day's sweep or **queue** for existing requests; inspect the daily results and manually review the imported drafts. Dispatching twice does not create another scheduled job for the same UTC day.
3. Keep `AWIN_AUTO_PUBLISH=false` until the mappings and draft results are approved. Setting it to `true` changes future eligible imports only; previously imported or editor-owned material is not bulk-published. Dry runs never publish, and the worker rechecks operator permissions before starting a queued job.

### Publication approvals

The private `app_settings` row with key `awin_sync.publication_approvals` holds the review decisions. Use a reviewed server-side data change; don't grant the worker permission to write its own approvals. The JSON value is keyed by Awin advertiser ID:

```json
{
  "123": {
    "uk_programme": true,
    "merchant_id": "<existing active merchant ID>",
    "merchant_host": "shop.example",
    "category_id": "<existing active non-import category ID>",
    "product_category": "1234",
    "code_free_vouchers": { "456": "v1:uk:<reviewed source_hash>" }
  }
}
```

Confirm joined UK programme membership and the existing Awin merchant mapping. Pin the exact merchant host (omit a leading `www.`). For products, use the exact Google product category string and review the display data and tracked destination. For a code-free voucher, review the actual promotion and its material restrictions, confirm the explicit UK scope and time window, then prefix the normalized draft's `offer_imports.source_hash` with `v1:uk:`; confirm the latest and applied hashes agree. The attestation applies only to that snapshot. Offers with claims that require a voucher code stay in manual review because the importer does not retain those codes for auto-publication. Successful automated verification is recorded as source validation in the audit trail, not a manual merchant check.

Monitor workflow failures and the admin timestamps for each source. Alert if a source has no successful live fetch within 48 hours or the oldest queued request exceeds one day. Partial results are not success for that source: inspect the reason and dispatch again as appropriate. For an interrupted worker, the next run recovers the expired claim; after two interrupted attempts the job fails and can be requeued. GitHub may delay schedules or disable them after inactivity, so also monitor missing runs independently.

To halt automatic publication, unset `AWIN_AUTO_PUBLISH`; to halt all queue processing also unset `AWIN_SYNC_ENABLED` and cancel any active workflow if necessary. Leave the migration and queue/audit records in place. Review already-published entries through the normal catalogue controls; disabling the worker does not unpublish them.
