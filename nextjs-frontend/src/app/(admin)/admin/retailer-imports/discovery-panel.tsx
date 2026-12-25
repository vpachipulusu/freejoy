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

type SearchResult = Awaited<ReturnType<typeof searchRetailerCandidatesAction>>;
type ReviewResult = Awaited<ReturnType<typeof reviewRetailerCandidateAction>>;

export function RetailerDiscoveryPanel({
  candidates,
  total = candidates.length,
  page = 1,
  pageSize = Math.max(candidates.length, 1),
  previousHref,
  nextHref,
  initialError,
}: {
  candidates: readonly RetailerDiscoveryCandidateView[];
  total?: number;
  page?: number;
  pageSize?: number;
  previousHref?: string;
  nextHref?: string;
  initialError?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
  const [reviewResult, setReviewResult] = useState<ReviewResult | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'approved' | 'skipped' | null>(null);
  const [busyCandidate, setBusyCandidate] = useState<string | null>(null);
  const inFlight = useRef(false);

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
    setReviewResult(null);
    setReviewDecision(decision);
    startTransition(async () => {
      const result = await settleAction(() => reviewRetailerCandidateAction(candidateId, decision));
      inFlight.current = false;
      setBusyCandidate(null);
      setReviewResult(result);
      if (result.success) router.refresh();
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
                ? 'Candidate approved for onboarding. It now appears in the setup list below; the site has not been fetched.'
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
      {candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">No retailer candidates are awaiting review.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {candidates.map((candidate) => (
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
      {total > pageSize && (
        <nav aria-label="Retailer candidate pages" className="flex items-center gap-4 text-sm">
          {previousHref && (
            <Link className="inline-flex min-h-6 items-center underline" href={previousHref}>
              Previous
            </Link>
          )}
          <span>
            Page {page} of {Math.ceil(total / pageSize)}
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
