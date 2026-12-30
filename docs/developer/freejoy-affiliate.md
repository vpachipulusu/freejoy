# Freejoy affiliate redirect (`/go/[offerId]`)

Every public call to action on a real offer links to `/go/<offerId>` on Freejoy, never straight to the brand. The
route records one privacy-preserving click and redirects to the destination stored on the offer's affiliate link.
Code: `src/app/go/[offerId]/route.ts`, `src/lib/outbound/` (decision and checks), `src/lib/api/outbound.ts` (backend
call), `app/api/v1/catalogue_click.py`, `app/services/outbound_clicks.py`, `app/core/affiliate_hosts.py`. The
affiliate-disclosure copy and the compliance rules behind it are in
[`../compliance/uk-affiliate-checklist.md`](../compliance/uk-affiliate-checklist.md) (A1, A2, A5).

## The flow

```
visitor clicks <a href="/go/<id>" rel="sponsored nofollow noopener">
  -> proxy.ts                        rate limit (general policy), security headers
  -> GET /go/[offerId]               Next.js route handler (server only)
       validate the id; ignore every query parameter
       POST /v1/catalogue/offers/{id}/click   (X-Internal-Key, no session)
            offer public?  active link?  destination valid and on an allowed host?
            -> insert ONE click_events row, commit, return the destination
       re-check the destination is https; build the Location from a URL object
  <- 307  Location: <destination>   Cache-Control: no-store   Referrer-Policy: strict-origin-when-cross-origin
```

The browser never calls FastAPI. The destination is never in a page, a script or a query string: it exists only in
the `affiliate_links` row, the backend response to the Next.js server, and the `Location` header.

## Responses

| Outcome | `/go/<id>` answers | Backend answer | Click row |
|---|---|---|---|
| Live offer, usable link | `307` to the destination | `200 {"success": true, "data": {"destination_url": ...}}` | one |
| Offer that earns commission, link marked `?nd=1` (the page showed no "Ad") | `303` to the **relative** `/freebies/<slug>?ad=1`, no cache call | `409` code `disclosure_required` with the slug, `no-store` | none |
| Offer that was public and has ended | `302` to the **relative** `/freebies/<slug>?ended=1` | `410` with `expired: true` and the slug (same body as `GET /v1/catalogue/offers/{slug}`) | none |
| Unknown, draft, archived, never-live, hidden category or inactive merchant | `404` | `404 Offer not found` (one identical body) | none |
| Live offer with no usable link (none active, bad URL, host not allowed) | `404` | the same `404 Offer not found` | none |
| Malformed id | `404`, backend not called | `422` if called | none |
| Rate limited | `429` with the backend's `Retry-After` (default 60 s, capped at 3600) | `429` | none |
| Backend down, key missing, bad response, or a destination the route refuses | `503` plain text, no backend text, `Retry-After: 30` | any other status | none |
| Not a top-level navigation (`Sec-Fetch-Mode` present and not `navigate`, or `Sec-Fetch-Dest` present and not `document`: an image, iframe, script or `fetch()`) | `204`, `no-store` | not called | none |
| Speculative load (`Sec-Purpose: prefetch`) | `204` | not called | none |
| `HEAD` | `405` | not called | none |

Every response is `Cache-Control: no-store`. "Public" is decided by `CatalogueService` (`get_offer_by_id`), the same
code and the same published, not-ended, enabled-category, active-merchant rule as the public catalogue API
([backend-catalogue.md](backend-catalogue.md)), so the redirect can never follow an offer the site would not show.
`/go/` is disallowed in `robots.txt` and not in the sitemap.

## Validation rules

Applied twice, in the backend and again in the route, so a bug in one layer is not an open redirect.

1. **Only the path id counts.** It must match `^[A-Za-z0-9_-]{1,64}$`. `?url=`, `?to=`, `?redirect=`, `//evil.com`
   and every other query parameter are never read. No header, cookie or body chooses the destination.
2. **The stored URL is re-validated** with `validate_https_url` (`app/core/catalogue_urls.py`): at most 2048 ASCII
   characters; no whitespace, control or format characters, backslash or percent-encoded control character (no CRLF
   header splitting); scheme exactly `https` (so `javascript:`, `data:`, `http:` and `//host` fail); an authority is
   required (`https:host` fails); no user info (`https://good.com@evil.com` fails); no IPv6 literal; port 443 only;
   a DNS name with at least two labels whose last label is not a number (no IPv4 in any spelling, no `localhost`).
