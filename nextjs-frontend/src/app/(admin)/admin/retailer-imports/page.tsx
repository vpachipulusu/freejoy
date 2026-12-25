import Link from 'next/link';
import { MAX_OFFSET } from '@/lib/admin-catalogue/paging';
import {
  RETAILER_IMPORTS_PATH,
  RETAILER_MODE_LABELS,
  RETAILER_PAGE_SIZE,
  retailerRunHref,
  retailerStatusLabel,
  retailerTime,
} from '@/lib/admin-catalogue/retailer-imports';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { adminErrorMessage } from '@/lib/api/admin-errors';
import { fetchAdminRetailerRuns, fetchAdminRetailers } from '@/lib/api/admin-retailer-imports';
import { InlineError } from '../_components/inline-error';
import { requireAdminPage } from '../_lib/require-admin-page';
import { RetailerQueueForm } from './queue-form';
import { RefreshRetailerStatus } from './refresh-button';
import { RetailerSettingsForm } from './settings-form';

const MAX_PAGE = Math.floor(MAX_OFFSET / RETAILER_PAGE_SIZE) + 1;

function historyHref(page: number) {
  return page > 1 ? `${RETAILER_IMPORTS_PATH}?page=${page}` : RETAILER_IMPORTS_PATH;
}

export default async function AdminRetailerImportsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  await requireAdminPage();
  const { page: rawPage } = await searchParams;
  const requested = typeof rawPage === 'string' && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const page = Math.max(1, Math.min(requested, MAX_PAGE));
  const [sources, history] = await Promise.all([
    fetchAdminRetailers(),
    fetchAdminRetailerRuns({ limit: RETAILER_PAGE_SIZE, offset: (page - 1) * RETAILER_PAGE_SIZE }),
  ]);
  if (!sources.success) logCatalogueFailure('Admin retailer imports: sources failed', sources);
  if (!history.success) logCatalogueFailure('Admin retailer imports: history failed', history);
  const enabled = sources.success ? sources.data.filter((retailer) => retailer.enabled) : [];

  return (
    <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">Retailer imports</h1>
        <p className="text-muted-foreground">
          Manage approved sources, request a run for the worker and review its results.
        </p>
        <ul className="flex flex-wrap gap-x-4 text-sm">
          <li>
            <Link href="/admin/offers" className="inline-flex min-h-6 items-center underline">
              Review offers
            </Link>
          </li>
          <li>
            <Link href="/admin/launches" className="inline-flex min-h-6 items-center underline">
              Review launches
            </Link>
          </li>
        </ul>
      </header>
      <section aria-labelledby="retailer-sources" className="space-y-4">
        <h2 id="retailer-sources" className="text-xl font-semibold">
          Retailer settings
        </h2>
        {sources.success ? (
          sources.data.length ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {sources.data.map((retailer) => (
                <div key={retailer.id} className="space-y-2 rounded-lg border p-4">
                  <h3 className="break-words font-semibold">{retailer.name}</h3>
                  <p className="text-sm text-muted-foreground">
                    Last successful live discovery:{' '}
                    {retailerTime(retailer.last_success) ?? 'None recorded'}
                  </p>
                  <RetailerSettingsForm retailer={retailer} />
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-lg border p-4 text-muted-foreground">
              No approved retailer sources are configured.
            </p>
          )
        ) : (
          <InlineError message={adminErrorMessage(sources)} retryHref={historyHref(page)} />
        )}
      </section>
      {sources.success && sources.data.length > 0 && (
        <section aria-labelledby="retailer-queue" className="space-y-3 rounded-lg border p-4">
          <h2 id="retailer-queue" className="text-xl font-semibold">
            Request a run
          </h2>
          {enabled.length > 0 ? (
            <>
              <p className="text-sm text-muted-foreground">
                Dry runs require offer editing permission. Live runs also require publishing
                permission.
              </p>
              <RetailerQueueForm retailers={enabled.map(({ id, name }) => ({ id, name }))} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Enable a retailer in its settings before requesting a run.
            </p>
          )}
        </section>
      )}
      <section aria-labelledby="retailer-history" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="retailer-history" className="text-xl font-semibold">
            Run history
          </h2>
          <RefreshRetailerStatus />
        </div>
        {history.success ? (
          <>
            {history.data.items.length === 0 ? (
              <p className="rounded-lg border p-4 text-muted-foreground">
                {page > 1 ? 'No runs on this page.' : 'No retailer import runs recorded.'}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {history.data.items.map((run) => (
                  <li
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2"
                  >
                    <div className="min-w-0 space-y-1">
                      <Link
                        prefetch={false}
                        href={retailerRunHref(run.id)}
                        className="inline-flex min-h-6 items-center break-all font-medium underline"
                      >
                        Run {run.id}
                      </Link>
                      <p className="text-sm text-muted-foreground">
                        {RETAILER_MODE_LABELS[run.mode]} · {run.dry_run ? 'Dry run' : 'Live run'}
                        {' · '}
                        {retailerTime(run.created_at) ?? 'Creation time unavailable'}
                      </p>
                    </div>
                    <p className="text-sm">{retailerStatusLabel(run.status)}</p>
                  </li>
                ))}
              </ul>
            )}
            {(page > 1 || (page < MAX_PAGE && page * RETAILER_PAGE_SIZE < history.data.total)) && (
              <nav aria-label="Run history pages" className="flex items-center gap-4 text-sm">
                {page > 1 && (
                  <Link
                    className="inline-flex min-h-6 items-center underline"
                    href={historyHref(page - 1)}
                  >
                    Previous
                  </Link>
                )}
                <span>Page {page}</span>
                {page < MAX_PAGE && page * RETAILER_PAGE_SIZE < history.data.total && (
                  <Link
                    className="inline-flex min-h-6 items-center underline"
                    href={historyHref(page + 1)}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </>
        ) : (
          <InlineError message={adminErrorMessage(history)} retryHref={historyHref(page)} />
        )}
      </section>
    </main>
  );
}
