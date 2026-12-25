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
import {
  fetchAdminRetailerCandidates,
  fetchAdminRetailerRuns,
  fetchAdminRetailers,
  type RetailerDiscoveryCandidateView,
} from '@/lib/api/admin-retailer-imports';
import { InlineError } from '../_components/inline-error';
import { requireAdminPage } from '../_lib/require-admin-page';
import { RetailerQueueForm } from './queue-form';
import { RefreshRetailerStatus } from './refresh-button';
import { RetailerSettingsForm } from './settings-form';
import { RetailerDiscoveryPanel } from './discovery-panel';

const MAX_PAGE = Math.floor(MAX_OFFSET / RETAILER_PAGE_SIZE) + 1;
const CANDIDATE_PAGE_SIZE = 50;
const MAX_CANDIDATE_PAGE = Math.floor(MAX_OFFSET / CANDIDATE_PAGE_SIZE) + 1;
const APPROVED_PAGE_SIZE = 20;
const MAX_APPROVED_PAGE = Math.floor(MAX_OFFSET / APPROVED_PAGE_SIZE) + 1;

function retailerPageHref(
  historyPage: number,
  candidatePage: number,
  approvedPage: number
) {
  const params = new URLSearchParams();
  if (historyPage > 1) params.set('page', String(historyPage));
  if (candidatePage > 1) params.set('candidate_page', String(candidatePage));
  if (approvedPage > 1) params.set('approved_page', String(approvedPage));
  const query = params.toString();
  return query ? `${RETAILER_IMPORTS_PATH}?${query}` : RETAILER_IMPORTS_PATH;
}

function historyHref(page: number, candidatePage: number, approvedPage: number) {
  return retailerPageHref(page, candidatePage, approvedPage);
}

function merchantSetupHref(candidate: RetailerDiscoveryCandidateView) {
  const params = new URLSearchParams({ name: candidate.title });
  try {
    const source = new URL(candidate.source_url);
    if (source.protocol === 'https:') params.set('website', `${source.origin}/`);
  } catch {
    // Candidate records are normally validated on ingestion; leave website blank if one is malformed.
  }
  return `/admin/merchants/new?${params.toString()}`;
}

