# Backend: the partner surface

The partner API is how retailers submit offers to GrabYourPerks and read what GrabYourPerks sent them. This page covers what exists after
FREEJ-56, FREEJ-57, FREEJ-58 and FREEJ-59: the switched-off surface and its confinement tests, **per-merchant API keys, partner
authentication, rate limits and the restricted database role**, one harmless endpoint (`GET /partner/v1/me`) that proves the whole
path, **offer submissions** (create, update, status, end), which only ever produce drafts (see *Offer submissions* below), and
**click counts** (`GET /partner/v1/clicks`) with the public page that documents the API. The reasons are in
[ADR-013](../adr/0013-partner-api.md).

## What exists

| Piece | Where |
| --- | --- |
| The sub-app (no docs, no schema route, no slash redirects, the shared error envelope) | `app/partner/app.py` (`create_partner_api`) |
| The wrapper that mounts it: switch, body cap, headers | `app/partner/surface.py` (`PartnerSurface`) |
| The mount: first route of the app, matches by string comparison, also takes the bare prefix `/partner/v1` | `app/partner/mount.py` (`PartnerMount`), installed by `install_partner_surface` (`app/partner/app.py`) from `app/main.py` |
| The switch | `PARTNER_API_ENABLED` in `app/core/config.py` (default `false`; `.env.example`) |
| The partner OpenAPI document | `docs/partner/openapi.json`, written by `commands/generate_partner_openapi_schema.py` |
| Its freshness check | `commands/check_partner_openapi_schema.py` (pre-commit and `scripts/gate.sh`) |
| The public route | the rewrite `/partner/v1/(.*)` in the root `vercel.json`, before the catch-all |
| Post-deploy smoke | `scripts/smoke-partner-surface.sh`, the `partner-surface` job of `.github/workflows/post-deploy-smoke.yml` |
| Key format, parsing, hashing | `app/core/partner_keys.py` |
| Table `partner_api_keys` | `app/models/platform/partner_api_key.py`, migration `0007` |
| Admin API (list, issue, revoke) | `app/api/v1/admin_partner_keys.py`, `app/services/admin_partner_keys.py`, `app/repositories/admin_partner_keys.py` |
| Admin UI | the merchant page: `nextjs-frontend/src/app/(admin)/admin/merchants/_components/` (`partner-keys-section.tsx`, `create-partner-key-dialog.tsx`, `revoke-partner-key-button.tsx`), actions in `src/app/actions/admin/partner-key-actions.ts`, wrappers in `src/lib/api/admin-partner-keys.ts` |
| Authentication | `app/partner/auth.py` (`PartnerAuthenticator`, run by the surface; `require_partner_key` and `PartnerContext` on the sub-app) |
| Key lookups | `app/partner/keys.py` (SQLAlchemy Core definitions of the two tables the partner reads; no ORM models) |
| Rate limits | `app/partner/limits.py` (the sub-app dependency), policies in `app/core/rate_limit.py` |
| Restricted role | `commands/sql/partner_role.sql`; `PartnerSessionProvider` in `app/core/database.py`; `app/partner/deps.py` |
| The endpoints | `GET /partner/v1/me` in `app/partner/routes.py`; the four offer operations in `app/partner/offer_routes.py` (FREEJ-58) |
| Click counts | `GET /partner/v1/clicks`: route and response in `app/partner/clicks_routes.py`, rules in `app/partner/clicks_report.py`, the query in `app/partner/clicks_store.py` (see *Click counts*) |
| The public documentation | `/developers/partner-api` in the frontend, built from the partner schema (see *The public documentation page*) |

`app/partner/` imports only `app.core` and itself, never `app.api`, `app.services`, `app.repositories` or `app.models` ([ADR-004](../adr/0004-backend-layering.md)). That is why the key format, the rate-limit enforcement helpers and the rate limiter singleton live in `app/core` (`partner_keys.py`, `rate_limit_enforcement.py`, `rate_limiter_provider.py`; `app.api.rate_limit` and `app.api.deps` re-export them), and why `app/partner/keys.py` names its two tables with SQLAlchemy Core instead of importing the models (`tests/api/partner/test_partner_table_definitions.py` checks every table and column it names exists in the ORM metadata).

## What a caller sees

Every response under `/partner/v1`, errors and 404s included:

- `Cache-Control: no-store, private`, `X-Content-Type-Options: nosniff`, `X-GrabYourPerks-Surface: partner`;
- never `Set-Cookie`, and no `Access-Control-*` header, including on `OPTIONS` (a retailer calls from a server);
- the usual envelope, `{"success": false, "error": "<fixed text>"}`. The messages are a closed set (`Unauthorized`,
  `Not Found`, `Method Not Allowed`, `Payload too large`, `Invalid request`, `Too many requests`, `Internal server
  error`, `Service temporarily unavailable`, and the one text for a refused clicks range, with its code `invalid_range`) and
  `tests/api/partner/test_partner_errors.py` checks every partner error
  body against it and that none echoes the path, a header, the key or the body. The shared error handler still passes a
  string `detail` and the exception's `headers` through (a 405 carries `Allow`), so a new handler is checked by that
  test, not by eye.

A database that cannot answer inside a partner route (a statement timeout, a refused connection, the partner role refused) is the same fixed `503` with
`Retry-After` as in authentication, from one handler on the sub-app (`app/partner/failures.py`); see *Click counts*.

While `PARTNER_API_ENABLED` is `true`, **authentication comes before routing**: a request under `/partner/v1`
without a valid partner key gets the same `401 {"success": false, "error": "Unauthorized"}` (with
`WWW-Authenticate: Bearer`) whatever the path or method, unknown paths, `OPTIONS` and wrong methods included, so which
routes exist is not learned without a key. It also comes before the body is looked at, so an invalid body with no key is a
401, not a 422 or a 413. With a valid key an unknown path is the sub-app's own 404 and a wrong method its 405. A 429
(too many failed attempts) and a 503 (the database or the limiter is unavailable) are the only other answers before routing.

While `PARTNER_API_ENABLED` is `false` (the default) every request under the prefix answers the same 404 (the switch
is checked first, before any key is looked at): same body, same headers, no `Location`, whatever the request headers say (a large
`Content-Length` included: the switch is checked before the size cap). That includes `/partner/v1`, `/partner/v1/`,
`/partner/v1/docs`, `/partner/v1/openapi.json`, `/partner/v1/../v1/me`, `/partner/v1/%2e%2e/v1/me`,
`/partner/v1//x` and `/partner/v1/a%0Ab` (a newline). The app never normalises a path, so those stay inside the
prefix. `PARTNER_API_ENABLED=` (blank) means off; any other value that is not a boolean stops startup.

A request body over 256 KiB (`MAX_BODY_BYTES`) gets a 413 (after authentication), and **the surface owns that answer**. The cap is checked on
the declared `Content-Length` and again on the bytes actually received, so a missing or false length does not get
round it and the surface never buffers the body (Vercel may buffer it before the app sees it). Crossing the cap raises
a private `BaseException` from `receive`: a handler's `except Exception`, the sub-app's error middleware and
body-reading middleware cannot swallow, log or convert it, and whatever the application does next the client gets the
413. Once a response has started, `receive` reports a disconnect instead. So there is no rule about where in the
sub-app a body may be read. Raise the constant deliberately when a real endpoint needs more.

The headers, the switch and the cap are applied by `PartnerSurface`, a wrapper around the sub-app, not middleware
inside it: a FastAPI app's error middleware sits outside its own middleware, so a 500 would otherwise miss them.

## Keys

A key is `fj_<env>_<key_id>_<secret>` (`app/core/partner_keys.py`):

- `<env>` is the running environment (`VERCEL_ENV`, else `ENVIRONMENT`, as Sentry names it; lower case letters and digits,
  at most 16). A key issued in one environment is refused by every other.
- `<key_id>` is the 24-character id of the `partner_api_keys` row (`[a-z0-9]`, from `app.core.ids.new_id`). It selects the row
  and is not secret.
- `<secret>` is 32 bytes from `secrets` as 64 lower-case hex characters.

The alphabets have no `_` and the lengths are fixed, so one anchored ASCII pattern parses a key in exactly one way
(`fullmatch`: a trailing newline does not match) and a key longer than 160 characters is refused before the pattern runs.

**At rest** only `key_hash`, the SHA-256 of the whole key, is stored (precedent: `token_digest` in
`app/core/subscriber_tokens.py`). A plain hash is enough because the secret is 256 bits from a CSPRNG: there is nothing to
guess, and nothing for a slow hash or a salt to protect (a password would need both). The key is shown **once**, in the
response that creates it, and is never stored, logged or audited. Lookup is by `key_id` (a primary-key read) and the
comparison is `hmac.compare_digest`; for an unknown `key_id` the same comparison runs against a dummy digest, so the work
done does not tell a caller which ids exist.