3. **The host must be allowed for the link's provider** (next section). A link that fails is skipped; the oldest
   active link that passes is used; if none passes the answer is the 404.
4. **The route repeats the https check** (`parseHttpsDestination`): a clean absolute `https:` URL with a host, no
   user info, default port, none of the forbidden characters. The `Location` is built from the resulting `URL`
   object, never by string concatenation. It also mirrors the backend host rule: ASCII only (an IDN must be
   punycode, so a Cyrillic lookalike is refused), no `%` in the written host, at most 253 characters made of valid
   1 to 63 character labels, at least one dot, no trailing dot, no IPv6 literal, and a last label that is not a
   number. The ended-offer redirect uses a slug checked against the slug pattern and a
   **relative** `Location` (`/freebies/<slug>?ended=1`), so neither `Host` nor `X-Forwarded-Host` can put another
   origin into it.

The backend logs a link id and a reason code for a refused link, never the destination. The route logs the offer id
only. Neither logs query strings, headers or request bodies.

## What a click stores, and what it does not

`click_events` has exactly these columns (a test asserts it against the live schema):

| Column | Content |
|---|---|
| `id` | generated id |
| `offer_id` | the offer |
| `affiliate_link_id` | the link followed (set to null if the link is deleted) |
| `occurred_at` | the time **truncated to the minute** by the database default, so it cannot be joined to an access-log line |
| `referrer_host` | the host name of the `Referer` header only (for example `www.google.co.uk`); no path, query, port or credentials. Checked again in the backend: anything that is not a DNS name (or is an IP address) becomes null |
| `user_agent_class` | `DESKTOP`, `MOBILE`, `TABLET`, `BOT` or `OTHER`, computed in the route from the `User-Agent` header. The raw user agent is never sent to the backend |

**Not stored, anywhere:** IP address, cookie or device id, user id, session id, email, raw user agent, full referrer
URL, query string, destination URL. The client address reaches the backend only as `X-Client-IP` for the rate limit
(from `x-vercel-forwarded-for` on Vercel and nowhere else; see `getBackendClient`), and the rate limiter keeps a
counter, not a click. The backend request body accepts only `referrer_host`, `user_agent_class` and `commission_disclosed`
(`extra="forbid"`), so a caller cannot add more; the last is a boolean the route sets to false only for `?nd=1`.

## No cookie

The route handler sets no cookie, reads no identifier from the device and writes no storage. The backend click
response sets none either. This is tested at three levels: the route unit test checks `Set-Cookie` is absent for
every outcome, the backend tests check the same, and the Playwright spec checks the browser's cookie jar is empty
after a click. A visitor's own cookies are not forwarded to the backend (`withSession: false`).

## Clicks are not conversions

