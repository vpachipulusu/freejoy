# UK retailer imports

The admin page at `/admin/retailer-imports` manages approved retailer pages, queues
manual work, and shows run history and per-retailer outcomes. The browser does not
call FastAPI directly. The worker, queue, credentials, source mappings, and schedule
are independent of Awin.

**Current rollout: discovery and editorial screening only.** The admin can use
Brave Search to find UK retailer candidates, then approve or skip each result.
Set the backend-only `BRAVE_SEARCH_API_KEY` to enable searches; the key is sent
only in the provider request header. Searches use three fixed UK queries, return
at most twenty results per query, and are limited to two batches per admin every
five minutes. Results are bounded to essential title, snippet, canonical HTTPS
page, and registrable-domain metadata; duplicate domains are merged and the
candidate table is capped at 500 rows.

Search results are untrusted. Candidate approval records an editorial decision
for future onboarding; it does not configure a scraper, fetch a retailer domain,
create a merchant/category mapping, or create a catalogue draft. The existing
production collector still fails closed. See
[UK retailer source approval](retailer-source-approval.md) for candidate
findings and why the evaluated Botasaurus versions are not wired into a live
transport. Do not enable generic scraping or automatic publication.

## Settings and runs

All endpoints are under `/v1/admin/retailer-imports`, behind the normal internal
key, rate limit, and session checks:

| Endpoint | Requirements and behavior |
| --- | --- |
| `POST /discovery/search` | `offers.write`. Calls the fixed UK-targeted search batch, validates HTTPS URLs without fetching them, and upserts candidates by registrable domain. Returns only a bounded count summary. Fails with `503` when `BRAVE_SEARCH_API_KEY` is unset. |
| `GET /discovery/candidates` | `offers.read`. Paginated candidate metadata; optionally filter by `pending`, `approved` or `skipped`. |
| `POST /discovery/candidates/{candidate_id}/approve` | `offers.write`. Records approval for onboarding; it does not activate collection. |
| `POST /discovery/candidates/{candidate_id}/skip` | `offers.write`. Records a skip decision; the status can be changed later by an editor. |
| `GET /retailers` | `offers.read`. Lists approved pages, enabled state and the retailer's last successful write-mode discovery. An empty list means no retailer is approved. |
| `PATCH /retailers/{retailer_id}` | `offers.write`. Set `enabled` and `page_ids`. Requires a nonempty subset of approved IDs to enable a retailer. No URLs or selectors are accepted. Settings changes are audited. |
| `POST /import-runs` | `offers.write`; `offers.publish` also required to turn off `dry_run`. Defaults to `discover` and a dry run. Omit `retailer_ids` for the enabled set, or send a nonempty subset. Send a UUID `request_id` to retry safely under the same operator; changing the options with the same ID returns `409`. Returns `202` with a `Location` header. |
| `GET /import-runs` and `GET /import-runs/{run_id}` | `offers.read`. Paginated history and individual run details. Neither exposes credentials nor raw evidence. |

`discover` can create drafts only. A dry run records projected results without
changing listings, provenance, verification, or validation cursors. The importer
does not infer commercial basis, launch date, or facts from a URL. Each explicit
mapping must name an enabled category and active merchant. The importer creates
genuine product launches separately from Awin catalogue products, preserves
existing listings, and marks conflicting evidence for review.
Imported draft conflicts can block publication. A durable editor disposition
workflow for unresolved contradictions and automatic publication are not enabled.

`validate_published` checks only offers with retailer-owned provenance, including
offers an editor published manually. It does not check launches, Awin listings,
or unrelated editorial offers. A live validation run records active evidence,
flags changed terms and repeated inconclusive checks, and uses the audited offer
expiry transition only for an exact, authoritative end. A missing listing,
timeout, access denial, error, or empty response does not expire an offer.
`check_offer_health` still owns normal end-date expiry. A retailer's pause does
not remove existing records. A settings change while a fetch is in flight
discards results rather than applying them against an older configuration.

## Job operations

Apply database revision `0014` before serving this application build. Existing
admin offer and launch publishing checks for retailer contradictions even when
the import worker is disabled.

Keep `RETAILER_IMPORT_WORKER_ENABLED=false`. Once a qualified isolated collector
and approved mappings exist, the protected `retailer-imports` GitHub Actions
environment can run `Retailer imports` on `main`; use a dedicated, restricted
`RETAILER_IMPORT_DATABASE_URL`, not the web app's production connection.

- `daily-discover` enqueues one UTC-day discovery; defaults to dry-run via
  `RETAILER_IMPORT_DAILY_DRY_RUN=true`.
- `daily-validate` enqueues one independent UTC-day published-offer validation.
- `queue` drains existing work without enqueueing anything. It runs independently
  of daily sweeps and is also a manual dispatch option. Enqueue does not execute
  the job in the admin request.

Equivalent catalogue-side command: `uv run python -m commands.sync_retailers queue`
from `fastapi_backend`. At most two runs are taken per drain, at most twelve
retailers per run, and at most thirty published offers per retailer per
validation run. A persisted per-retailer cursor advances after a write-mode
validation batch and wraps at the end. Approved pages rotate between write-mode
validation runs so a failing page does not always get checked first. Dry runs
never update either position. A single
leased run can apply results at a time. Stale attempts cannot apply catalogue
writes. Per-page and per-run deadlines bound collection.

Per-retailer `skipped` with `retailer_paused_or_unapproved` or
`retailer_setting_changed` means no evidence was applied. `isolation_unavailable`
and `source_not_approved` fail closed. `timeout`, `invalid_observation`, and
`parser_output_limit` mean collection yielded no trusted evidence for that page.
`authorization_revoked`, `run_deadline`, and `interrupted` are run-level reasons;
settings and permissions are rechecked at execution time.

## Activation checklist

1. Record written or published permission to automate each official UK source
   and reuse its specific fields. Confirm terms, robots constraints, disclosure,
   source ownership, exact public HTTPS paths, and request limits.
2. Vet and pin the scraper and every native artifact. Prove the actual fetch and
   parse process has no catalogue credentials, has default-deny restricted
   egress and verifies the connected peer, and enforces redirects, no
   subrequests, denial and `Retry-After`, and a pre-buffer response cap. No
   fallback transport or anti-bot bypass. Return bounded structured evidence to
   the database worker, not raw HTML.
3. Add disabled, reviewed adapters with real parser fixtures for exact UK
   eligibility, terms, availability and explicit end evidence; approve catalogue
   mappings and confirm original summaries and rights. Verify both harmless
   failure and positive cases with the deployed entry point.
4. Apply and verify database revision `0014` through the normal release process.
   Confirm the worker role and environment are least privilege. Start with a
   permitted read-only pilot, then inspect draft-only results and review routing
   before turning on scheduled catalogue writes.
5. Keep automatic publication off. Any later implementation needs explicit
   retailer and page opt-in, current commercial evidence and approved mappings,
   an owned safe destination, a retailer-specific eligibility policy, and the
   existing audited publish lifecycle. Link reachability is not enough.

To stop new processing, disable the worker and pause the affected retailers.
Keep existing drafts and provenance for review rather than deleting them or
rolling back the schema while the application still expects it.
