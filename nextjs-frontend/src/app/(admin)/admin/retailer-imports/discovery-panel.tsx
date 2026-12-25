'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useRef, useState, useTransition } from 'react';
import {
  reviewRetailerCandidateAction,
  searchRetailerCandidatesAction,
} from '@/app/actions/admin/retailer-imports-actions';
import { Button } from '@/components/ui/button';
import type { RetailerDiscoveryCandidateView } from '@/lib/api/admin-retailer-imports';
import { settleAction } from '@/lib/admin-catalogue/settle-action';
import { RETAILER_IMPORTS_PATH } from '@/lib/admin-catalogue/retailer-imports';

type SearchResult = Awaited<ReturnType<typeof searchRetailerCandidatesAction>>;
type ReviewResult = Awaited<ReturnType<typeof reviewRetailerCandidateAction>>;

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

export function RetailerDiscoveryPanel({
  candidates,
  total = candidates.length,
  page = 1,
  pageSize = Math.max(candidates.length, 1),
  previousHref,
  nextHref,
  initialError,
  approvedCandidates = [],
  approvedTotal = approvedCandidates.length,
  approvedPage = 1,
  approvedPageSize = 20,
  approvedPreviousHref,
  approvedNextHref,
  approvedError,
}: {
  candidates: readonly RetailerDiscoveryCandidateView[];
  total?: number;
  page?: number;
  pageSize?: number;
  previousHref?: string;
  nextHref?: string;
  initialError?: string;
  approvedCandidates?: readonly RetailerDiscoveryCandidateView[];
  approvedTotal?: number;
  approvedPage?: number;
  approvedPageSize?: number;
  approvedPreviousHref?: string;
  approvedNextHref?: string;
  approvedError?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'approved' | 'skipped' | null>(null);
  const [busyCandidate, setBusyCandidate] = useState<string | null>(null);
  const inFlight = useRef(false);

  const reviewedCandidateId = reviewResult?.success ? reviewResult.data.id : null;
  const visiblePendingCandidates = candidates.filter(
    (candidate) => candidate.id !== reviewedCandidateId
  );
  const visiblePendingTotal = Math.max(
    0,
    total - (reviewedCandidateId && candidates.some(({ id }) => id === reviewedCandidateId) ? 1 : 0)
  );
  const approvedByCurrentAction =
    reviewResult?.success && reviewDecision === 'approved' ? reviewResult.data : undefined;
  const visibleApprovedCandidates =
    approvedByCurrentAction &&
    !approvedCandidates.some(({ id }) => id === approvedByCurrentAction.id)
      ? [approvedByCurrentAction, ...approvedCandidates].slice(0, approvedPageSize)
      : approvedCandidates;
  const visibleApprovedTotal = Math.max(approvedTotal, visibleApprovedCandidates.length);

  function search() {
    if (inFlight.current) return;
    inFlight.current = true;
    setSearchResult(null);
    setReviewResult(null);
    setReviewDecision(null);
    startTransition(async () => {
      const result = await settleAction(searchRetailerCandidatesAction);
      inFlight.current = false;
      setSearchResult(result);
      if (result.success) router.refresh();
    });
  }

  function review(candidateId: string, decision: 'approved' | 'skipped') {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusyCandidate(candidateId);
    setSearchResult(null);
    setReviewResult(null);
    setReviewDecision(decision);
    startTransition(async () => {
      const result = await settleAction(() => reviewRetailerCandidateAction(candidateId, decision));
      inFlight.current = false;
      setBusyCandidate(null);
      setReviewResult(result);
      if (result.success) {
        const remainingTotal = Math.max(0, total - 1);
        const lastPage = Math.max(1, Math.ceil(remainingTotal / pageSize));
        if (page > lastPage && previousHref) router.replace(previousHref);
        else router.refresh();
      }
    });
  }

  return (
    <section aria-labelledby="retailer-discovery" className="space-y-4 rounded-lg border p-4">
      <div className="space-y-2">
        <h2 id="retailer-discovery" className="text-xl font-semibold">
          Search and review retailer candidates
        </h2>
        <p className="text-sm text-muted-foreground">
          Search results and snippets are unverified. Approving a candidate records it for
          onboarding only; it does not fetch the retailer site or create catalogue drafts. A vetted
          isolated adapter and approved merchant/category mapping are still required.
        </p>
      </div>
      {initialError && (
        <p role="alert" className="text-sm text-destructive">
          {initialError}
        </p>
      )}
      <Button type="button" disabled={pending} onClick={search}>
        {pending && !busyCandidate ? 'Searching…' : 'Search for UK retailers'}
      </Button>
      <p role="status" className="text-sm">
        {pending && !busyCandidate
          ? 'Searching the web for UK retailer candidates.'
          : searchResult?.success
            ? `Search checked ${searchResult.data.results_seen} results and found ${searchResult.data.unique_candidates} unique retailer candidates (${searchResult.data.new_candidates} new).`
            : reviewResult?.success
              ? reviewDecision === 'approved'
                ? `Approved ${reviewResult.data.title} for onboarding. It appears in Approved retailers; the site has not been fetched.`
                : 'Candidate skipped. It has been removed from the onboarding review queue.'
              : null}
      </p>
      {searchResult?.success === false && (
        <p role="alert" className="text-sm text-destructive">
          {searchResult.error}
        </p>
      )}
      {reviewResult?.success === false && (
        <p role="alert" className="text-sm text-destructive">
          {reviewResult.error}
        </p>
      )}
      <section
        id="approved-retailer-candidates"
        aria-labelledby="approved-retailer-heading"
        className="space-y-4 rounded-lg border p-4"
      >
        <div className="space-y-2">
          <h3 id="approved-retailer-heading" className="text-lg font-semibold">
            Approved retailers awaiting setup
          </h3>
          <p className="text-sm text-muted-foreground">
            Approval does not fetch the site or make imports available. Create or confirm its
            merchant record, then request a vetted source adapter before retailer imports can run.
            Every offer also needs a real affiliate tracking link before publication.
          </p>
        </div>
        {approvedError && (
          <p role="alert" className="text-sm text-destructive">
            {approvedError}
          </p>
        )}
        {visibleApprovedCandidates.length > 0 ? (
          <ul className="divide-y rounded-md border">
            {visibleApprovedCandidates.map((candidate) => (
              <li key={candidate.id} className="space-y-2 p-4">
                <h4 className="font-semibold">{candidate.title}</h4>
                <p className="text-sm text-muted-foreground">
                  {candidate.domain} · Approved for onboarding
                </p>
                <div className="flex flex-wrap gap-x-4 text-sm">
                  <Link
                    className="inline-flex min-h-11 items-center underline"
                    href={merchantSetupHref(candidate)}
                  >
                    Create or confirm merchant record
                  </Link>
                  <Link
                    className="inline-flex min-h-11 items-center underline"
                    href="/admin/offers"
                  >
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
        ) : approvedError ? (
          <p className="text-sm text-muted-foreground">
            Approved retailer records are temporarily unavailable.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">No retailers approved for onboarding yet.</p>
        )}
        {visibleApprovedTotal > approvedPageSize && (
          <nav
            aria-label="Approved retailer onboarding pages"
            className="flex items-center gap-4 text-sm"
          >
            {approvedPreviousHref && (
              <Link
                className="inline-flex min-h-11 items-center underline"
                href={approvedPreviousHref}
              >
                Previous
              </Link>
            )}
            <span>
              Page {approvedPage} of {Math.ceil(visibleApprovedTotal / approvedPageSize)}
            </span>
            {approvedNextHref && (
              <Link className="inline-flex min-h-11 items-center underline" href={approvedNextHref}>
                Next
              </Link>
            )}
          </nav>
        )}
      </section>
      {visiblePendingCandidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">No retailer candidates are awaiting review.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {visiblePendingCandidates.map((candidate) => (
            <li key={candidate.id} className="space-y-3 p-4">
              <div className="space-y-1">
                <a
                  href={candidate.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-6 items-center break-all font-medium underline"
                >
                  {candidate.title}
                </a>
                <p className="text-sm text-muted-foreground">{candidate.domain}</p>
                {candidate.snippet && (
                  <p className="break-words text-sm text-muted-foreground">{candidate.snippet}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={pending}
                  onClick={() => review(candidate.id, 'approved')}
                >
                  {busyCandidate === candidate.id && pending ? 'Saving…' : 'Approve for onboarding'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => review(candidate.id, 'skipped')}
                >
                  Skip
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {visiblePendingTotal > pageSize && (
        <nav aria-label="Retailer candidate pages" className="flex items-center gap-4 text-sm">
          {previousHref && (
            <Link className="inline-flex min-h-6 items-center underline" href={previousHref}>
              Previous
            </Link>
          )}
          <span>
            Page {page} of {Math.ceil(visiblePendingTotal / pageSize)}
          </span>
          {nextHref && (
            <Link className="inline-flex min-h-6 items-center underline" href={nextHref}>
              Next
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
