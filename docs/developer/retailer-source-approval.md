# Retailer source approval

**Decision (2026-12-24): no approved live sources.** The production registry is empty. This review
looked at public official terms only; it did not request any product, category, search, or
checkout pages, contact vendors, or test an automated collector against them.

| UK candidate | Official evidence | Decision |
| --- | --- | --- |
| [Riverford Organic Farms](https://www.riverford.co.uk/terms-and-conditions) | Website terms §§2.2–2.3 permit limited personal use and require express written permission for commercial exploitation or distribution. They do not explicitly authorize this project's automated access. | Not approved for automation or catalogue reuse. |
| [Abel & Cole](https://www.abelandcole.co.uk/terms-conditions) | User Conditions §2 permits viewing but restricts other use or reproduction, including use in another website or for direct commercial gain. Viewing permission is not permission to automate collection. | Not approved for automation or catalogue reuse. |

This is not a determination that no UK retailer offers an appropriate licence. No explicit
permission covering **both** automated access and Freejoy's downstream use was demonstrated
for the sources reviewed. A public listing, a permissive `robots.txt`, or permission to link
does not establish both rights.

## What is implemented

`app.core.retailer_sources` defines immutable retailer and page records. Page IDs resolve only
within the reviewed registry. Definitions require canonical HTTPS URLs with an exact path;
this validates configuration syntax, not the eventual network destination. The asynchronous
`collect_retailer_page(retailer_id, page_id)` boundary returns `source_not_approved` for an
unregistered page and `isolation_unavailable` even for a registered fixture. Neither path
performs network I/O or passes bytes to a parser. There is no live transport, HTML parser,
Botasaurus dependency, or generic HTTP/browser fallback in this boundary.

The separate admin discovery flow (`POST /v1/admin/retailer-imports/discovery/search`) uses
fixed UK-targeted Brave Search queries to find candidate domains. It validates and stores only
bounded search metadata, deduplicates on registrable domain, and requires an admin to approve
or skip each candidate. A search result is not an approved live source: approval does not fetch
the domain, authorize reuse, configure an adapter, or create an offer draft. `BRAVE_SEARCH_API_KEY`
is optional and must be configured in the backend environment to use discovery.

## Botasaurus transport review (2026-12-24)

**Blocked:** Review of the exact PyPI source releases
[`botasaurus==4.0.97`](https://pypi.org/project/botasaurus/4.0.97/#files) and
[`botasaurus-requests==4.0.38`](https://pypi.org/project/botasaurus-requests/4.0.38/#files)
did not identify a plain request path that can enforce this project's network boundary.
The source archives were read without installing or executing them. No retailer endpoints
were contacted for this transport review.

| Release source | Relevant behavior and limitation |
| --- | --- |
| `botasaurus` 4.0.97, `PKG-INFO:49`, `botasaurus/request.py:1–3`, `botasaurus/create_request.py:1–10` | The dependency on `botasaurus-requests` is not version-pinned. The framework's request entry point uses the companion package's `Request`; it does not implement a separate plain transport. |
| `botasaurus-requests` 4.0.38, `botasaurus_requests/request_class.py:12–60`, `session.py:196–240`, `reqs.py:106–114` | The convenience GET defaults to following redirects and sending a Google referrer. Its default request session uses a browser TLS profile. Disabling redirects and setting TLS verification do not change the underlying transport. |
| `botasaurus-requests` 4.0.38, `botasaurus_requests/client.py:314–327,380–405,470–492`, `response.py:291–319` | Python passes the URL and optional proxy to a native bridge and buffers the bridge's full JSON response before returning it. The bridge contract exposes no dial hook or connected peer IP, and no response byte ceiling or streaming body that would let the caller enforce one before buffering. Certificate validation or certificate pinning does not attest the connected IP; a post-response size check is too late. |
| `botasaurus-requests` 4.0.38, `botasaurus_requests/cffi.py:73–83,97–117,132–152,213–219` | The source archive bundles no native library. Normal import starts the bridge and, if the library is missing, looks up GitHub releases and downloads a matching asset with redirects enabled. Pinning the two Python packages alone does not pin that binary or prevent extra network calls. The module switch that skips bootstrap also leaves the library unset; it is not a fetch transport. |

A separate process is useful for credential separation, but by itself it does not enforce
destination, request-path, or byte budgets. Do not create an entry point against these
releases on the assumption that an environment setting, a URL precheck, or a generic CONNECT
proxy supplies those controls. Revisit only with a pinned plain transport or an independently
enforced and tested egress boundary that closes these gaps, including native asset provenance,
without browser impersonation. Until then, the collector contract is unchanged and remains
fail-closed.

## Before adding a live source

1. Record the retailer's written authorization or official licence, review date, owner, and
   expiry. Verify permission for the exact HTTPS host and paths, intended automated access
   and frequency, permitted fields, storage, and publication in the Freejoy catalogue.
   Document attribution, retention, and revocation conditions. Keep a narrow, fixed parser
   under source review; never take URLs or selectors from a job or from an admin form.
2. Prove isolation with offline tests. If used, pin and review an ordinary Botasaurus mode
   and its runtime dependencies. Upstream's [documentation](https://github.com/omkarcloud/botasaurus)
   does not establish an isolated deployment for Freejoy. Require certificate verification
   for the exact hostname, exact path enforcement, and checks on the IP actually connected
   to, not just a DNS preflight. Block private and special-use destinations, redirects,
   subrequests, tracking, stealth, and credential or cookie reuse.
3. Set and enforce source-specific request, concurrency, wall-clock, and response-size
   limits, including decoded size. Denials and challenges must stop collection, not trigger
   circumvention. Observe `Retry-After` without immediate retries. The fetch/parser process
   must have no database credentials or database route; use separate least-privilege
   credentials for any worker-side writes and never expose application credentials to it.
4. Keep collection disabled if any permission expires, is withdrawn, or any required
   control cannot be enforced. A failed or unmade request is not evidence that an offer ended.

## Offline verification

From `fastapi_backend`, the initial `uv run --frozen pytest -q tests/core/test_retailer_sources.py`
run failed during collection because the registry did not exist. The same focused test target
with `--cov=app.core.retailer_sources --cov-report=term-missing` then passed all 16 tests at 100%
module coverage. The tests exercise frozen definitions, checked URL shapes, invalid registry
keys, and typed failure results; the registered fixture aborts if the collector attempts DNS
resolution or a socket connection. No live source, parser, or network-isolation deployment
was tested or enabled.
