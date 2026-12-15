# AWIN product-feed TDD evidence

## Source and journeys

No separate plan file was used; journeys were derived from the request and its clarifications:

- As an administrator, I can import AWIN products as drafts, review/edit them, and publish explicitly.
- As an administrator, repeated imports update source-managed fields without overwriting editorial changes.
- As a visitor, I can browse published products and follow a first-party redirect to the retailer.

## RED/GREEN evidence

- Backend parser and update-schema regression tests first failed for control characters in product IDs, prices above the database `BigInteger` range, and explicit `null` titles. After the fixes, the focused parser/schema/CLI/metadata suite passed.
- Frontend tests first failed for stale admin form state after refresh, duplicate source-derived list keys, pagination beyond the API offset limit, and missing `no-referrer` on retailer images. After the fixes, all targeted product UI tests passed.
- The later C1 control-character regression failed before changing the parser to reject Unicode `Cc` characters, then passed.

## Test guarantees

| # | What is guaranteed | Test anchor | Type | Result |
|---|--------------------|-------------|------|--------|
| 1 | Malformed IDs and out-of-range feed prices are rejected with a reason code | `fastapi_backend/tests/services/test_awin_products.py::test_product_parser_rejects_malformed_or_unsafe_source_fields` | unit | PASS |
| 2 | An explicitly null title is rejected while an omitted title is allowed in a partial update | `fastapi_backend/tests/api/test_admin_products_schema.py` | schema | PASS |
| 3 | Product imports remain draft-only, reconcile source changes safely, and preserve editorial changes | `fastapi_backend/tests/services/test_awin_product_import.py` | service | PASS |
| 4 | CLI dry-run avoids database writes; import output, empty feeds, invalid bounds, missing credentials, and API errors are handled safely | `fastapi_backend/tests/commands/test_import_awin_products.py` | command | PASS |
| 5 | Public output omits affiliate destinations and only published products can resolve a destination | `fastapi_backend/tests/api/test_catalogue_products.py` | API | PASS |
| 6 | Product links use the first-party redirect, retailer images omit the referrer, and source IDs cannot collide as React keys | `nextjs-frontend/src/__tests__/unit/product-card.test.tsx`, `nextjs-frontend/src/__tests__/unit/app/products-page.test.tsx` | UI | PASS |
| 7 | Admin review form fields reset when the review token changes; public pagination does not exceed the backend offset boundary | `nextjs-frontend/src/__tests__/unit/app/admin-products-page.test.tsx`, `nextjs-frontend/src/__tests__/unit/app/products-page.test.tsx` | UI | PASS |

## Validation and gaps

- `uv run pytest --cov` — **PASS**, 5,623 passed, 1,126 skipped; total coverage 91.35% (91.0% required).
- `uv run ruff check .` — **PASS**; `uv run ruff format --check .` — **PASS**; `uv run mypy` — **PASS**.
- `uv run python -m commands.check_openapi_schema` — **PASS**, committed schema is current.
- `npm run test:unit` — **PASS**, 4,522 passed.
- `npm run typecheck` — **PASS**; `npm run check:client` — **PASS**; targeted ESLint — **PASS**.
- The production build compiled and completed type-checking and route generation, but its final step was blocked by the installed Next.js security-version fatal check. No dependency upgrade was made.
- No live AWIN request, credentials, production database write, or deployment was used. Database-backed integration tests were skipped in this environment.