Ownership is per merchant, not per organisation: `partner_api_keys.merchant_id` (`ON DELETE CASCADE`). A key stops
working when it is revoked (`revoked_at`) and when its merchant is deactivated. `last_used_at` moves on use, at most once
a minute per key (`LAST_USED_GRANULARITY_SECONDS` in `app/partner/keys.py`: it is a "last seen" hint, not a log, and a write
per request would sit on the hot path of every call). A revoked key keeps its row.

**Admin API** (the internal router, behind `X-Internal-Key` and an admin permission, like `admin_merchants`):

| Route | Permission | Notes |
| --- | --- | --- |
| `GET /v1/admin/merchants/{id}/partner-keys` | `partner_keys.read` | Newest first, at most 200; never the key or its hash |
| `POST /v1/admin/merchants/{id}/partner-keys` | `partner_keys.write` | Body `{label}` (1 to 80 characters, one line, not key-looking). 201 with the key once. 409 `merchant_no_website` / `merchant_inactive`; 503 `keys_unavailable` where the environment cannot be written into a key |
| `POST /v1/admin/merchants/{id}/partner-keys/{key_id}/revoke` | `partner_keys.write` | A second revoke is a no-op that writes no audit row. A key of another merchant is a 404 |

Create and revoke are audited through `record_admin_action` (`admin.partner_keys.create`, `admin.partner_keys.revoke`,
resource `partner_api_keys`, resource id = the key id). The audit redaction (`app/services/audit.py`) knows the key prefix, so
a key pasted into any free-text field is `[REDACTED]`, and a field named like `key_hash` is redacted by name. The
permissions: `partner_keys.read` and `partner_keys.write` are dedicated entries in the closed registry
(`app/core/permissions.py`): `merchants.write` must not silently start issuing credentials. A super admin holds them through `*`; anyone
else needs them added to their grant (the owner step lists this). An admin without `partner_keys.read` sees a plain note on the merchant
page and no "Create key" button.

A key stops working when its merchant is deactivated, **and starts working again if the merchant is reactivated** (an unrevoked key is
still valid): revoke the key if it must not come back.

**Admin UI**: on the merchant page, a keys list (label, created, last used, status), "Create key" (a dialog: label, then the
key once in a read-only field with a copy button and a polite status announcement; never in a toast, a log or the URL; it is
cleared when the dialog closes) and "Revoke" (a confirmation that names the key by its label).

## Authentication

`PartnerSurface` runs `PartnerAuthenticator` (`app/partner/auth.py`) for every request under the prefix while the switch is
on, before routing and before the body. The rules:

1. Only `Authorization: Bearer <key>` is read: one header, scheme in any case. Never a query parameter, a cookie or another header.
2. A request with no header, an unparseable value, or a key together with `X-Internal-Key`, `X-Session-Token` or a `Cookie`
   header costs nothing: it gets the plain 401 at once, before any lookup, and is **never counted or rate limited**. A valid key
   sent with a `Cookie` header (a client with a cookie jar, a preview deployment reached with a protection-bypass cookie) therefore
   gets the uniform 401: tell a retailer who sees that to send no cookies. Partner code never calls `require_internal_key`,
   `get_session_identity` or the forwarded-client-IP helpers (`test_partner_isolation.py` fails on those names).
3. Any well-formed key, **whatever `<env>` it names**, takes one path: look the id up, compare the SHA-256 in constant time (against a
   dummy for an unknown id), then decide. An unknown id, a wrong secret, a key for another environment, a revoked key and an
   inactive merchant all give the same 401 (same body, same headers) and are counted in the presented key id's failure bucket; past the
   limit the answer is the same 429 for all of them. The environment is judged after the comparison, so it selects neither a faster
   path nor a different bucket. The cause is logged with the key id only (never the key, the header or the hash).
4. A valid key gives a frozen `PartnerContext(key_id, merchant_id)`, stored in the scope. `require_partner_key` is the dependency
   attached to the sub-app itself (`create_partner_api`): it hands routes that context and answers 401 if there is none. A route
   takes `PartnerContextDep` and scopes every query to `context.merchant_id`.
5. A database failure during authentication is a 503 (never a 500 or a 401); any unexpected error is logged **with its traceback**
   and sent to the exception reporter (never the key, hash or header: none is ever passed down), and answers the same fixed 503. A
   failed `last_used_at` update does not refuse a valid key. The partner connection must be the restricted role: the first session
   checks the live connection (`PartnerSessionProvider`) and refuses a role that is superuser, can create roles or databases, bypasses
   row security or can read `users`.
6. No limiter call runs while a database session is open: the decision is made inside the session, the session is closed, then the
   limiter is called.