A `click_events` row means "a visitor was sent to a provider through Freejoy". It is not a sale, a sign-up, a
claim, an approved commission or proof the visitor qualified. Bots, double clicks and visitors who abandon the
provider page are all stored as clicks, and nothing here deduplicates them (the admin merchant report leaves out rows
classed `BOT`, and only those: see [backend-admin-analytics.md](backend-admin-analytics.md#merchant-click-report)). The provider's network reports are the only
source for conversions and commission. Do not present click counts as "claimed" or "redeemed" numbers anywhere.

**Revenue comes from the network's reports, never from clicks.** `commands/import_awin_reports.py` reads Awin's own
transaction report and stores each transaction (status, commission and sale amounts, the click reference Awin reports)
in `network_report_rows`, matching it to an offer and affiliate link only through that reference. `/go/` emits no
click reference today, so most rows match through the reference stored in the Awin link itself (or stay unmatched);
nothing infers a sale from a click. See [backend-network-reports.md](backend-network-reports.md).

## Provider host allowlist

`app/core/affiliate_hosts.py` decides which hosts a link may point to, from the link's `provider` text (the admin
API only allows `^[a-z0-9][a-z0-9_-]{0,39}$`). A host matches an entry when it is that host or a subdomain of it
(`www.awin1.com` matches `awin1.com`; `awin1.com.evil.example` does not).

| Provider | Allowed hosts |
|---|---|
| `awin` | `awin1.com` |
| `cj` | `anrdoezrs.net`, `dpbolvw.net`, `jdoqocy.com`, `kqzyfj.com`, `tkqlhce.com` |
| `partnerize` | `prf.hn` |
| `rakuten` | `linksynergy.com` |
| `tradedoubler` | `tradedoubler.com` |
| `direct` | exactly the host of the **merchant's stored website**, or that host with `www.` added or removed. No other subdomain. A merchant with no website cannot have a `direct` link followed |
| `sample` | `example.com`, and only when `ENVIRONMENT` is `local`/`test` or Vercel is `preview`/`development` (what `commands.seed_catalogue` writes) |
| anything else | never followed |

The hosts above are the networks' tracking domains as commonly used; **confirm each against the network's own
documentation or your account before relying on it** (they are unverified here). Networks that use a vanity domain
per publisher (for example Impact) are deliberately not listed: add the exact domain you were given.

**`direct` trusts the merchant website.** The merchant's `website` is written by an admin through the admin API, so a
`direct` link is only as trustworthy as that field and the admin accounts that can edit it. Every create and update
of a merchant is audited (`admin.merchants.create` / `admin.merchants.update`) and the audit row holds the old and
new `website`, so a change can be traced. When a website changes while the merchant has active `direct` links, the
backend logs a warning with the merchant id and the link ids (never URLs). Treat `merchants.write` as a sensitive
permission.

**Add a provider:**

1. Get the exact tracking host(s) from the network (not a guess, not a wildcard for a shared domain).
2. Add an entry to `PROVIDER_HOSTS` in `app/core/affiliate_hosts.py` and a row to the table above. This is a code
   change, reviewed in a pull request, on purpose: the allowlist is the control that keeps `/go/` from being an open
   redirect if an admin account or a database row is ever wrong.
3. Add a test in `tests/core/test_affiliate_hosts.py` (the parametrised test covers every registered provider
   automatically) and, for a real link shape, a case in `tests/services/test_outbound_clicks.py`.
4. Create the affiliate link in the admin with `provider` set to the new key. The admin API checks the URL shape
   **and** the provider/host pair when a link is created or when its provider or destination changes: an unknown
   provider is a `422` (`unknown_provider`) and a host the provider may not use is a `422` (`destination_not_allowed`,
   "Destination host is not allowed for this provider"). Switching a link **off** does not re-check, so a link
   that predates a rule can still be deactivated; switching one **on** does, so a legacy link with a bad host
   cannot be revived (`422 destination_not_allowed`).

The redirect repeats the check every time a link is followed, because rows can change outside the admin API and a
merchant's website can change after a `direct` link was saved. A link that fails there is skipped (the offer's
`/go/` answers 404 and the backend logs `affiliate link <id> refused: host not allowed`).

## Rate limits

- `src/proxy.ts` rate limits every `/go/*` request with the general policy (200 per minute per client, in-memory).
  `/api/*` rules are unchanged. Buckets are kept **per scope** (`auth`, `api`, `general`), so `/go/` traffic cannot
  spend the auth bucket and an exhausted auth bucket does not block `/go/`. A refused request is `429`,
  `Cache-Control: no-store`, with the security headers.
- The client key is `x-vercel-forwarded-for` on Vercel. **Off Vercel there is no trusted proxy header, so every
  client shares one `unknown` bucket per scope** (all `/go/` traffic together counts against 200 per minute). That
  is fine for local runs and previews behind a single caller; do not rely on this limiter alone behind another host.
  The backend has the same gap when Next.js forwards no `X-Client-IP`: every visitor then shares one backend key, so
  the per-address recording limit below is **skipped** for such a request (it would cap everybody at 5 recorded
  clicks per offer a minute in total); the shared admission key already holds that deployment to 60 requests a minute.
