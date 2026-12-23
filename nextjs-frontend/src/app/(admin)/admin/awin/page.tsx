import Link from 'next/link';
import {
  AWIN_ADMIN_PATH,
  AWIN_PAGE_SIZE,
  AWIN_SOURCES,
  AWIN_SOURCE_LABELS,
  awinQueueAge,
  awinRunHref,
  awinStatusLabel,
  awinTime,
} from '@/lib/admin-catalogue/awin-runs';
import { MAX_OFFSET } from '@/lib/admin-catalogue/paging';
import { fetchAdminAwinRuns } from '@/lib/api/admin-awin';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { adminErrorMessage } from '@/lib/api/admin-errors';
import { InlineError } from '../_components/inline-error';
import { requireAdminPage } from '../_lib/require-admin-page';
import { QueueForm } from './queue-form';
import { RefreshAwinButton } from './refresh-button';

const MAX_PAGE = Math.floor(MAX_OFFSET / AWIN_PAGE_SIZE) + 1;

function historyHref(page: number) {
  return page > 1 ? `${AWIN_ADMIN_PATH}?page=${page}` : AWIN_ADMIN_PATH;
}

export default async function AdminAwinPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  await requireAdminPage();
  const { page: rawPage } = await searchParams;
  const requested = typeof rawPage === 'string' && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const page = Math.max(1, Math.min(requested, MAX_PAGE));
  const result = await fetchAdminAwinRuns({
    limit: AWIN_PAGE_SIZE,
    offset: (page - 1) * AWIN_PAGE_SIZE,
  });
  // This server-only snapshot updates when the operator refreshes status.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  if (!result.success) {
    logCatalogueFailure('Admin Awin: run history failed', result);
  }

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header>
        <h1 className="text-3xl font-bold">Awin imports</h1>
        <p className="mt-2 text-muted-foreground">
          Queue a run for the scheduled worker. Queued runs have not started; an operator can
          dispatch the Awin workflow to process them sooner.
        </p>
        <ul className="mt-2 flex flex-wrap gap-x-4 text-sm">
          <li>
            <Link
              href="/admin/offers?review=needed"
              className="inline-flex min-h-6 items-center underline"
            >
              Review imported offers
            </Link>
          </li>
          <li>
            <Link href="/admin/products" className="inline-flex min-h-6 items-center underline">
              Review imported products
            </Link>
          </li>
        </ul>
      </header>
      <section aria-labelledby="awin-queue-heading" className="space-y-3 rounded-lg border p-4">
        <h2 id="awin-queue-heading" className="text-xl font-semibold">
          Request a run
        </h2>
        <p className="text-sm text-muted-foreground">
          Dry runs require offer editing permission. Live imports also require publishing
          permission.
        </p>
        <QueueForm />
      </section>
      {result.success ? (
        <>
          <section
            aria-labelledby="awin-last-success-heading"
            className="space-y-3 rounded-lg border p-4"
          >
            <h2 id="awin-last-success-heading" className="text-xl font-semibold">
              Last successful live run by source
            </h2>
            <dl className="grid gap-3 sm:grid-cols-2">
              {AWIN_SOURCES.map((source) => (
                <div key={source}>
                  <dt className="text-sm font-medium">{AWIN_SOURCE_LABELS[source]}</dt>
                  <dd className="text-sm text-muted-foreground">
                    {awinTime(result.data.last_successful_by_source[source]) ??
                      'No successful run recorded'}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="awin-history-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="awin-history-heading" className="text-xl font-semibold">
                Run history
              </h2>
              <RefreshAwinButton />
            </div>
            {result.data.items.length === 0 ? (
              <p className="rounded-lg border p-4 text-muted-foreground">
                {page > 1 ? 'No runs on this page.' : 'No Awin runs recorded.'}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {result.data.items.map((run) => (
                  <li
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2"
                  >
                    <div className="grid gap-1">
                      <Link
                        prefetch={false}
                        href={awinRunHref(run.id)}
                        className="inline-flex min-h-6 w-fit items-center break-all font-medium underline"
                      >
                        Run {run.id}
                      </Link>
                      <p className="text-sm text-muted-foreground">
                        {AWIN_SOURCE_LABELS[run.source]} · {run.dry_run ? 'Dry run' : 'Live import'}
                        {' · '}
                        {awinTime(run.created_at) ?? 'Creation time unavailable'}
                      </p>
                    </div>
                    <div className="text-sm">
                      <p>{awinStatusLabel(run.status)}</p>
                      {run.status === 'queued' && (
                        <p className="text-muted-foreground">
                          Queue age: {awinQueueAge(run.created_at, now) ?? 'Unavailable'}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {(page > 1 || (page < MAX_PAGE && page * AWIN_PAGE_SIZE < result.data.total)) && (
              <nav
                aria-label="Run history pages"
                className="flex flex-wrap items-center gap-4 text-sm"
              >
                {page > 1 && (
                  <Link
                    className="inline-flex min-h-6 items-center underline"
                    href={historyHref(page - 1)}
                  >
                    Previous
                  </Link>
                )}
                <span>Page {page}</span>
                {page < MAX_PAGE && page * AWIN_PAGE_SIZE < result.data.total && (
                  <Link
                    className="inline-flex min-h-6 items-center underline"
                    href={historyHref(page + 1)}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </section>
        </>
      ) : (
        <InlineError
          message={adminErrorMessage(result, 'Awin run history could not be loaded.')}
          retryHref={historyHref(page)}
        />
      )}
    </main>
  );
}