The sub-app's lifespan and startup hooks never run under a mount, so nothing relies on them: the partner session provider is
built the first time it is asked for (`app/partner/deps.py`). **Known cost:** a partner request opens two connections (one for
authentication, one for the route's session; each connect is a handshake under NullPool). The `last_used_at` write and its commit
happen only when the lookup says the value is more than a minute old. FREEJ-58 left it so: the route's session is opened after the key check and sharing one is not planned. `test_partner_tenancy_e2e.py` pins exactly two connections per request, so a third would fail a test.

## Rate limits

Policies are in `app/core/rate_limit.py` ([ADR-007](../adr/0007-rate-limit-keys.md)), applied with the shared enforcement
helpers (`app/core/rate_limit_enforcement.py`). None is keyed by client address: partner code does not read client-IP headers.

| Policy | Key | Limit | On a Redis outage |
| --- | --- | --- | --- |
| `PARTNER_READ_POLICY` (`GET`, `HEAD`, `OPTIONS`) | `rl:partner_read:key:<key id>` | 120 per minute | **fails open** (log, Sentry, let through) |
| `PARTNER_WRITE_POLICY` (any other method) | `rl:partner_write:key:<key id>` | 30 per minute | **fails closed** (503) |
| `PARTNER_CLICKS_POLICY` (`GET /partner/v1/clicks` only, **in addition to** the read policy; FREEJ-59) | `rl:partner_clicks:key:<key id>` | 20 per minute | **fails closed** (503) |
| `PARTNER_AUTH_FAILURE_POLICY` (a failed authentication of a well-formed key) | `rl:partner_auth_failure:key:<presented key id>` | 30 per minute | **fails closed** (503) |

The read and write limit is applied **once, by the surface, right after a key authenticates and before routing**
(`app/partner/limits.py`), so it also covers an authenticated request that matches no route (an unknown path or a wrong method costs a
connection like any other) and a matched route is never counted twice. Only a 429 carries `X-RateLimit-*` and `Retry-After`; a success
does not. Failures are counted only for well-formed keys that fail; a valid key is never counted and is never held up by failures.
The clicks policy is the one exception to "nothing per route": it is a dependency of that route (see *Click counts*).

**What the failure limit does not do: it does not bound database work.** Every well-formed key costs one connection and one `SELECT`,
counted or not. Counting before the lookup would let anyone who knows a key id (it is not secret) lock its owner out, so it does not. The
limit only turns repeated failures for one key id into a 429. A caller that rotates through new, well-formed key ids gets a bucket each.
Unauthenticated lookups are bounded only by **the Vercel Firewall rate rule on `/partner/v1/`** and by the role's **connection limit**
(default 20; excess connections fail and answer 503 without touching the owner's connection budget). The firewall rule is therefore a
**condition of `PARTNER_API_ENABLED=true`**, next to `PARTNER_DATABASE_URL` (launch preconditions below).

## The restricted database role

Every partner route and the authentication use `PartnerSessionProvider` (`app/core/database.py`), bound to `PARTNER_DATABASE_URL`,
never the owner `DATABASE_URL`. `PARTNER_DATABASE_URL` is required when `PARTNER_API_ENABLED` is true and is not needed while the
switch is off. Startup fails, with a message that never quotes the URL, if it is missing, unparseable, or names the **same user** as
`DATABASE_URL` (the users are compared, not the strings: another driver prefix, query string, host spelling or dropped port is still the
owner). The first session also checks the live connection (see *Authentication*), so a restricted-looking user that was given too
much is refused too. It is a secret in `Settings`, documented in `.env.example` (placeholder only).

`commands/sql/partner_role.sql` creates the role `freejoy_partner` and grants exactly, as **column** privileges:

- `SELECT (id, merchant_id, key_hash, label, revoked_at, last_used_at)` and `UPDATE (last_used_at)` on `partner_api_keys` (not
  `created_by`; `UPDATE (last_used_at)` lets the role set that one column to any value on any key, so a stolen key's use could be hidden
  from the admin page, and it cannot touch the hash or the revoke time);
- `SELECT (id, name, website, active)` on `merchants` (read only: `website` is what judges the host of a link);
- `SELECT (offer_id, occurred_at, user_agent_class)` on `click_events` (FREEJ-59, the columns the clicks query reads, not
  `referrer_host`, `affiliate_link_id` or `id`). Read only: the role cannot write it. The `offers` columns the clicks query reads are among
  those FREEJ-58 granted, listed under *Offer submissions*; `offers.commercial_basis` is never granted.

FREEJ-58 added the grants for offer submissions, listed column by column under *Offer submissions*. `audit_logs` has only a constrained append
(five columns, no read), policed by a trigger, and the script refuses to finish unless the eight guard triggers of migration `0008` exist and are
enabled. The role has no access to users, admins,
organisations, memberships, subscribers, billing, TOTP or login tables, and no DDL **in `public`**.

What the script does, in one transaction: creates the role if absent (every special attribute off, `NOINHERIT`, a `CONNECTION LIMIT`, all
stated on `CREATE ROLE`, so it works for an owner that is not a superuser); for a role that already exists it alters no attribute and
**raises** if the role holds a special attribute, is a member of any role, owns a relation, or is the role running the script; sets
`statement_timeout` (10 s), `lock_timeout` (2 s) and `idle_in_transaction_session_timeout` (15 s) on the role (these stop accidents, not
injected SQL: the role can reset them for its own session); revokes every privilege the role holds directly on tables, sequences,
functions, the public schema and the database, grants the lines above, then **verifies from the catalog**, counting privileges that
reach the role through `PUBLIC`, and raises (rolling everything back) if the role can do anything else in `public`. It never drops
anything. What the role keeps through `PUBLIC`: reading the catalogs (table and column names, approximate row counts), temporary tables,
advisory locks, `LISTEN`/`NOTIFY`, large objects, and `CONNECT` to other databases in the cluster.

### How the owner creates it (production)

1. Use the **direct (unpooled)** owner URL, not the pooled one, and psql 15 or newer on PostgreSQL 15 or newer. The owner role needs
   `CREATEROLE`; it does not need to be a superuser. **The only real proof that the script runs on the hosted database is the
   owner's run there**: the tests ran it on a local superuser cluster and, under `SET ROLE`, as a non-superuser with `CREATEROLE`.
2. Generate a long password (for example `openssl rand -base64 32`) and keep it in the environment, never on the command line:

   ```bash
   export PARTNER_ROLE_PASSWORD='<the password>'
   psql "$OWNER_DIRECT_DATABASE_URL" -v ON_ERROR_STOP=1 -f fastapi_backend/commands/sql/partner_role.sql
   ```

   Optional: `-v partner_role=<name>` (default `freejoy_partner`) and `-v partner_connection_limit=<n>` (default 20).
3. Verify, in psql as the owner:

   ```sql
   SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolconnlimit, rolconfig
     FROM pg_roles WHERE rolname = 'freejoy_partner';
   \dp partner_api_keys
   \dp merchants
   SELECT table_name, column_name, privilege_type FROM information_schema.column_privileges
    WHERE grantee = 'freejoy_partner' ORDER BY 1, 2, 3;
   ```

   The script already verified this inside its transaction; this is for the owner's own eyes.
4. Set `PARTNER_DATABASE_URL` in the backend's environment to the role's URL: **URL-encode the password** (`python -c "import
   urllib.parse,sys;print(urllib.parse.quote(sys.argv[1], safe=''))" "$PARTNER_ROLE_PASSWORD"`), use the **pooled** host like the
   application URL, and end it `?sslmode=verify-full` (see *TLS* below). Grant `partner_keys.read` and `partner_keys.write` to the admins
   who should manage keys.
5. **Re-run the script** after every story that adds a grant to it, and after any migration (or downgrade and upgrade) that drops and
   recreates a granted table: grants go with the table.
6. **Rollback** (with the surface off), in each database the script ran in:

   ```sql
   REVOKE ALL ON ALL TABLES IN SCHEMA public FROM freejoy_partner;
   REVOKE ALL ON SCHEMA public FROM freejoy_partner;
   REVOKE ALL ON DATABASE <database> FROM freejoy_partner;
   ```

   then once, `DROP ROLE freejoy_partner;`.

**TLS.** asyncpg treats the string `verify-full` like libpq: it trusts only `PGSSLROOTCERT` or `~/.postgresql/root.crt` and never the
system CA store, so on a serverless function with neither it cannot connect. `app/core/db_url.py` therefore maps `verify-full` to a default
SSL context (system CA store, certificate required, host name checked) unless `PGSSLROOTCERT` is set. `sslmode=require` encrypts but
verifies nothing; do not use it as a way round a failing `verify-full`.

`tests/core/test_partner_role_e2e.py` (Postgres only) applies the script and asks the catalog what the role holds (every relation, every
column, every privilege type, and the privileges through `PUBLIC`); it dirties the role first and checks the grants are taken away, that
a membership or a `PUBLIC` grant makes the script raise, that the role cannot read `audit_logs` (it has only the constrained insert), and that the key lookup works. Roles
are cluster-wide and the test cluster is shared, so the test never touches a role called `freejoy_partner`: it uses
`freejoy_partner_<database name>` (`tests/partner_role_support.py`), applied once per module, created by the script if absent, never
dropped, with grants only inside its own database. `tests/commands/test_partner_role_script.py` checks the script text without a
database, and ties its column grants to the Core table definitions so a new Core column without a grant fails a test, not production.

## Click counts (`GET /partner/v1/clicks`, FREEJ-59)

What GrabYourPerks sent to a retailer, as the retailer can read it: counts only, per offer per UTC day, for **the key's own merchant**.
Code: `app/partner/clicks_routes.py` (route, response models, the range error), `app/partner/clicks_report.py` (the rules, no HTTP),
`app/partner/clicks_store.py` (the query). It reuses the query semantics of the admin report ([backend-admin-analytics.md](backend-admin-analytics.md)).

**Request.** `GET /partner/v1/clicks?from=YYYY-MM-DD&to=YYYY-MM-DD`. Both days are UTC and included. `from` and `to` are written exactly
`YYYY-MM-DD` (the shared `IsoDay` type, `app/core/iso_day.py`, also used by the admin report), each given once, `from <= to`, covering at most 92 days
counting both ends (`MAX_RANGE_DAYS`), years 2000 to 2999. There is **no merchant or offer parameter**: the merchant is `PartnerContext.merchant_id`, from
the key, so a key of merchant A cannot name merchant B and there is nothing to probe (no 404 oracle). An unknown query parameter is ignored.

**Refused range.** Every problem with `from` or `to` (missing, repeated, not a real date, wrong shape, reversed, too long, out of bounds) is one
`422` with one fixed text (`RANGE_MESSAGE`) and the code `invalid_range`: `{"success": false, "error": "<fixed text>", "code": "invalid_range"}`.
Nothing the caller sent is echoed. `partner_validation_handler` (registered on the sub-app) gives the range text only to errors of THIS route's
`from` and `to` (it checks the matched route); every other validation error, including a `from` or `to` parameter of another route, keeps the shared
`Invalid request` without a code. A repeated `from` or `to` is refused by a route dependency (the last one never wins silently). The closed set of fixed
messages in `test_partner_errors.py` has the range text and its one code, and requires the exact key set per message.

**Response** (`data`): `from_date`, `to_date`, `offers`, `offers_truncated`, `retention` (`days`, `earliest_complete_date`,
`starts_before_retention`) and `definition`. Each offer: `title`, `slug`, `url` (`PUBLIC_SITE_URL` + `/freebies/<slug>`, one helper, `offer_url`, that
tolerates a trailing slash), `total_clicks` (the sum of its days) and `days` (`[{date, clicks}]`, only days with clicks, oldest first). It is **narrower
than the admin report** on purpose: no internal merchant id, no internal offer id, no count of bots, no count of offers, no total over all offers. A test
fails if an internal id reaches the body. An offer that is `EXPIRED` but never went live (no `last_verified_at`) is listed with a `url` that answers 404 on the
public site: the role has no grant on `last_verified_at`, so the code cannot tell.

- **Which offers.** Only `PUBLISHED` and `EXPIRED` offers (`LISTED_STATUSES` in `clicks_store.py`, the same two as the admin report's), and
  here the only ones: a `DRAFT` or `ARCHIVED` offer is never read, so its title and slug never leave, even when it has clicks (the admin
  report lists those with clicks). A listed offer with no clicks in the range appears with `total_clicks` 0 and no days.
- **Whose clicks.** Clicks follow the offer's **current** merchant: an offer moved to another merchant takes its whole click history with it. The first
  merchant's reports no longer count those clicks and the new merchant's do (a Postgres test pins it; the admin report behaves the same; see also the admin
  guide, `docs/user-guide/admin-02-offers.md`). The first merchant's earlier answers cannot be reproduced.
- **Order and cap.** Most clicks first, then title, then the internal id (the admin report's tie-break, so the two agree), at most 100
  (`MAX_OFFERS`); `offers_truncated` is true when the merchant has more listed offers. With the 92-day cap the largest answer is 100 offers
  of 92 day rows each. The two statements run in separate snapshots (READ COMMITTED), so a click between them can leave two neighbours one click out of
  order: the offer's `total_clicks` is always the sum of the days returned, so the answer is consistent with itself.
- **Bots.** Rows whose `user_agent_class` is `BOT` are left out of every count, exactly as in the admin report; a row with no class counts. The
  count of left-out clicks is not returned.
- **Retention.** Click rows are deleted after `CLICK_RETENTION_DAYS` (395, `app/core/click_retention.py`). `earliest_complete_date`
  comes from `earliest_complete_date()` in that module (the admin service uses it too); `starts_before_retention` says the range starts before it.
- **What a click is** (`definition`, one fixed text, `CLICK_DEFINITION` in `clicks_report.py`, also in the partner schema and on the public page): one
  visitor sent from GrabYourPerks to the destination; not a sale, a sign-up or a claim; not different people (a person who clicks twice counts
  twice); visitors identified as automated are left out and nothing else is filtered, and the count can also be overstated by automated traffic that does not identify itself as automated (FREEJ-63); days are UTC; **recording is rate limited for each offer, so in a very
  busy minute, or when many clicks on one offer come from one network in a minute, some clicks are not recorded and the count can be low**; rows are deleted after 395 days; no visitor identity is kept. The public text gives
  **no figure and no description of the limiter**. The figure is internal: recording is limited to 600 clicks for one offer in a minute
  (`OUTBOUND_OFFER_POLICY`: past it the visitor is still sent on and no row is written, so a very busy minute is undercounted). Requests classed `BOT` spend a separate per-offer
  bucket (`OUTBOUND_OFFER_BOT_POLICY`, 60 a minute) and never this one (FREEJ-62), so automated traffic cannot use up the budget that
  counted clicks need. Since FREEJ-63 one client address (IPv6 grouped by /56) may also have only 5 clicks for one offer recorded a minute
  (`OUTBOUND_CLICK_OFFER_POLICY`, 5 a minute, every class except `BOT`, and only when a client address was forwarded): it is checked first, and past it the per-offer bucket is not touched either. A flood
  with a non-bot user agent therefore needs about 120 addresses or /56 blocks to fill the 600, not ten; it can still, and those rows count, so the
  count can be overstated for that minute (the new sentence in `definition` says so without a figure; the backend logs
  `offer recording cap reached` once per clock minute for the offer). The full residual, attacker side and genuine-visitor side (many people behind
  one client key lose their sixth click on an offer in a minute, which the second half of the rate-limit sentence covers), is in
  [freejoy-affiliate.md](freejoy-affiliate.md#rate-limits). It fails open when the
  limiter is down. `tests/api/partner/test_partner_click_text.py` keeps this paragraph and `freejoy-affiliate.md` equal to the policy the click endpoint
  enforces, and keeps the figure out of the public schema. The 395 is read from `CLICK_RETENTION_DAYS` when the text is built, so the schema check fails if
  it changes.

**The query** (`PartnerClickStore`; the statements are `offers_statement` and `daily_statement`). Two statements, each with the merchant predicate and the
listed-status predicate in itself.

- *Offers:* from the merchant's offers (`WHERE offers.merchant_id = :merchant AND offers.status IN (...)`), each with its count as a **correlated subquery** on
  `click_events` (`offer_id = offers.id`, the half open UTC range, bots left out), ordered, `LIMIT 100`, the count over the whole listed set in a window
  function. This shape is deliberate. The first version joined `offers` to `click_events` on the range, and the planner then chose to range-scan
  `ix_click_events_occurred_at` and hash-join, reading **every merchant's** clicks in the range: its cost grew with the whole site's clicks (anyone can add rows
  through `/go/`) and the role has 20 connections for all merchants. The correlated count can only reach `click_events` one offer at a time through
  `ix_click_events_offer_id_occurred_at`.
- *Days:* `click_events` joined to `offers` on the merchant and the listed statuses, with `offer_id IN (...)` only narrowing to the offers already listed.

A statement given another merchant's offer ids, or the ids of a draft or archived offer of the same merchant, returns nothing of theirs (tests prove it on the
restricted role). `tests/api/partner/test_partner_clicks_sql.py` compiles both statements for Postgres without a database and asserts the predicates are in
each WHERE. `app/partner` cannot import the admin repository, so the tables are SQLAlchemy Core definitions (`offers`, `click_events`) that
`test_partner_table_definitions.py` checks against the models (types, nullability and the allowed values of the two enum columns).
`tests/api/partner/test_partner_clicks_e2e.py` seeds one data set (BOT rows, an all-BOT offer, drafts and archived offers with clicks, a second merchant, a moved
offer, the 100 cap with a draft with clicks at the top of the admin list) and shows the partner query and the admin report give the same per offer per day
counts and the same order for the offers a partner may see. `test_partner_clicks_plan_e2e.py` asserts the plan (below).

**Limits and headers.** Two limits apply, both keyed by key id. `PARTNER_READ_POLICY` (120 a minute) is applied once by the surface before routing. On top of it
`PARTNER_CLICKS_POLICY` (`rl:partner_clicks:key:<key id>`, **20 a minute, fails closed**) is applied by a dependency of this route with the shared
`enforce_rate_limit` helper: the one partner read that aggregates over many rows gets a lower limit, because one key must not be able to hold the role's
connections. Past it the answer is a 429 with `Retry-After` and nothing is read; with the limiter down it is the fixed 503 and nothing is read. Every request to
the route counts, a refused range included. A success carries no `X-RateLimit-*` header (the helper gets a throwaway response). The surface sets
`Cache-Control: no-store, private` on every response, this route's success and its 422 included. The exact partner header set is unchanged. **No audit row**: a
read writes none (a read is never audited, though the role may insert audit rows for writes). One info line is logged per read: `partner clicks read: key_id=<id> from=<date> to=<date>
offers=<n>`, never the key.

**A database that cannot answer is a 503.** One handler on the sub-app (`app/partner/failures.py`) maps `DBAPIError`, `OSError`, `PartnerDatabaseUnavailable` and
`PartnerRoleNotRestricted`, raised inside any partner route, to the same fixed `503 Service temporarily unavailable` with `Retry-After` that authentication gives.
It logs one line, `partner database unavailable: key_id=<id> error=<class name>`, with no traceback, statement or parameter, so no merchant id reaches the log
through it. Any other exception is still the shared 500. Routes added later get this for free.

**The database.** The role reads `offers (id, merchant_id, title, slug, status)` and `click_events (offer_id, occurred_at,
user_agent_class)` and nothing else of either table, and cannot write them (`tests/core/test_partner_role_e2e.py`). The role's statement timeout is 10 s.
Measured on a throwaway database with 600,000 click rows over 395 days, a merchant with 60 of 360 offers (about 23,000 clicks in the range) and a 92-day
range, as the role: the offers statement took **about 16 ms** (an index scan of `ix_offers_merchant_id`, then 60 index scans of
`ix_click_events_offer_id_occurred_at`), the per-day statement **about 21 ms** (the same index, with the 60 offer ids). The first, joined version took about
32 ms and range-scanned `ix_click_events_occurred_at` over all merchants' clicks. `test_partner_clicks_plan_e2e.py` seeds that shape, runs
`EXPLAIN (FORMAT JSON)` on both statements as the role and fails if any node uses `ix_click_events_occurred_at` or is a sequential scan of `click_events`
(it fails for the joined version). **Re-run `commands/sql/partner_role.sql` as the owner before switching the surface on after this story**: the grants are new.

**Residual: column grants cannot limit rows.** Any SQL run on the partner session (that is, a flaw in partner code, never a retailer) can read `id`, `merchant_id`,
`title`, `slug` and `status` of **every merchant's** offers, drafts and archived included, and `offer_id`, `occurred_at` and `user_agent_class` of every click.
Tenancy rests on the `WHERE` clauses of the code, which the tests above pin. No visitor data is reachable (no referrer, link or user id column is granted).
This is accepted, as the temporary-table residual is, and `test_accepted_residual_any_sql_on_the_partner_session_reads_every_merchants_offers_and_clicks` documents it.
A row-level view or policy is a later hardening, not part of this story.

## The public documentation page

`/developers/partner-api` (frontend, `src/app/(public)/developers/partner-api/page.tsx`) is the retailer-facing documentation. The backend serves no
docs or schema route; the page is built from the committed partner schema:

- The schema is imported at build time from `nextjs-frontend/public/partner-openapi.json` (`src/lib/partner-api/schema.ts`, `server-only`). The browser never calls
  FastAPI and nothing is fetched at run time. The same bytes are offered for download at `/partner-openapi.json`, which the proxy marks `X-Robots-Tag: noindex`
  (the page says `noindex` in its metadata; a static file cannot).
- `commands.generate_partner_openapi_schema` writes **both** `docs/partner/openapi.json` and the frontend copy; `commands.check_partner_openapi_schema` (pre-commit,
  which also runs when only the frontend copy changes, and `scripts/gate.sh`) fails when either is stale or they differ, and `partner-api-content.test.ts` compares
  the two files too. Never edit them by hand.
- The endpoint list, parameters (inline, `$ref` and path level, with `anyOf`, `enum` and `format` types), the JSON request body and the statuses come from the
  schema. The prose and the examples are in `src/lib/partner-api/content.ts`, keyed by operation id. **To document a new endpoint:** regenerate the schema (this
  updates both copies), then add one entry to `OPERATION_CONTENT` (introduction, notes, a request, a request body example if the operation has a body, the body
  of a success answer, and `statuses` for any status whose meaning is specific to it: the general meanings are `STATUS_ROWS`). Text between backticks is shown as code.
  `partner-api-content.test.ts` fails when an operation has no entry, when an entry names an operation the schema lacks, when an example answer or request body does
  not fit its schema (including `const`, `enum`, `anyOf` and date formats), when an example holds anything that looks like a key, when a request example is not
  real shell lines, when the limits and fixed messages on the page differ from the backend sources, and when the CI `frontend` path filter does not list a backend
  file the test reads. The page throws (so the build fails) for an operation with no entry, a body with no example, or a status nothing describes. A write
  operation also needs a "Writes" row in `LIMIT_ROWS` (a test insists).
- It follows the house pattern of `/partners`: the draft shell (`LegalPage`), `noindex`, not in the sitemap, linked from `/partners`, future-tense wording about the
  contact page. Examples use shell variables for the address and the key and the placeholder `fj_production_<key id>_<secret>`, so none matches the key pattern;
  the page says `$GRABYOURPERKS_PARTNER_URL` is the site origin followed by `/partner/v1`.
- **CI.** The facts on the page live in backend files the frontend tests read, so the `frontend` filter of `.github/workflows/ci.yml` lists them
  (`docs/partner/openapi.json`, `fastapi_backend/app/partner/**`, `rate_limit.py`, `rate_limit_enforcement.py`, `errors.py`, `click_retention.py`): a backend-only
  change to one of them runs the frontend job. A test reads `ci.yml` and fails if a file the test reads is missing from that list. (The alternative, moving the
  assertions into a backend test, was not chosen: the frontend test already reads them and must read the content module, which lives in the frontend.)
- `e2e/partner-api-page.spec.ts` (Playwright, not in the gate) checks the page at 320px with the existing `expectNoHorizontalOverflow` helper.

## How confinement works

The invariant ([ADR-013](../adr/0013-partner-api.md)): a caller holding a valid partner key and the public
partner URL can invoke only partner handlers, and can read or change only its own merchant's data.

1. **Vercel** sends only `/webhooks/stripe` and `/partner/v1/(.*)` to the backend. Everything else, including
   `/partner/v1` without a slash, goes to the frontend.
2. **One mount, first, matched by string.** Partner handlers exist only inside the mount at `/partner/v1`, which is
   the first route of the app and matches `/partner/v1` and everything below it by string comparison (Starlette's regex
   mount misses a newline), on the full path as well as the path below a `root_path`. No main-app route starts with
   `/partner`, in any letter case, or can match a partner path whatever its pattern.
3. **The internal key.** Every main-app route needs `X-Internal-Key` ([ADR-003](../adr/0003-nextjs-to-fastapi-authentication.md)),
   apart from `/health` and `/webhooks/stripe`, which have their own rules, and the docs routes where they are enabled.
4. **A distinct partner credential, checked before routing** (FREEJ-57): `Authorization: Bearer` only; a partner key is refused
   by every internal route (which asks for `X-Internal-Key`), and the internal key is refused by every partner route; a request
   carrying both kinds is rejected. See *Authentication*.
5. **A restricted database role** (FREEJ-57) reached through its own session provider. See *The restricted database role*.
6. **Scoping to the key's merchant**: `PartnerContext.merchant_id` is the only source of the merchant. Every store method of the
   submissions (FREEJ-58) takes `merchant_id` and puts it in its `WHERE`; a ref of another merchant is a 404 like an unknown one (see
   *Tenancy*). `GET /partner/v1/clicks` (FREEJ-59) has no merchant or offer parameter and every statement of it carries the merchant
   predicate itself (see *Click counts*).

Layers 1 to 5 are proved by tests that run in the normal suite (layer 5 needs Postgres). Layer 6 is proved by the store tests (every method
takes the merchant, and the SQL it sends carries it) and, on Postgres, by the tenancy proofs. **Nothing inside the role enforces it**: see the
accepted residual in ADR-013.

One thing the surface cannot undo: middleware added to the **main** app runs outside it and could add CORS headers
or cookies to partner responses. The main app has only the request-ID middleware, and a test pins that list. If
you need to add middleware to `app/main.py`, that test will fail; decide there how `/partner/v1` is treated.

## Adding an endpoint

(`GET /partner/v1/clicks` followed these steps; see *Click counts* for a finished example, including the documentation entry in step 6.
A database that cannot answer inside your route is already the fixed 503 for every partner route: do not catch it yourself. **The route table is pinned in
`tests/api/partner/test_partner_route_table.py`: add your route to `EXPECTED_ROUTES` there, on purpose.**)

1. Add the route to `app/partner/routes.py` (or a new module in `app/partner/` whose router is included in
   `create_partner_api`). Paths are written relative to the mount (`/offers`, not `/partner/v1/offers`).
2. Do **not** attach authentication or the read and write limit: both are on the sub-app (an extra, lower limit for a heavy route is added as a route dependency, as clicks does). Take `PartnerContextDep` and scope every
   query to `context.merchant_id`. Get the session from `app/partner/deps.py` (the partner session), never the owner's.
3. If the route needs a table, add it to `app/partner/keys.py` (or a sibling) with SQLAlchemy Core, add the grant to
   `commands/sql/partner_role.sql`, extend `tests/core/test_partner_role_e2e.py`, and tell the owner to re-run the script.
4. Regenerate the partner schema (below). The generator writes the full path, `/partner/v1/offers`.
5. Run the proofs. They must stay green. `test_partner_credentials.py` takes its routes and declared methods from the real
   routes, so a new route is covered without an edit; a route that needs a body or a path parameter adds its own cases beside it.
6. Document it on the public page: add the operation id to `OPERATION_CONTENT` in `nextjs-frontend/src/lib/partner-api/content.ts` (see *The public
   documentation page*). `partner-api-content.test.ts` fails until you do.

## The partner schema

`docs/partner/openapi.json` is the retailer-facing contract. It is a separate file from
`nextjs-frontend/openapi.json` (which feeds the generated client and must never contain a `/partner` path). It
lives under `docs/` because it is what gets shared with retailers. Every path in it starts with `/partner/v1/`. The same bytes are
also written to `nextjs-frontend/public/partner-openapi.json` (FREEJ-59): the public documentation page is built from that copy and offers it for
download. Nothing in the frontend calls the partner API.

```bash
cd fastapi_backend
uv run python -m commands.generate_partner_openapi_schema   # writes ../docs/partner/openapi.json and the frontend copy (LF)
uv run python -m commands.check_partner_openapi_schema      # fails when the committed file is stale or the copy differs
```

The document is written for a retailer: the error bodies are the partner's own models (`app/partner/error_models.py`: `PartnerErrorResponse` and
`PartnerRangeErrorResponse`, not the internal `ErrorResponse`), every response has a retailer-facing description (`PARTNER_RESPONSES` in `app/partner/app.py`),
and a test keeps internal wording out of it. It is public (see *The public documentation page* and ADR-013).

The partner contract has its own title and version (`PARTNER_API_TITLE` and `PARTNER_API_VERSION` in
`app/partner/app.py`), separate from the internal API ([ADR-008](../adr/0008-api-client-generation.md) amendment).

## Running the proofs

All run under plain `uv run pytest` (no database needed); `scripts/gate.sh` carries them.

```bash
cd fastapi_backend
uv run pytest tests/core/test_vercel_routing.py tests/api/test_route_confinement.py \
  tests/api/partner tests/commands/test_partner_openapi_schema.py
```

| Test file | Proves |
| --- | --- |
| `tests/core/test_vercel_routing.py` | The real `vercel.json` sends only the Stripe path and the partner prefix to the backend; `/partner/v1`, `/partner/v2/x`, `/partnerx/v1/x`, `/v1/me`, `/openapi.json` and `/docs` go to the frontend |
| `tests/api/test_route_confinement.py` (walker: `tests/confinement_walker.py`) | One mount, a `PartnerMount` around a `PartnerSurface`, first; every main-app route needs the internal key or is allowlisted (and answers 401 without it); no main-app route under `/partner` or able to match it (each route's own regex is probed); only Stripe is reachable by a backend rewrite; no dependency overrides; routes inside the mount are defined in `app.partner`, shared with no main-app route, and do not use the internal key. Negative tests show the walker fails on bad apps |
| `tests/api/partner/test_partner_surface.py`, `test_partner_mount.py` | The same 404 for adversarial paths (newline, dot segments, encoded slashes, `//`, a `root_path` of the prefix), the exact header set on every response, no CORS on `OPTIONS`, the switch, one error log per failing request, the mount matching and its position |
| `tests/api/partner/test_partner_auth_attached.py` | The auth and rate-limit dependencies are on the sub-app; every partner route has `require_partner_key` in its tree; none has `require_internal_key`, `get_session_identity` or the client-IP helpers (negative tests show it fails on a bad sub-app) |
| `tests/api/partner/test_partner_credentials.py` | For every partner route and method: no credentials, the internal key only and a session token only are 401; a partner key with the internal key, a session token or a cookie is rejected; `request.state.internal_authenticated` is never set |
| `tests/api/partner/test_partner_auth.py` | One 401 for every bad key; the query string is never read; auth before the body (a bad body with no key is 401); failures counted per key id, 429 past the limit, 503 when the limiter is down; nothing secret in the logs |
| `tests/api/partner/test_partner_limits.py` | Read and write policies, keyed by key id, with their fail modes |
| `tests/api/partner/test_partner_errors.py` | Every partner error body is a fixed message and echoes nothing |
| `tests/api/partner/test_partner_route_table.py` | The partner route table is pinned in plain text (`/clicks` and `/me`, `GET` only, all `APIRoute`s) and equals the schema's paths: a route kept out of the schema, or a raw `Route` or `Mount`, fails (negative tests show it) |
| `tests/api/partner/test_partner_table_definitions.py` | The Core table definitions match the ORM metadata (every table, column and type, the allowed values of enum columns, the nullability the code relies on) |
| `tests/api/partner/test_partner_clicks.py`, `test_partner_clicks_report.py`, `test_partner_clicks_sql.py`, `test_partner_click_text.py` | The clicks contract without a database: exact fields, no internal id, the merchant is the key's and never the request's, two keys see their own counts, the 100-offer cap, one read-policy hit and one clicks-policy hit, the 21st read in a minute is a 429, the limiter down is a 503 and reads nothing, a database failure is a fixed 503 with a clean log, `no-store`, every refused range (a repeated parameter too) is one fixed 422 with a code and nothing echoed, the range text only on this route, one log line, the retention values with an injected clock, both statements carry their own merchant and status predicates, the public text has no cap figure and the internal docs have the real one |
| `tests/api/partner/test_partner_clicks_plan_e2e.py` (Postgres) | The plan of both statements as the role, for a merchant with a small share of a large click table: no use of `ix_click_events_occurred_at`, no sequential scan of `click_events` |
| `tests/api/partner/test_partner_clicks_e2e.py` (Postgres) | On the restricted role (a session time zone far from UTC included): the partner query and the admin report give the same per offer per day counts and order; a draft or archived offer is never named; one merchant never reads another's; a statement given another merchant's offer ids returns nothing of theirs; UTC day edges; the 100-offer cap; the retention flag |
| `tests/api/partner/test_partner_keys_e2e.py`, `tests/api/test_admin_partner_keys_e2e.py` (Postgres) | Create shows the key once; only the hash is at rest; revoke takes effect on the next request; `last_used_at` moves; a deactivated merchant's keys stop |
| `tests/api/test_partner_key_rejected_elsewhere.py` | For every main-app route, a valid partner key and nothing else never gives a 2xx and never carries the partner surface header (the open routes are held to "the key changes nothing") |
| `tests/core/test_partner_role_e2e.py` (Postgres) | The restricted role can do what the script says (the key lookup, the clicks query) and nothing else: no other column of `offers` or `click_events`, no write to either; and, named as an accepted residual, that any SQL on its session reads every merchant's granted columns |
| `tests/core/test_config_partner_site_url.py` | Production with the surface on refuses a missing, http or localhost `PUBLIC_SITE_URL` without quoting it |
| `tests/api/partner/test_partner_body_cap.py` | The 413 cannot be swallowed, converted or turned into a 500 by handlers, middleware or streaming responses |
| `tests/api/partner/test_partner_isolation.py` | `app/partner` imports only `app.core` and `app.partner`, and names no internal credential, client-IP helper or owner session; the mounted sub-app has the routes the schema is generated from |
| `tests/commands/test_partner_openapi_schema.py` | The partner schema is current and under the prefix; the internal schema has no partner path; the generator writes the frontend copy |
| `nextjs-frontend/src/__tests__/unit/lib/partner-api-content.test.ts`, `unit/app/partner-api-page.test.tsx` | The public page lists every operation of the schema and names none it lacks; every operation has prose and an example that fits its 200 schema; no example looks like a key; the limits and messages on the page are the backend's; the two copies of the schema are identical; the page is accessible in structure |

**Raw paths in tests.** An HTTP client (httpx) tidies `..` and `//` before it sends, so it cannot send the
adversarial paths. `tests/api/partner/support.py` builds the ASGI scope by hand (`path` decoded, `raw_path` as on
the wire) and calls the application directly. `Recorder` notes the `path` that reached the app, and each test checks
it is unchanged. `scripts/smoke-partner-surface.sh` sends the same paths over a real HTTP connection
(`curl --path-as-is`).

**Vercel matching.** `tests/vercel_rewrites.py` matches paths as Vercel documents (rewrites in order, first match
wins, `source` is case-sensitive, a service receives the original path). It also assumes, and cannot verify
offline, that `source` is path-to-regexp with a literal path and `(.*)` only, that a trailing slash matters and that
`(.*)` can match nothing. A rewrite with other syntax, or with a `has`/`missing` condition, makes it raise instead of
guessing.

## Launch preconditions (owner steps)

Not done by this story. Recorded in [ADR-013](../adr/0013-partner-api.md).

1. Remove `API_DOCS_ENABLED` from the production backend and redeploy. It serves the whole internal schema with no
   key.
2. Turn on Deployment Protection for preview deployments.
3. Add a Vercel Firewall rate rule on `/partner/v1/`. The rewrite sends every such request to the backend function, which
   answers the 404 itself, so unauthenticated traffic costs function time and shares concurrency with the internal API
   even while the surface is off. **This rule is a condition of switching the surface on** (next to `PARTNER_DATABASE_URL`): once on, every
   well-formed key costs a database connection and a `SELECT` that no in-backend limit bounds (the failure limit only changes the
   answer to 429), and only this rule and the role's connection limit stand between that and the shared database.
4. Check the first production run of the `partner-surface` smoke job. It needs no secret and passes whether the
   surface is off (every path is the same 404) or on (authentication comes before routing, so a "must" path answers 404 or 401, always with the
   surface header). If it fails, the backend answered a path under or around the prefix without the surface header:
   read its log before changing anything. It is also a manual step: `bash scripts/smoke-partner-surface.sh https://<domain>`.
5. Create the `freejoy_partner` role from `commands/sql/partner_role.sql` (or **re-run it**, if the role exists from before FREEJ-59: the clicks grants are new) (see *The restricted database role*, on the direct URL, with the
   password from the environment), set `PARTNER_DATABASE_URL` (ending `?sslmode=verify-full`), and grant `partner_keys.read` and
   `partner_keys.write` to the admins who should manage keys. Startup refuses `PARTNER_API_ENABLED=true` without the URL.
6. Set `PUBLIC_SITE_URL` to the public https origin of the website (no path, not localhost). Every offer in a click report carries a link built from it, so startup
   refuses `PARTNER_API_ENABLED=true` in production unless it is an https origin that is not localhost.
7. Leave `PARTNER_API_ENABLED` unset in production until FREEJ-58 is in.

The smoke is a workflow job rather than a manual step because it can run without secrets and cannot break while the
surface is off or on: a request with no key never reaches the database and is never rate limited, so every probe answers the same 404 or
401. It speaks https only, validates the base URL, follows redirects once (on the root, to find the
effective origin) and never on a probe. Whether the real Vercel edge treats the `..`, `%2e%2e`, `%0A` and `//` paths the
way the script assumes has not been seen yet; it insists on the surface header and `Cache-Control` only for paths that
cannot leave the prefix, and for the others fails only on a backend answer (`X-Request-ID` present, or a JSON error
envelope) without the surface header. That the Next.js frontend never sets `X-Request-ID` is checked in this repository
(`src/proxy.ts`, `next.config.ts`); that Vercel does not add one is not verified.


## Offer submissions (FREEJ-58)

Nothing a retailer sends is ever published by the API. A submission becomes a **draft** offer that an editor reviews, verifies
and publishes (or archives) in the admin, exactly like an imported one. Four operations, all under the key's merchant:

| Operation | What it does |
| --- | --- |
| `PUT /partner/v1/offers/{ref}` | Create or update a submission, idempotent. `ref` is the retailer's own id, `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` (a leading letter or digit: the route pattern and the table CHECK agree). 201 when created, 200 otherwise |
| `GET /partner/v1/offers` | Your submissions, newest first (`created_at DESC, id DESC`), paged (`limit` 1 to 100, default 20; `offset` 0 to `MAX_OFFSET` = 50,000), with `total_count` |
| `GET /partner/v1/offers/{ref}` | One submission |
| `POST /partner/v1/offers/{ref}/end` | The sample ran out. Takes effect at once |

Code: `app/partner/offer_routes.py` (routes), `schemas.py` (strict request models, every property described for a retailer), `content.py`
(cleaning and validation, pure), `submission_service.py` (the rules), `submission_store.py` (Core queries, every method takes
`merchant_id`), `statuses.py`, `errors.py`, `caps.py`, `write_budget.py`, `body_errors.py`, `tables.py` (Core definitions). The pure rules both
sides need moved to `app/core` (`offer_content.py`, including `payload_hash`, `offer_fingerprint.py`, `offer_vocabulary.py`);
`app/services/offer_rules.py` and `offer_fingerprint.py` re-export them, so no admin caller changed. The operations are on the public page
(`/developers/partner-api`) with prose, examples and per-operation statuses in `nextjs-frontend/src/lib/partner-api/content.ts`.

### The body of `PUT`

`extra="forbid"`: an unknown or misspelled field is a 422, never ignored. Every text is capped at the length it is stored at. A body the parser
rejects (invalid UTF-8, deep nesting, a huge integer) is the same plain 422 as a wrong shape, never FastAPI's own 400
(`body_errors.py`; `test_partner_errors.py` pins three such bodies).

| Field | Rule |
| --- | --- |
| `title` 120, `summary` 200 | required text |
| `description` | optional list, at most 5 paragraphs of 600; leaving it out and sending `[]` are the same offer |
| `offer_type` | `FREE_SAMPLE` or `FREE_TRIAL` only (a retailer cannot submit a voucher, cashback or competition) |
| `category` | the slug of an **enabled** category (`unknown_category` otherwise) |
| `url` | https, on exactly the merchant's stored website host or its `www.` form; when the website's host is a shared one (it has a path, such as `https://host.example/shop`), the link's path must be under that path |
| `postage_kind` | required: `FREE`, `COST` or `CHECK_TERMS`; `postage_amount_minor` (0 to 100000) and `postage_currency` (3 capitals) exactly when `COST` |
| `requires_card` | required, a real boolean |
| `subscription_terms` | required key, 600; `null` where there is nothing to cancel; required non-null for `FREE_TRIAL` |
| `eligibility` 400, `availability` 300 | required text |
| `steps` | optional, at most 6 of `{title 80, detail 300}` |
| `start_at`, `end_at` | required keys, ISO 8601 strings with a zone (a string of digits is refused), or `null`. `start_at` at most 90 days ahead (`invalid_window`). `end_at` after `start_at`, and in the future **for a new or changed submission**: a resend of exactly what is stored is judged before this rule, so a sync job that resends an offer whose end has passed gets `unchanged`, not a 422 |

Plain text only: markup is removed, entities decoded once, control and invisible characters dropped, whitespace collapsed
(`app/core/plain_text.py`). A text with nothing left (`<script></script>`) is refused (`empty_text`); a paragraph of `description`
that is only markup is dropped. The commercial basis, the status, featuring, verification, images and the slug are not fields:
the editor owns them. The image is the shared placeholder (tint `cream`, the merchant's name as its label).

The sanitised content is what is hashed (`content_hash`, `payload_hash` in `app/core/offer_content.py`: the canonical JSON, sorted keys, so the
order of keys, an omitted and an empty description and the same instant written `Z` or `+01:00` all hash alike; a golden digest in
`test_partner_content.py` pins the algorithm, because changing it would re-queue every offer). The stored pending payload carries `"v": 1`, the
version of that shape. **Plan for a change of shape:** bump `v`, keep a reader for `v: 1` while any proposal of that version can still wait, and
let apply refuse (`invalid_pending_payload`) a payload whose version it does not know or whose recomputed hash differs from `pending_hash`.

### What `PUT` answers (`outcome`)

| `outcome` | Meaning |
| --- | --- |
| `created` | A new draft. Needs room under the caps (below) |
| `unchanged` | The sanitised content hashes to what you last sent. Nothing is written, no audit row. The commonest call of a sync job is answered **with no row lock at all** (a read of the view; a concurrent change just orders this request before it); an archived offer still takes the locked path and its `offer_closed` |
| `refreshed` | The draft is **untouched** (nobody has edited it; the rule is `app.core.offer_fingerprint.is_untouched_draft`, the one the Awin importer uses, see [backend-awin-import.md](backend-awin-import.md#the-review-queue-and-the-importers-hashes)), so it took the new content |
| `pending_update` | An editor has edited the draft, or it is live, ended or expired: the offer and the published page are **not** changed. The sanitised content is stored in `partner_submissions.pending_payload` and the "source changed" marker is set, so the offer shows in the review queue with the proposal beside the current content |

A refreshed or queued update is audited `partner.offers.update`; a create `partner.offers.submit`. An **archived** offer (an editor's
decision) refuses updates with 409 `offer_closed`; use a new ref. Dismissing a waiting update does not re-queue the same content (the
hash is kept), so a sync job that resends unchanged data does not nag an editor; changed content is queued again. A proposal that cannot
be a valid offer (too large, a shape that fails the rules again at apply) can never be applied: apply re-validates every field and the hash.

### Statuses (derived, never stored: `app/partner/statuses.py`)

| `status` | When |
| --- | --- |
| `pending_review` | the offer is a DRAFT (waiting for an editor, or unpublished back to one) and not past its end date |
| `live` | PUBLISHED and not past its end date; `public_url` is given, **unless the offer's category has since been disabled** (then it is absent, because the page does not exist) |
| `ended` | past its end date, or EXPIRED, or archived after it was live |
| `declined` | an editor archived it and it was never published |

"Ever published" is `partner_submissions.first_published_at`, set by a database trigger the first time the offer becomes PUBLISHED
(an archived draft with a verification date still reads as declined). `update_pending` says an update waits for an editor.

### End

Sets `end_at` to the database clock, under the offer lock, only when the offer has no end date in the past already; it never touches
`status` (the public catalogue and `/go/` already treat a past `end_at` as ended, and the health job flips the status later). A start date
still in the future is cleared so the window stays valid for the editor's form. **It discards a proposal that waits for an editor** (the
audit row carries `superseded_pending`), so an editor cannot apply an old proposal and reopen the offer; applying a proposal sent *after*
the end also drops its end date when that would reopen the offer (it has none or a past one). Reopening is a new `PUT` with a future
`end_at`, queued and approved by an editor. The second call changes nothing and writes no audit row (`changed: false`). Works on a draft, a live
and an ended offer; on an archived one it is a no-op that shows its status. Audited `partner.offers.end`.

### Errors

Bodies are `{"success": false, "error": "<fixed text>"}`, plus `"code"` for a rule refusal. Nothing the caller sent is echoed.

| Status and `error` | `code` | Meaning |
| --- | --- | --- |
| 422 `Invalid request` | none | the body is not the documented shape (unknown field, wrong type, too long, missing required key, bad `ref`, unparseable body) |
| 422 `Invalid request` | `invalid_url`, `link_host_not_allowed`, `unknown_category`, `invalid_postage`, `invalid_window`, `empty_text`, `subscription_terms_required` | a value the shared rules refuse |
| 404 `Not Found` | none | no such `ref` **for you**: another merchant's ref is the same answer (one query, same body and headers) |
| 409 `Conflict` | `offer_closed` | an editor archived the offer |
| 429 `Too many requests` | `open_submission_cap`, `daily_submission_cap`, `daily_write_budget` | see below. The per-key request rate limit is the same 429 without a code |
| 503 `Service temporarily unavailable` | none | the database could not take the write in time (lock or statement timeout, deadlock, `lock_timeout` 2 s on the role): send it again. Any other database failure on a partner route is the same fixed 503 (`app/partner/failures.py`) |

An unexpected integrity violation (one the service does not expect: not `uq_offers_slug` or `uq_partner_submissions_merchant_id_ref`, which it
handles) is a bug, not a retailer's problem: it is logged and answered as a 500, not as a 503 a client would retry for ever.

### Caps and budgets

`MAX_OPEN_SUBMISSIONS = 50` submissions whose offer is still a DRAFT, and `MAX_NEW_SUBMISSIONS_PER_DAY = 20` new submissions per UTC
day, per merchant (`app/partner/caps.py`). Counted in the database in the same transaction as the insert, under a per-merchant
advisory lock (`pg_advisory_xact_lock(58001, hashtext(merchant id))`, the two-key form so it cannot collide with another feature's lock), so
concurrent requests cannot both pass. Only a **new** ref is refused; an update never is. Both are 429 with a code (not 409: they clear with
time or review, and a retailer's client already backs off on 429).

Writes (`PUT`, `end`) are also limited per key (`PARTNER_WRITE_POLICY`, 30 a minute, fails closed) and per **merchant** across all its keys
(`PARTNER_MERCHANT_WRITE_POLICY`, 2,000 a UTC day, fails closed, code `daily_write_budget`, `app/partner/write_budget.py`). Every accepted write
is an audit row, so the daily figure bounds the trail; a real sync of a few hundred offers is far below it.

### Tenancy, concurrency, audit

- Refs belong to the merchant that sent them: `(merchant_id, ref)` is unique, so two merchants may use the same ref and never see each
  other's. A `PUT` on a ref another merchant uses therefore creates **your own** submission and touches theirs not at all; a `GET` or `end`
  on it is a 404. No route takes an offer id; the store has no method that reads or writes by id alone, and the inserts of a link, a
  provenance row and a submission are `INSERT ... SELECT` from the merchant's own offer, so a wrong merchant inserts nothing
  (`tests/api/partner/test_partner_submission_store.py`; the Postgres proof is `test_partner_tenancy_e2e.py`).
- **Nothing in the database separates one merchant from another inside the restricted role** (ADR-013, accepted residual). The guard triggers
  hold the role to what a partner submission may do; the merchant boundary is the `WHERE` of the store.
- Lock order is the admin service's: the offer row, then its `offer_imports` row, then the submission row. The locks are `FOR NO KEY UPDATE`
  (the admin's are `FOR UPDATE`): they exclude every other writer but do not block the foreign-key check of a visitor's click on the offer
  (`test_the_write_locks_do_not_block_a_visitors_click_on_the_offer`). A create takes the per-merchant advisory lock first, and the unique
  `(merchant_id, ref)` is the arbiter if two first `PUT`s race: the loser rolls back its attempt (a savepoint) and continues as an update.
  The result is read from the view inside the same transaction, before the commit.
- The partner engine is built with `hide_parameters=True`: a database error never carries a bound value (a title, a url) into a log line or
  a traceback.
- Every write has an audit row, action `partner.offers.submit|update|end`, resource `offers`, `user_id` null, metadata only ids, the ref,
  the outcome and a content hash (never copy), the key id as the actor (`end` adds `superseded_pending` when it discarded a proposal). An
  unchanged resend writes none. **Mechanism:** a constrained `INSERT` on `audit_logs` for the role (five columns, no `user_id`, no `SELECT`)
  and the trigger `freejoy_audit_insert_guard` (migration 0008), which lets a writer that may not name a user append only those three actions,
  about `offers`, with an id of at most 64 characters and metadata of at most 2,048 bytes. It was chosen over a separate `partner_audit_logs`
  table because the admin audit view then shows partner activity with no change, and because the role can neither read, change nor delete the trail.
- **Archive, never delete, a partner offer.** The role has no `DELETE` and the submission cascades from its offer. An editor who deleted a
  partner offer would free its ref for a new draft and lose the retailer's status history; archiving keeps the ref (`offer_closed`).

### Data (migration `0008`)

`partner_submissions`: `merchant_id` (FK, cascade), `ref`, `offer_id` (FK, unique, cascade), `content_hash`, `pending_payload` /
`pending_hash` / `pending_at` (all set or all null; the payload is a JSON object, the sanitised content, at most 49,152 bytes by a CHECK: the
widest legal offer in 4-byte characters is about 30 KB, and `test_the_widest_offer_the_rules_allow_is_accepted_as_a_pending_update` proves it
fits), `submitted_at`, `key_id` (plain text, CHECK `^[a-z0-9]{24}$`), `first_published_at`; unique `(merchant_id, ref)`. Each submission also has
an `offer_imports` row with provider `partner` (external id = the submission id), which is what lists it in the review queue (`needs_review()` is
unchanged) and holds the importer-style hashes, and one `direct` affiliate link.

Eight triggers, because the role cannot write some columns and the database supplies or polices them (the list and what each does is in the
migration's docstring and ADR-013; they are not model objects, so `alembic check` does not see them, and the migration sets `lock_timeout` 5 s so
it fails rather than queues). The `offers` insert trigger gives a writer with no `INSERT` on `commercial_basis` the placeholder **`SPONSORED`** (the
cautious label; the column is NOT NULL with no default, so every other writer must still state it). A partner submission never sets the basis:
**publishing a partner offer requires the editor to state it in the publish request** (`commercial_basis_required` otherwise), and it is stored.
The admin offer form shows nothing preselected for a partner draft. The slug is built from the title the retailer first sent, so for a partner draft
that was never live it is rebuilt from the title as the editor sees it at the first publish (the token kept); once published it is fixed. An editor
cannot move a partner offer to another merchant (`partner_merchant_fixed`): the submission is keyed by it.

### Grants added by FREEJ-58 (column by column; `commands/sql/partner_role.sql`)

| Table | `SELECT` | `INSERT` | `UPDATE` |
| --- | --- | --- | --- |
| `merchants` | `id, name, website, active` | none, ever | none, ever |
| `offers` | the content columns, `status`, `featured`, `source_url`, `last_verified_at`, `freshness`, `publisher_notes` (the fingerprint reads them) | `id, title, slug, summary, description, category_id, merchant_id, offer_type, image_tint, image_label, image_alt, postage_kind, postage_amount_minor, postage_currency, requires_card, subscription_terms, eligibility, availability, steps, start_at, end_at` | `title, summary, description, category_id, offer_type, postage_kind, postage_amount_minor, postage_currency, requires_card, subscription_terms, eligibility, availability, steps, start_at, end_at, updated_at` |
| `affiliate_links` | all six columns | `id, offer_id, destination_url` | `destination_url, updated_at` |
| `offer_imports` | the nine columns | the eight columns it writes (not `source_changed_at`) | the hashes, `applied_at`, `source_changed_at`, `updated_at` (never `provider`, `external_id`, `offer_id`) |
| `categories` | `id, slug, enabled` | none | none |
| `partner_submissions` | all but `updated_at` | `id, merchant_id, ref, offer_id, content_hash, key_id` | `content_hash, pending_*, submitted_at, key_id, updated_at` (never `merchant_id`, `ref`, `offer_id`, `first_published_at`) |
| `audit_logs` | none | `id, action, resource, resource_id, metadata` | none |
| `click_events` | `offer_id, occurred_at, user_agent_class` (FREEJ-59) | none | none |

Never granted: `offers.status`, `last_verified_at`, `featured`, `commercial_basis`, `freshness`, `publisher_notes`, `slug` (update) and
`merchant_id` (update); `affiliate_links.provider`, `active`, `tracking_id`; any `DELETE`. `INSERT` of a column the role has no privilege
on is refused by Postgres, and `status` has the server default `DRAFT`, so a role insert is always a draft. A column grant has no row
condition, so the eight triggers add the rest: the role can change an offer only if it has a submission of the same merchant, and once the
offer is not a DRAFT only to end it. `tests/core/test_partner_role_submissions_e2e.py` proves it on Postgres: an insert naming
`status = 'PUBLISHED'` is refused, so are updates of `status`, `featured` and `last_verified_at`, an admin-action, user-named or oversized audit row, a
link of a published offer, an Awin link, a provenance row of another provider, a submission attached to a published or foreign offer, any read,
update or delete of the trail, and switching a trigger off. The script refuses to grant anything if a guard trigger is missing, changed or
disabled, or if the role can set `session_replication_role` (run `alembic upgrade head` first), and the owner re-runs it on each rollout
([platform-models.md](platform-models.md#rolling-out-migration-0008-partner_submissions-and-the-partner-guard-triggers)).

### The editor's side

The review queue lists a submission with a **Submitted by retailer** marker (list and offer page, with the merchant and the ref). When an
update waits on a non-draft or edited offer the offer page shows the proposal beside the current content and two buttons
([admin-offers.md](admin-offers.md#retailer-submissions-and-the-pending-update-view)). Apply keeps an ended offer ended unless the proposal
reopens it deliberately (see *End*), and asks for a confirmation on a live offer.

## Not built yet

Image upload, callbacks on status change, bulk feeds and retailer subdomains for links are out of scope. The hostname
(`partners.<domain>` or the path on the main domain) is an open question, set out in ADR-013.
