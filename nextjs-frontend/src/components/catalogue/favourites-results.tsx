'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { CataloguePagination } from '@/components/catalogue/catalogue-pagination';
import { OfferGrid } from '@/components/catalogue/offer-card';
import type { CatalogueQuery, Category } from '@/lib/catalogue/types';
import { filterSavedCatalogueOffers } from '@/lib/catalogue/saved-catalogue';
import { paginate } from '@/lib/catalogue/query';
import { useSavedOffers } from '@/components/saved/use-saved-offers';
import { catalogueHref } from './catalogue-links';

interface FavouritesResultsProps {
  query: CatalogueQuery;
  categories: Category[];
  scopeCategory?: string;
}

const BUTTON_CLASS =
  'inline-flex min-h-11 items-center rounded-pill border border-border bg-background px-5 text-sm font-bold text-foreground transition-colors hover:bg-muted';

function ShowMore({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return (
    <div className="mt-8 flex justify-center">
      <button
        type="button"
        aria-disabled={loading}
        onClick={loading ? undefined : onClick}
        className={BUTTON_CLASS}
      >
        {loading ? 'Loading…' : 'Show more favourites'}
      </button>
    </div>
  );
}

/** Results are drawn from this browser's saved slugs, never from the full public catalogue. */
export function FavouritesResults({ query, categories, scopeCategory }: FavouritesResultsProps) {
  const state = useSavedOffers();
  const matching = useMemo(
    () => filterSavedCatalogueOffers(state.offers, state.savedSlugs, query, categories),
    [categories, query, state.offers, state.savedSlugs]
  );
  const page = paginate(matching, query.page);
  const loadingMore = state.pendingCount > 0;
  const clearOtherFilters = catalogueHref(
    query,
    { q: '', category: null, types: [], postage: null, page: 1 },
    scopeCategory
  );

  if (state.phase === 'loading') {
    return (
      <p role="status" className="mt-6 text-sm text-muted-foreground">
        Loading your saved freebies…
      </p>
    );
  }

  if (state.phase === 'empty') {
    return (
      <section
        aria-labelledby="favourites-empty-heading"
        className="mt-6 rounded-editorial border border-border bg-card px-6 py-12 text-center shadow-card"
      >
        <h3
          id="favourites-empty-heading"
          className="font-display text-2xl font-extrabold text-foreground"
        >
          Nothing saved yet
        </h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Tap a freebie&apos;s heart to add it to your favourites on this device.
        </p>
        <Link
          href="/freebies"
          className="mt-6 inline-flex min-h-11 items-center rounded-pill bg-cta px-6 text-sm font-bold text-cta-foreground transition-colors hover:bg-cta-hover"
        >
          Browse freebies
        </Link>
      </section>
    );
  }

  return (
    <div className="mt-6">
      <p aria-live="polite" className="mb-4 text-sm font-semibold text-muted-foreground">
        {state.hasMore || state.unavailableCount > 0 || state.failed
          ? `${matching.length} matching saved ${matching.length === 1 ? 'freebie' : 'freebies'} loaded`
          : `${matching.length} saved ${matching.length === 1 ? 'freebie' : 'freebies'} match`}
      </p>

      {state.failed && (
        <div
          role="alert"
          className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-card border border-destructive/50 bg-card p-5"
        >
          <p className="text-sm text-muted-foreground">
            Some favourites could not be loaded. They are still saved on this device.
          </p>
          <button type="button" onClick={state.retry} className={BUTTON_CLASS}>
            Try again
          </button>
        </div>
      )}
      {!state.failed && state.unavailableCount > 0 && (
        <div
          role="status"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-card p-4 text-sm"
        >
          <p className="text-muted-foreground">
            {state.unavailableCount} saved{' '}
            {state.unavailableCount === 1 ? 'freebie could' : 'freebies could'} not be loaded just
            now. They are still saved.
          </p>
          <button type="button" onClick={state.retry} className={BUTTON_CLASS}>
            Try again
          </button>
        </div>
      )}

      {matching.length > 0 ? (
        <>
          <OfferGrid
            offers={page.items}
            merchants={[]}
            className="xl:grid-cols-3"
            prefetch={false}
          />
          {page.pageCount > 1 && (
            <div className="mt-10">
              <CataloguePagination page={page} query={query} scopeCategory={scopeCategory} />
            </div>
          )}
        </>
      ) : state.hasMore ? (
        <p className="rounded-card border border-border bg-card p-5 text-sm text-muted-foreground">
          No matching favourites have loaded yet. Show more to check the rest of your saved
          freebies.
        </p>
      ) : state.failed || state.unavailableCount > 0 ? (
        <p
          role="status"
          className="rounded-card border border-border bg-card p-5 text-sm text-muted-foreground"
        >
          We could not check all your saved freebies, so we cannot confirm whether any match.
        </p>
      ) : (
        <section
          aria-labelledby="favourites-no-match-heading"
          className="rounded-editorial border border-border bg-card px-6 py-12 text-center shadow-card"
        >
          <h3
            id="favourites-no-match-heading"
            className="font-display text-2xl font-extrabold text-foreground"
          >
            No saved freebies match those filters
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Try clearing some filters, or browse all freebies.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link href={clearOtherFilters} className={BUTTON_CLASS}>
              Clear other filters
            </Link>
            <Link href="/freebies" className={BUTTON_CLASS}>
              Show all freebies
            </Link>
          </div>
        </section>
      )}

      {(state.hasMore || loadingMore) && (
        <ShowMore loading={loadingMore} onClick={state.showMore} />
      )}
    </div>
  );
}