function ApprovedCandidatesSection({
  candidates,
  total,
  page,
  previousHref,
  nextHref,
}: {
  candidates: readonly RetailerDiscoveryCandidateView[];
  total: number;
  page: number;
  previousHref?: string;
  nextHref?: string;
}) {
  return (
    <section aria-labelledby="approved-retailer-candidates" className="space-y-4 rounded-lg border p-4">
      <div className="space-y-2">
        <h2 id="approved-retailer-candidates" className="text-xl font-semibold">
          Approved candidates awaiting setup
        </h2>
        <p className="text-sm text-muted-foreground">
          Approval does not fetch the site or make imports available. Create or confirm its merchant
          record, then request a vetted source adapter before retailer imports can run. Imports must
          also have real affiliate-program setup and an active tracking link for each offer before
          publication; a retailer website is not an affiliate link.
        </p>
      </div>
      <ul className="divide-y rounded-md border">
        {candidates.map((candidate) => (
          <li key={candidate.id} className="space-y-2 p-4">
            <h3 className="font-semibold">{candidate.title}</h3>
            <p className="text-sm text-muted-foreground">
              {candidate.domain} · Approved for onboarding
            </p>
            <div className="flex flex-wrap gap-x-4 text-sm">
              <Link className="inline-flex min-h-11 items-center underline" href={merchantSetupHref(candidate)}>
                Create or confirm merchant record
              </Link>
              <Link className="inline-flex min-h-11 items-center underline" href="/admin/offers">
                Review offers and configure affiliate links
              </Link>
              <Link
                className="inline-flex min-h-11 items-center underline"
                href={`${RETAILER_IMPORTS_PATH}#retailer-sources`}
              >
                Retailer source settings
              </Link>
            </div>
          </li>
        ))}
      </ul>
      {total > APPROVED_PAGE_SIZE && (
        <nav
          aria-label="Approved retailer onboarding pages"
          className="flex items-center gap-4 text-sm"
        >
          {previousHref && (
            <Link className="inline-flex min-h-11 items-center underline" href={previousHref}>
              Previous
            </Link>
          )}
          <span>
            Page {page} of {Math.ceil(total / APPROVED_PAGE_SIZE)}
          </span>
          {nextHref && (
            <Link className="inline-flex min-h-11 items-center underline" href={nextHref}>
              Next
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}

export default async function AdminRetailerImportsPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string | string[];
    candidate_page?: string | string[];
    approved_page?: string | string[];
  }>;
}) {
  await requireAdminPage();
  const {
    page: rawPage,
    candidate_page: rawCandidatePage,
    approved_page: rawApprovedPage,
  } = await searchParams;
  const requested = typeof rawPage === 'string' && /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const page = Math.max(1, Math.min(requested, MAX_PAGE));
  const requestedCandidate =
    typeof rawCandidatePage === 'string' && /^\d+$/.test(rawCandidatePage)
      ? Number(rawCandidatePage)
      : 1;
  const candidatePage = Math.max(1, Math.min(requestedCandidate, MAX_CANDIDATE_PAGE));
  const requestedApproved =
    typeof rawApprovedPage === 'string' && /^\d+$/.test(rawApprovedPage)
      ? Number(rawApprovedPage)
      : 1;
  const approvedPage = Math.max(1, Math.min(requestedApproved, MAX_APPROVED_PAGE));
  const [sources, history, candidates, approvedCandidates] = await Promise.all([
    fetchAdminRetailers(),
    fetchAdminRetailerRuns({ limit: RETAILER_PAGE_SIZE, offset: (page - 1) * RETAILER_PAGE_SIZE }),
    fetchAdminRetailerCandidates({
      status: 'pending',
      limit: CANDIDATE_PAGE_SIZE,
      offset: (candidatePage - 1) * CANDIDATE_PAGE_SIZE,
    }),
    fetchAdminRetailerCandidates({
      status: 'approved',
      limit: APPROVED_PAGE_SIZE,
      offset: (approvedPage - 1) * APPROVED_PAGE_SIZE,
    }),
  ]);
  if (!sources.success) logCatalogueFailure('Admin retailer imports: sources failed', sources);
  if (!history.success) logCatalogueFailure('Admin retailer imports: history failed', history);
  if (!candidates.success) {
    logCatalogueFailure('Admin retailer imports: candidate queue failed', candidates);
  }
  if (!approvedCandidates.success) {
    logCatalogueFailure('Admin retailer imports: approved candidates failed', approvedCandidates);
  }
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
      <RetailerDiscoveryPanel
        candidates={candidates.success ? candidates.data.items : []}
        total={candidates.success ? candidates.data.total : 0}
        page={candidatePage}
        pageSize={CANDIDATE_PAGE_SIZE}
        previousHref={
          candidatePage > 1
            ? retailerPageHref(page, candidatePage - 1, approvedPage)
            : undefined
        }
        nextHref={
          candidates.success && candidatePage * CANDIDATE_PAGE_SIZE < candidates.data.total
            ? retailerPageHref(page, candidatePage + 1, approvedPage)
            : undefined
        }
        initialError={
          candidates.success
            ? undefined
            : 'Retailer candidate queue could not be loaded. Refresh the page and try again.'
        }
      />
      {approvedCandidates.success && approvedCandidates.data.total > 0 && (
        <ApprovedCandidatesSection
          candidates={approvedCandidates.data.items}
          total={approvedCandidates.data.total}
          page={approvedPage}
          previousHref={
            approvedPage > 1
              ? retailerPageHref(page, candidatePage, approvedPage - 1)
              : undefined
          }
          nextHref={
            approvedPage * APPROVED_PAGE_SIZE < approvedCandidates.data.total
              ? retailerPageHref(page, candidatePage, approvedPage + 1)
              : undefined
          }
        />
      )}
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
              No safe retailer source adapters are configured. Candidate approval does not enable
              fetching or catalogue imports.
            </p>
          )
        ) : (
          <InlineError
            message={adminErrorMessage(sources)}
            retryHref={historyHref(page, candidatePage, approvedPage)}
          />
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
                    href={historyHref(page - 1, candidatePage, approvedPage)}
                  >
                    Previous
                  </Link>
                )}
                <span>Page {page}</span>
                {page < MAX_PAGE && page * RETAILER_PAGE_SIZE < history.data.total && (
                  <Link
                    className="inline-flex min-h-6 items-center underline"
                    href={historyHref(page + 1, candidatePage, approvedPage)}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </>
        ) : (
          <InlineError
            message={adminErrorMessage(history)}
            retryHref={historyHref(page, candidatePage, approvedPage)}
          />
        )}
      </section>
    </main>
  );
}
