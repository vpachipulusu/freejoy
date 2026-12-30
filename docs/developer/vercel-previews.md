# Vercel deployments: only `main` deploys, previews are manual

The root `vercel.json` deploys one Vercel project with two services (ADR-011): `nextjs-frontend` (public) and
`fastapi_backend` (internal, reached through the `BACKEND_API_URL` service binding, plus the exact public rewrites for
`/webhooks/stripe`, `/partner/v1/...` and the authenticated `/ops/job-schedules` settings query). Only `main` deploys
automatically; branch pushes and pull requests create no deployment at all, so the `CI gate` check is the only
thing a merge waits for and the Hobby plan's limit of 100 deployments per day is not spent on previews.

## What builds

| Push | Vercel creates a deployment? |
| --- | --- |
| `main` | Yes (production) |
| Any other branch or PR | No deployment record at all |
| `vercel deploy` from the CLI | Yes (not Git-triggered, so Git settings do not apply) |

The setting is in both `vercel.json` files (root and `fastapi_backend/`):

```json
"git": { "deploymentEnabled": { "main": true, "**": false } }
```

`deploymentEnabled` is per branch and cannot read the commit message, so there is no commit-message opt-in; a
preview is made by hand.

## Getting a preview on purpose

Deploy by hand from your checkout (does not use Git, so it always creates one deployment):

```bash
npm run vercel:pull && npm run vercel:build && npm run vercel:preview
```

Each manual preview counts toward the daily limit. Preview deployments need their own preview environment variables
(including their own preview `DATABASE_URL_DIRECT`, never production secrets); backend preview deployments
automatically run `uv run python -m commands.deploy_migrate` (`alembic upgrade head`) against the preview database and
fail the build if no database URL is configured.
`.github/workflows/vercel-preview.yml` does the same from a manual workflow run when `VERCEL_TOKEN`,
`VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` are set as repository secrets.

## Fallback: Ignored Build Step

`scripts/vercel-ignore-build.sh` is kept as a fallback for projects that cannot use `deploymentEnabled`: set it as the
dashboard Ignored Build Step (`bash scripts/vercel-ignore-build.sh`), or as `ignoreCommand` in a per-service
`vercel.json`. It builds `main` always and other branches only when the latest commit message contains
`[deploy preview]`. Two constraints:

- A `vercel.json` that defines `services` cannot carry a top-level `ignoreCommand`: Vercel rejects the deploy because
  the owning service is ambiguous. Put it in the service's own `vercel.json` (as `fastapi_backend/vercel.json` does).
- A script outside a service's Root Directory needs **Include source files outside of the Root Directory in the Build
  Step** turned on in the project settings.

Dry-run test of the script (exit codes, hostile commit messages, both `vercel.json` files parse):

```bash
bash scripts/vercel-ignore-build.test.sh
```

## Production checklist

1. Production branch `main`; Git fork protection on.
2. Production environment variables for both services (names in the two `.env.example` files); the service binding
   provides `BACKEND_API_URL`.
3. Backend deployments automatically check and apply pending migrations via `uv run python -m commands.deploy_migrate`
   (`alembic upgrade head` using `DATABASE_URL_DIRECT`, serialized with a PostgreSQL advisory lock; see
   [platform-models.md](platform-models.md)). `GET /health/ready` answers 503 if the database is ever behind
   `PLATFORM_HEAD`.
4. `.github/workflows/post-deploy-smoke.yml` curls `/api/health` after each production deployment.