- The backend limits `POST .../click` in up to three steps, in this order (`app/core/rate_limit.py` for the policies; the first
  is a router dependency, the other two are made in `app/api/v1/catalogue_click.py`, in a dependency that reads the body):
  - `OUTBOUND_CLICK_POLICY`, 60 per minute per forwarded client IP (key `outbound_click:ip:{client key}`). Over it the
    answer is `429` with `Retry-After`.
  - `OUTBOUND_CLICK_OFFER_POLICY`, 5 per minute per client address **and** offer (FREEJ-63; key
    `outbound_click_offer:ip:{client key}:offer:{offer id}`), for every class except `BOT`, and only when
    a client address was forwarded. Over it the visitor is **still redirected** (never a `429` from this limit) but **no click
    row is written**, and step 3 is **not** hit, so one address can never use more than 5 of an offer's recording budget a
    minute. Before FREEJ-63 about ten addresses sending an empty or ordinary browser user agent filled the 600 below. Fails
    open. A request classed `BOT` skips this step and goes straight to its own bot bucket, as before FREEJ-63, so a bot on a
    shared address never uses up that address's 5 counted clicks. A request with no forwarded address skips it too (above).
  - A per-offer budget, in one of two buckets chosen by `user_agent_class` (FREEJ-62). A request that reaches the handler
    makes at most two recording-limit hits (steps 2 and 3), plus one signal hit when the main bucket denies (below); a
    request refused with 401, 429 or 422 makes none. The sequences are: counted class with a forwarded address,
    admission, address-and-offer, main bucket; `BOT`, admission, bot bucket; no forwarded address, admission, offer bucket:
    - `OUTBOUND_OFFER_POLICY`, 600 per minute per offer id (key `outbound_offer:offer:{offer id}`), for every class
      except `BOT` and for a request with no class. Over it the visitor is **still redirected** (the click endpoint
      answers `200` with the destination) but **no click row is written**.
      **Trade-off:** click counts are capped at 600 clicks for one offer in a minute, so a crowd of distinct clients cannot inflate
      one offer's count faster than that, and a genuine surge is undercounted rather than turned into refused visitors.
      The redirect itself is never refused because of this cap. A cap-spent request still goes through every other
      check (public offer, usable link, allowed host).
    - `OUTBOUND_OFFER_BOT_POLICY`, 60 per minute per offer id (key `outbound_offer_bot:offer:{offer id}`), for requests
      classed `BOT`. A `BOT` request never spends the 600 budget, so automated traffic from many addresses cannot
      use it up and leave genuine clicks unrecorded. Past the bot cap the request is not recorded and the redirect is unchanged.
  - All three fail open like the other public catalogue routes (a limiter outage records the click as usual, with a
    warning that carries the request id and a Sentry report), whichever limit was asked.
  - **IPv6 is grouped by /56 for the two click keys** (`CLICK_IPV6_GROUP_PREFIX`, `client_bucket(address, ipv6_prefix)`,
    passed by `limit_by_client_ip(policy, ipv6_prefix)` and `client_key(request, ipv6_prefix)`), where every other policy
    (sign-in, public catalogue, public settings, subscribers) keeps /64; the partner policies are keyed by key id, not
    by address. A host with a routed /56 holds 256 /64 networks, which would be 256
    separate clients. IPv4 and IPv4-mapped IPv6 are unchanged. **This changes the key of `outbound_click:ip:` for IPv6
    clients** (from `...::/64` to `...::/56`): counters under the old key are never read again and simply expire, so
    nothing needs migrating. The Next.js proxy limiter and `client-bucket.ts` are not part of this and stay as they are.
  - **The cap signal.** When step 3 denies a request for the **main** bucket, the backend logs one warning,
    `offer recording cap reached`, with `offer_id`, `scope` (`outbound_offer`) and `request_id`, at most **once per clock
    minute per offer** (two lines can be adjacent across a minute boundary: with a limit of 1 the Upstash sliding window
    behaves as a fixed window). The once-a-minute rule is the limiter itself: `OUTBOUND_OFFER_CAP_SIGNAL_POLICY`, 1 per
    minute, key `outbound_offer_cap_signal:offer:{offer id}`, hit only on the denied path (an allowed request costs no extra
    call). It fails open: if that hit cannot be answered there is no traceback, no Sentry report and no route-level line (the
    limiter adapter still logs its one-line `rate limiter call failed` warning), so an outage cannot become an error line
    per request in this route. It is a warning in the structured log (the JSON formatter emits `offer_id` and `scope`), never a
    Sentry event, and carries no destination, address or user agent. There is no such signal for the bot bucket or for the
    per-address limit (both are expected to be hit by a flood). **How an operator reads it:** search the backend logs
    for `offer recording cap reached`; the `offer_id` says which offer's count is capped for that minute, and a line every
    minute for hours means a sustained flood (or a genuinely viral offer). Check that the offer id exists: the signal can
    fire for a nonexistent id, because the budget is spent before the offer is resolved. No line means the main budget was
    not spent; it does not mean there was no flood.
  - **Where the class comes from.** The browser never calls the backend. The `/go/[offerId]` route handler
    (`src/lib/outbound/respond.ts`) computes the class from the visitor's `User-Agent` header with `classifyUserAgent`
    (`src/lib/outbound/validation.ts`) and sends it, with the internal key. The visitor controls that header, so
    the class is a label, not proof.
  - **Residual (accepted).** One address (or one /56) can no longer fill an offer's budget, but about 120 addresses or
    /56 blocks (600 divided by 5) can still fill it in a minute. The reported count is then inflated by the flood, genuine
    clicks in that minute are not recorded, and the rows cannot be told apart afterwards. The cap signal makes a spent
    budget visible; it does not stop it. The attacker side, in full:
    - The same 120 addresses fill 12 offers at once (60 admitted requests each); each further offer costs 10 more, as before
      FREEJ-63. A host with a routed /48 holds 256 /56 blocks and can still fill an offer's budget alone. One address can
      still add 5 recorded clicks a minute to each of 12 offers with no log line; the cap signal only fires at 600.
    - The genuine-visitor side: a client key can be many people (one IPv4 address behind carrier-grade NAT, an office or a
      campus, or the subscribers of one IPv6 /56). Their sixth click on one offer in a minute is not recorded, however quiet
      the minute is, and at /56 they share the 60 a minute admission limit, which answers 429. No signal fires for these
      denials.
    - Not done in FREEJ-63, on purpose: treating requests without `Sec-Fetch-Mode` differently, resolving the offer before
      spending recording budget, the Upstash plan cap, and any change to `fail_closed` handling.
