# ADR-015: Backend-controlled GitHub Actions maintenance schedules

- **Status:** Proposed (implementation follows the owner-approved plan; ADR sign-off pending)
- **Date:** 2026-12-30
- **Deciders:** product owner (implementation requirements approved; ADR sign-off pending)

## Context

Housekeeping and Awin sync are scheduled GitHub Actions workflows. The commands run on GitHub-hosted runners and
connect to the database using dedicated environment credentials; FastAPI/Vercel does not run a scheduler or these
maintenance commands. Operators need to choose automatic or manual-only execution through backend deployment
settings, with manual-only as the safe default.

## Decision

Keep maintenance execution on GitHub Actions. Add `HOUSEKEEPING_AUTO_ENABLED` and `AWIN_SYNC_AUTO_ENABLED` backend
settings, both defaulting to `false`. Before a scheduled run, the workflow reads the corresponding boolean from
`GET /ops/job-schedules`; manual dispatch bypasses this check and retains its existing guards. `AWIN_SYNC_ENABLED`
remains the independent master opt-in for Awin processing.

Protect this read-only endpoint with a dedicated `JOB_SCHEDULES_API_KEY`, not `BACKEND_INTERNAL_KEY`. It returns
only the two mode booleans and compares the credential in constant time. Vercel exposes only this exact path through
a rewrite to the FastAPI service; GitHub Actions calls it through the production site's public origin. A missing key
produces 503, an invalid key 401, and workflow query failures stop scheduled execution.

## Alternatives considered

- **Run scheduled work in FastAPI/Vercel:** rejected because maintenance must stay on GitHub-hosted runners rather
  than consume serverless runtime.
- **Use only GitHub Environment variables as switches:** rejected because operators asked to control automatic
  modes in backend settings.
- **Reuse `BACKEND_INTERNAL_KEY`:** rejected because that key grants access to the broader internal API; schedule
  reads use a separate, purpose-specific credential.

## Consequences

- Automatic schedules remain disabled until an operator sets the backend flags to `true`; Vercel must be redeployed
  for changed environment settings to take effect.
- Each relevant GitHub Environment needs `JOB_SCHEDULES_API_URL` (the production site origin) and the same
  `JOB_SCHEDULES_API_KEY` value configured in FastAPI/Vercel. The API key must be at least 32 characters.
- Manual runs continue to work with their existing environment and authorization checks. Automatic Awin processing
  still requires `AWIN_SYNC_ENABLED=true`.
- Schedule query availability becomes a prerequisite for automatic runs. Fail-closed behavior avoids running under
  stale or unknown settings.
