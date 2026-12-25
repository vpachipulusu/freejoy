import Link from 'next/link';
import {
  RETAILER_IMPORTS_PATH,
  RETAILER_MODE_LABELS,
  retailerRunHref,
  retailerStatusLabel,
  retailerTime,
} from '@/lib/admin-catalogue/retailer-imports';
import { resourceIdSchema } from '@/lib/api/admin-catalogue-action';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { adminErrorMessage } from '@/lib/api/admin-errors';
import { fetchAdminRetailerRun, fetchAdminRetailers } from '@/lib/api/admin-retailer-imports';
import { InlineError } from '../../_components/inline-error';
import { requireAdminPage } from '../../_lib/require-admin-page';
import { RefreshRetailerStatus } from '../refresh-button';

const COUNT_LABELS = {
  created: 'Drafts created',
  matched: 'Matches found',
  ambiguous: 'Ambiguous matches',
  active: 'Confirmed active',
  changed: 'Source changed',
  inconclusive: 'Inconclusive',
  not_checked: 'Not checked',
  flagged: 'Flagged for review',
  expired: 'Expired',
  skipped: 'Skipped',
  stale: 'Changed since the check began',
  pages_source_not_approved: 'Pages no longer approved',
  pages_isolation_unavailable: 'Pages with no isolated worker access',
  pages_timeout: 'Pages that timed out',
  pages_invalid_observation: 'Pages with invalid observations',
  pages_parser_output_limit: 'Pages over the evidence limit',
};

const REASONS: Record<string, string> = {
  authorization_revoked: 'The operator no longer has permission to start this run.',
  interrupted: 'The worker was interrupted. Check the worker logs before retrying.',
  run_deadline: 'The run reached its time limit before the worker could finish.',
  no_enabled_retailers: 'No enabled retailer sources were available for this run.',
  retailer_paused_or_unapproved: 'This retailer was disabled or is no longer approved.',
  retailer_setting_changed: 'The retailer settings changed after this run started.',
  source_not_approved: 'The worker could not use a page that is no longer approved.',
  isolation_unavailable: 'The worker could not collect evidence using isolated access.',
  timeout: 'The worker timed out while collecting evidence.',
  invalid_observation: 'The worker could not verify the collected evidence.',
  parser_output_limit: 'The collected evidence exceeded the processing limit.',
  collection_failed: 'The worker could not collect evidence from the selected pages.',
};

function reasonMessage(reason: string) {
  return Object.hasOwn(REASONS, reason)
    ? REASONS[reason]
    : 'No recognised reason was reported. Check the worker logs.';
}

export default async function AdminRetailerRunPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const parsed = resourceIdSchema.safeParse((await params).id);
  const [result, sources] = parsed.success
    ? await Promise.all([fetchAdminRetailerRun(parsed.data), fetchAdminRetailers()])
    : [null, null];
  if (result && !result.success) {
    logCatalogueFailure('Admin retailer imports: run detail failed', result);
  }
  const run = result?.success ? result.data : null;
  const names = new Map(sources?.success ? sources.data.map(({ id, name }) => [id, name]) : []);
  const retailerIds = run
    ? new Set([...run.retailer_ids, ...Object.keys(run.results)])
    : new Set<string>();

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="space-y-2">
        <Link
          href={RETAILER_IMPORTS_PATH}
          className="inline-flex min-h-6 items-center text-sm underline"
        >
          Back to retailer imports
        </Link>
        <h1 className="text-3xl font-bold">Retailer import run details</h1>
      </header>
      {run ? (
        <>
          <section aria-labelledby="retailer-status" className="space-y-4 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="retailer-status" className="text-xl font-semibold">
                Run status
              </h2>
              <RefreshRetailerStatus />
            </div>
            <p className="font-medium">{retailerStatusLabel(run.status)}</p>
            {run.reason && (
              <p className="text-sm text-muted-foreground">{reasonMessage(run.reason)}</p>
            )}
            {run.status === 'queued' && (
              <p className="text-sm text-muted-foreground">Waiting for the worker to start.</p>
            )}
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['Run ID', run.id],
                ['Mode', RETAILER_MODE_LABELS[run.mode]],
                ['Writes', run.dry_run ? 'Dry run' : 'Live run'],
                ['Created', retailerTime(run.created_at) ?? 'Unavailable'],
                ['Started', retailerTime(run.started_at) ?? 'Not started'],
                ['Finished', retailerTime(run.finished_at) ?? 'Not finished'],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="break-words text-muted-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="retailer-results" className="space-y-4">
            <h2 id="retailer-results" className="text-xl font-semibold">
              Results by retailer
            </h2>
            {run.dry_run && (
              <p className="text-sm text-muted-foreground">
                Dry-run counts are estimates. No catalogue changes were applied.
              </p>
            )}
            {retailerIds.size === 0 && (
              <p className="text-muted-foreground">No retailer results recorded.</p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {[...retailerIds].map((id) => {
                const summary = Object.hasOwn(run.results, id) ? run.results[id] : undefined;
                const reason = summary?.reason;
                const counts = Object.entries(COUNT_LABELS).flatMap(([key, label]) => {
                  const count = summary?.counts?.[key];
                  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
                    ? [[label, count] as const]
                    : [];
                });
                return (
                  <div key={id} className="space-y-2 rounded-lg border p-4">
                    <h3 className="break-words font-semibold">{names.get(id) ?? id}</h3>
                    <p className="text-sm">
                      {summary ? retailerStatusLabel(summary.status) : 'No result recorded'}
                    </p>
                    {reason && (
                      <p className="text-sm text-muted-foreground">{reasonMessage(reason)}</p>
                    )}
                    {counts.length > 0 && (
                      <dl className="text-sm">
                        {counts.map(([label, count]) => (
                          <div key={label} className="flex justify-between gap-4">
                            <dt>{label}</dt>
                            <dd>{count}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </>
      ) : (
        <InlineError
          message={
            result && !result.success
              ? adminErrorMessage(result, 'This run was not found.')
              : 'This run was not found.'
          }
          retryHref={parsed.success ? retailerRunHref(parsed.data) : RETAILER_IMPORTS_PATH}
        />
      )}
    </main>
  );
}