- The proxy keys IPv6 clients by their full address, while the backend groups them by /64 (/56 for the click keys). This pre-existing gap
  is not specific to `/go/`: one IPv6 subscriber can spread requests over many addresses to get more proxy
  buckets, though the backend limits above still apply.

## What to tell a retailer about clicks

The admin report (`/admin/analytics`, "Clicks by merchant", with a CSV download) is the evidence for a retailer listed
directly. Send the CSV and say plainly:

- A click is one visitor sent from Freejoy to your page. It is **not** a sale, a sign-up or a claim, and it is not a
  count of different people: someone who clicked twice counts twice.
- We leave out clicks from visitors identified as automated (bots). We filter nothing else, so some automated or
  accidental traffic can remain.
- Days are UTC days. We record the time of a click to the minute and keep **no** visitor identity (no IP address, no
  cookie, no account), so we cannot say who clicked or how many were new.
- We keep click records for 13 months. A report that starts earlier than that is missing its oldest days.
- Your own figures (orders, visits from our referrer) are the only measure of what the clicks became; we never claim
  sales from clicks or call them redemptions.
- Your live listings are in the file (up to 100 offers, busiest first), with 0 where one had no clicks.
- Recording is rate limited for each offer, so in a very busy minute, or when many clicks on one offer come from one
  network in a minute, some clicks are not recorded and the count can be low. Counts can also be overstated by automated
  traffic that does not identify itself as automated.

Internal only, never sent to retailers: the limit is the 600 a minute described above (`OUTBOUND_OFFER_POLICY`), and
one address may have 5 clicks a minute for one offer recorded (`OUTBOUND_CLICK_OFFER_POLICY`). Bot clicks
have their own, smaller cap (`OUTBOUND_OFFER_BOT_POLICY`), so the excluded bot figure on the admin page is a minimum. One address can still inflate an offer by 5 a minute; about 120 can fill its budget.

