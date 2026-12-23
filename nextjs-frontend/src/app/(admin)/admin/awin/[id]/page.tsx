import Link from 'next/link';
import {
  AWIN_ADMIN_PATH,
  AWIN_COUNT_LABELS,
  AWIN_SOURCES,
  AWIN_SOURCE_LABELS,
  awinQueueAge,
  awinReasonMessage,
  awinRunHref,
  awinStatusLabel,
  awinTime,
} from '@/lib/admin-catalogue/awin-runs';
import { fetchAdminAwinRun } from '@/lib/api/admin-awin';
import { resourceIdSchema } from '@/lib/api/admin-catalogue-action';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { adminErrorMessage } from '@/lib/api/admin-errors';
import { InlineError } from '../../_components/inline-error';
import { requireAdminPage } from '../../_lib/require-admin-page';
import { RefreshAwinButton } from '../refresh-button';

const REVIEW_LINKS = {
  offers: { href: '/admin/offers?review=needed', label: 'Review imported offers' },
  products: { href: '/admin/products', label: 'Review imported products' },
};

export default async function AdminAwinRunPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const parsed = resourceIdSchema.safeParse((await params).id);
  const result = parsed.success ? await fetchAdminAwinRun(parsed.data) : null;
  if (result && !result.success) logCatalogueFailure('Admin Awin: run detail failed', result);
  const run = result?.success ? result.data : null;
  // This server-only snapshot updates when the operator refreshes status.
  // eslint-disable-next-line react-hooks/purity
  const queueAge = run?.status === 'queued' ? awinQueueAge(run.created_at, Date.now()) : null;

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="space-y-2">
        <Link href={AWIN_ADMIN_PATH} className="inline-flex min-h-6 items-center text-sm underline">
          Back to Awin imports
        </Link>
        <h1 className="text-3xl font-bold">Awin run details</h1>
      </header>
      {run ? (
        <>
          <section
            aria-labelledby="awin-status-heading"
            className="space-y-4 rounded-lg border p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="awin-status-heading" className="text-xl font-semibold">
                Run status
              </h2>
              <RefreshAwinButton />
            </div>
            <p className="font-medium">{awinStatusLabel(run.status)}</p>
            {run.status === 'queued' && (
              <p className="text-sm text-muted-foreground">
                Waiting for the scheduled worker. Queue age: {queueAge ?? 'Unavailable'}.
              </p>
            )}
            {run.status === 'running' && (
              <p className="text-sm text-muted-foreground">The worker has started this run.</p>
            )}
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['Run ID', run.id],
                ['Source', AWIN_SOURCE_LABELS[run.source]],
                ['Mode', run.dry_run ? 'Dry run' : 'Live import'],
                ['Created', awinTime(run.created_at) ?? 'Unavailable'],
                ['Started', awinTime(run.started_at) ?? 'Not started'],
                ['Finished', awinTime(run.finished_at) ?? 'Not finished'],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="font-medium">{label}</dt>
                  <dd className="break-all text-muted-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="awin-results-heading" className="space-y-4">
            <h2 id="awin-results-heading" className="text-xl font-semibold">
              Source results
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {AWIN_SOURCES.filter((source) => run.source === 'all' || run.source === source).map(
                (source) => {
                  const summary = run.results?.[source];
                  const review = REVIEW_LINKS[source];
                  const counts = Object.entries(AWIN_COUNT_LABELS).flatMap(([key, label]) => {
                    const count = summary?.counts?.[key];
                    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
                      ? [[label, count] as const]
                      : [];
                  });
                  return (
                    <div key={source} className="space-y-2 rounded-lg border p-4">
                      <h3 className="font-semibold">{AWIN_SOURCE_LABELS[source]}</h3>
                      <p className="text-sm">
                        {summary ? awinStatusLabel(summary.status) : 'No result recorded'}
                      </p>
                      {summary?.reason && (
                        <p className="text-sm text-muted-foreground">
                          {awinReasonMessage(summary.reason)}
                        </p>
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
                      <Link
                        href={review.href}
                        className="inline-flex min-h-6 items-center text-sm underline"
                      >
                        {review.label}
                      </Link>
                    </div>
                  );
                }
              )}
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
          retryHref={parsed.success ? awinRunHref(parsed.data) : AWIN_ADMIN_PATH}
        />
      )}
    </main>
  );
}