A retailer with a partner API key reads the same counts itself, `GET /partner/v1/clicks`, with its own text in the answer (what a click is, bots left out, UTC days, the retention, and that recording is rate limited, without the figure) ([backend-partner-api.md](backend-partner-api.md#click-counts-get-partnerv1clicks-freej-59)).

## Retention

Click rows are kept for **13 months (395 days)** and then deleted by `commands/prune_click_events.py`:

```bash
uv run python -m commands.prune_click_events            # default --days 395
uv run python -m commands.prune_click_events --days 90  # a shorter period; 0 or less is refused
```

It deletes rows whose `occurred_at` is older than the period, in committed batches of `--batch-size` rows (default
10000; the ids come from a limited subquery served by `ix_click_events_occurred_at`, migration `0003`), and prints
the total. If a batch fails it prints the error type and **how many rows were already deleted** to stderr and exits
1; the earlier batches stay deleted and a rerun carries on. It is safe to repeat. The period is
stated on the privacy page ("If you use an offer button"): change both together.

**Schedule.** `.github/workflows/scheduled-housekeeping.yml` runs it daily at 03:17 UTC when
`HOUSEKEEPING_AUTO_ENABLED=true` in backend settings (with the default `--days`;
after the offer health check, as its own step), using the `HOUSEKEEPING_DATABASE_URL` secret of the `housekeeping` GitHub Environment. A day with
nothing older than the period prints `deleted 0 click events`. It needs `SELECT` and `DELETE` on `click_events`
only. Setup, running it by hand and what a failure looks like:
[backend-offer-health.md](backend-offer-health.md#scheduling) and
[workflow.md](workflow.md#owner-setup-scheduled-housekeeping).

## Referrer policy

The redirect sends `Referrer-Policy: strict-origin-when-cross-origin`. The destination learns only the Freejoy
**origin** (never a path or query), which affiliate networks use to verify the referring domain; `no-referrer`
would leave clicks unattributed. This is a deliberate decision, recorded in the compliance checklist (A5.3).

## Running and testing it locally

Unit tests: `npm run test:unit` (route, wrapper, validation, CTA, proxy) and `uv run pytest` in the backend. The
`*_e2e.py` tests (`tests/api/test_catalogue_click_e2e.py`) need `TEST_DATABASE_URL`: they prove one row per
successful click, no row for any refusal, the column set, hostile stored destinations and the allowlist.

Playwright (`src/__tests__/e2e/go-redirect.spec.ts`) needs a production build, a running backend with seeded data and
the offer ids, so it skips unless they are set. The slug is optional: with it the spec also clicks through from the
real offer page (the frontend must use the catalogue API source, which is the default):

```bash
# backend (fastapi_backend/), against a local *_test or dev database you own
uv run alembic upgrade head && uv run python -m commands.seed_catalogue
uv run uvicorn app.main:app --port 8172 --no-access-log        # ENVIRONMENT=local, BACKEND_INTERNAL_KEY set
# ids: a live offer, an ended one (status EXPIRED), a draft
psql ... -c "select id, slug, status from offers where slug in ('coffee-discovery-pack','laundry-sheets-sample','cat-pouch-tasting-sample')"

# frontend (nextjs-frontend/)
npm run build && BACKEND_API_URL=http://127.0.0.1:8172 BACKEND_INTERNAL_KEY=<same key> npx next start -p 3190
GO_E2E_LIVE_OFFER_ID=<id> GO_E2E_LIVE_OFFER_SLUG=<slug> GO_E2E_ENDED_OFFER_ID=<id> GO_E2E_DRAFT_OFFER_ID=<id> \
  E2E_BASE_URL=http://localhost:3190 npm run test:e2e:go
```

`test:e2e:go` uses `playwright.go.config.ts`: chromium only, no login project and no web server.
`npm run test:e2e:local -- src/__tests__/e2e/go-redirect.spec.ts` also works if the ids are exported, but it runs the auth
setup project first and therefore needs `.env.e2e.local` ([local-e2e.md](local-e2e.md)).

## When the page says "Ad"

The "Ad" label and the commission sentence appear beside the button only when the offer earns Freejoy a commission
(FREEJ-60): its confirmed commercial basis is `AFFILIATE`, or the link `/go/` would follow right now is on an affiliate
network. "Sponsored" is a different disclosure and does not depend on it.

- **The flag.** `GET /v1/catalogue/offers/{slug}` returns one extra required boolean, `earns_commission`, on the
  detail body only (`OfferDetailData`, which extends the list item `OfferData`). The list endpoint does not carry it: a
  card links to the offer page and never to the provider, so no list page needs it, and leaving it off avoids a link
  lookup per list item. It never exposes the provider, the commercial basis, the link id or the destination.
- **One rule, three uses.** `app/core/followed_link.py` holds the selection and the rule. Selection: take the active
  links in stored order (oldest first), skip any whose destination is not a clean https URL or whose host the provider
  may not use, follow the first one left (`first_usable_link`). Rule (`offer_earns_commission`, which takes the basis as a
  plain boolean so `core` imports no models): the offer earns when its basis is `AFFILIATE` or the followed link's
  provider is not `direct` and not `sample`; no usable link and a basis other than `AFFILIATE` gives false. The same
  function serves `OutboundClickService` (to pick the destination and to run the click guard below) and
  `OfferCommissionService` (`app/services/offer_commission.py`, which takes the offer record and so reads its basis
  without another query; it computes the page flag). `tests/services/test_offer_commission.py` runs the click, the guard
  and the flag over the same stored links for every basis (both orders, an unusable first link, no links, the sample
  provider); `tests/api/test_catalogue_e2e.py` does the same against Postgres.
- **Why the basis counts.** A `direct` link to a merchant's own domain can still pay commission (a merchant-domain
  programme with a `?tag=` or `?ref=` link); the admin API accepts only `direct` for the merchant's own host, so the link
  cannot say so. The editor's confirmed basis does: `AFFILIATE` on a `direct` link means "this earns a commission".
- **What each state shows.**

  | Basis | Followed link | Shown |
  |---|---|---|
  | any | network | "Ad", then the button, then "Freejoy is paid a commission by the brand ..." (sponsored: plus "Freejoy may also earn a commission ...") |
  | `AFFILIATE` | `direct` or none usable | the same as above |
  | `SPONSORED` | `direct` or none usable | "Sponsored" badge and the sponsored sentence only: no "Ad", no commission wording |
  | `EDITORIAL` | `direct` or none usable | the button and the redirect notice only: no "Ad", no commission sentence, no "Sponsored" |

  `direct` with `EDITORIAL` is therefore the only combination shown without "Ad" or "Sponsored". A link that is not
  shown as an "Ad" still goes through `/go/` with the `sponsored nofollow noopener` rel.
- **The click guard.** The page cannot be trusted to be current (below), so the link says what the page disclosed. When
  the page shows no "Ad", `AffiliateCta` renders `/go/<id>?nd=1` ("not disclosed"); otherwise the plain `/go/<id>`. The
  route (`src/lib/outbound/respond.ts`) accepts exactly one `nd` parameter with the exact value `1`; any other value, a
  repeated `nd` and every other parameter count as disclosed. For `nd=1` it sends `commission_disclosed: false` in the click
  body (the field is left out otherwise; the backend default is true). After the link is chosen and before any row is
  written, `OutboundClickService.record_click` runs the same `offer_earns_commission` rule: if the click is undisclosed
  and the offer earns, the outcome is `DisclosureNeeded(slug)`, the router answers `409` with code `disclosure_required`
  and the slug (`Cache-Control: no-store`, no destination), and nothing is recorded. The route then answers a
  relative `303` to `/freebies/<slug>?ad=1`, built from a slug that passes `isOfferSlug`. The offer page
  (`src/app/(public)/freebies/[slug]/page.tsx`) reads exactly one `ad` parameter with the exact value `1`
  (`forcesDisclosure` in `src/lib/outbound/disclosure.ts`, the same exact-match rule as `nd`) and renders the hero as if
  the offer earned: "Ad", the commission sentence and a plain `/go/<id>` link without `nd`, so the next click is treated as
  disclosed and there is no loop. Any other `ad` value, a repeated `ad` or none leaves the mapped flag alone. **The click
  route never touches the catalogue cache** (no tag expiry, no path revalidation): an anonymous request must not be able
  to expire the cache for every page. `nd` can only make the redirect stricter and `ad` can only add a disclosure, so a
  forged value of either gains nothing (a forged `nd=1` gets a bounce to the offer page; a forged `ad=1` gets an "Ad"
  label the offer might not need). The canonical URL, the Open Graph URL and the JSON-LD are built from the slug and never
  carry `ad` (a test asserts it). Nothing is logged beyond the offer id and the reason.
- **A missing flag discloses.** `mapOfferDetail` (`src/lib/catalogue/api-mapper.ts`) carries a boolean as sent and, when
  the flag is absent or not a boolean (an older backend), keeps the offer, logs a warning with the slug and stores `null`
  ("unknown"); list items map to `null` too. `OfferHero` passes `earnsCommission !== false` to the call to action, whose
  `earnsCommission` and `sponsored` props are required, so "unknown" shows "Ad" and the commission sentence: that
  over-discloses, which is the safe side under UK ASA rules.
- **Freshness.** The detail read is cached by the frontend for 60 seconds. `unstable_cache` would serve a stale entry of
  any age while it refreshes in the background, so `fetchOffer` stamps each entry with the time it was read and reads the
  backend directly when the entry is older than `CATALOGUE_REVALIDATE_SECONDS`. After an editor changes the links or the
  basis, the page can therefore describe the previous state for at most about a minute in the normal case. A page that
  over-discloses for that minute does no harm. A page that under-discloses (a stale "no Ad" link whose offer now earns,
  or a tab opened earlier) is caught by the click guard: the visitor is bounced to the offer page with `?ad=1`, which shows
  the disclosure whatever the cached flag says, and nothing is recorded or sent to the brand. The stale cached entry is
  not expired by that bounce; it ages out on its own within the 60 seconds above. What remains: a bounce for the visitor
  in that case, and the fact that a link without `?nd=1` followed by hand or from a bookmark (no page involved) is
  unaffected. Only an admin action that calls `refreshPublicCatalogue` clears the cache sooner; the Awin import and direct
  database edits do not.
- **Deploy order: backend first, then frontend.** The generated client and the schema treat `earns_commission` as
  required, and the frontend sends `commission_disclosed`, so the backend that understands both must be live before the
  frontend. Against an older backend the frontend still works and discloses (a missing flag is unknown), but the click
  guard would be absent and `commission_disclosed` rejected with a 422 (the body is `extra="forbid"`), so that order is
  not supported. No migration and no data change: everything is computed from rows that already exist. To roll back,
  revert the frontend first, then the backend.

## Known limits and follow-ups

- Fixture (demo) offers keep the "Demo offer" dialog: their ids have no row, so `/go/` would answer 404. The CTA
  switches to the link when a page passes `offerId` (`OfferHero` does so for `demo: false` offers).
- **`direct` and `SPONSORED`.** A `direct` link points at the merchant's own site and earns no network commission, so
  nothing about the link says how the listing is paid for; that is what the offer's commercial basis is for. A
  `direct` link on an offer marked `SPONSORED` means "the merchant pays or gives a benefit for this listing, and there is
  no network in between": visitors see the "Sponsored" label and a sentence next to the button, and the click is still
  counted like any other. A `direct` link on an `EDITORIAL` offer means no payment at all, and one on an `AFFILIATE` offer
  means a commission through the merchant's own programme (the page then shows "Ad"). Publishing an offer with no network link
  needs the editor to confirm the basis ([backend-admin-catalogue.md](backend-admin-catalogue.md#commercial-basis)). The
  outbound `rel` is `sponsored nofollow noopener` for every basis. A sponsored offer's call to action does not state
  as fact that a commission is paid: it says the listing is sponsored and that Freejoy "may also earn a commission"
  (see [When the page says "Ad"](#when-the-page-says-ad)).
- The "Ad" label and the sentence "Freejoy is paid a commission by the brand if you take up this offer through this
  link." are from the compliance checklist and still need the reviewer's sign-off on wording. Offer cards do not
  carry the label yet (checklist A1.3).
- Each valid request writes a row; nothing deduplicates repeated clicks, so a visitor who clicks twice counts twice.
  The per-client and per-offer limits only bound the rate.
- `click_events.referrer_host` comes from the visitor's browser and is untrusted
  (see [platform-models.md](platform-models.md)).
- `prune_click_events` is scheduled daily by the housekeeping workflow (see Retention above); a skipped or disabled
  schedule (on a public repository GitHub pauses cron after 60 days without activity) only delays deletion.
- A destination that no longer answers is not detected on the click path (the visitor gets the provider's error page).
  `commands.check_offer_health` reports dead offer source URLs and `direct` links, but it never requests a network
  provider's tracking link (that would record a click), so a dead `awin`, `cj` or other network link is only visible in
  the network's own reports. See [backend-offer-health.md](backend-offer-health.md); the housekeeping workflow runs it
  daily.
