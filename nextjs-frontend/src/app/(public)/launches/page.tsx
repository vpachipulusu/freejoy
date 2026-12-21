import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Rocket } from 'lucide-react';
import { LaunchCard } from '@/components/launches/launch-card';
import {
  isLaunchStage,
  LAUNCH_STAGES,
  LAUNCH_STAGE_LABELS,
} from '@/lib/admin-catalogue/launch-schema';
import { fetchLaunches, LAUNCH_PAGE_SIZE } from '@/lib/api/launches';
import { getCategories, settle } from '@/lib/catalogue';
import { CATALOGUE_UNAVAILABLE_MESSAGE, CatalogueUnavailableError } from '@/lib/catalogue/errors';
import { openGraphFor, twitterFor } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

const TITLE = 'Product Launches';
const DESCRIPTION =
  'Discover new UK product launches from partner merchants, with key features, specifications, guide prices, and launch availability.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/launches' },
  openGraph: openGraphFor({ title: TITLE, description: DESCRIPTION, path: '/launches' }),
  twitter: twitterFor({ title: TITLE, description: DESCRIPTION }),
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function firstParam(raw: string | string[] | undefined): string | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function pageNumber(raw: string | string[] | undefined): number {
  const parsed = Number.parseInt(firstParam(raw) ?? '1', 10);
  const maxPage = Math.floor(10_000 / LAUNCH_PAGE_SIZE) + 1;
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), maxPage) : 1;
}

function buildLaunchesHref(params: {
  q?: string;
  merchant?: string;
  category?: string;
  stage?: string;
  page?: number;
}): string {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.merchant) qs.set('merchant', params.merchant);
  if (params.category) qs.set('category', params.category);
  if (params.stage) qs.set('stage', params.stage);
  if (params.page && params.page > 1) qs.set('page', String(params.page));
  const encoded = qs.toString();
  return encoded ? `/launches?${encoded}` : '/launches';
}

export default async function LaunchesPage({ searchParams }: { searchParams: SearchParams }) {
  const raw = await searchParams;
  const q = firstParam(raw.q);
  const merchant = firstParam(raw.merchant);
  const category = firstParam(raw.category);
  const rawStage = firstParam(raw.stage);
  const stage = isLaunchStage(rawStage) ? rawStage : undefined;
  const page = pageNumber(raw.page);

  const categoriesLoaded = await settle(getCategories());
  const categories = categoriesLoaded.ok ? categoriesLoaded.data : [];

  let launches;
  try {
    launches = await fetchLaunches({
      q,
      merchant,
      category,
      stage,
      limit: LAUNCH_PAGE_SIZE,
      offset: (page - 1) * LAUNCH_PAGE_SIZE,
    });
  } catch (error) {
    if (!(error instanceof CatalogueUnavailableError)) throw error;
    return (
      <section className="mx-auto max-w-content px-4 py-8 sm:px-6">
        <div className="rounded-editorial border border-border bg-card p-6 shadow-card sm:p-8">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-foreground">
            Product Launches
          </h1>
          <p
            role="alert"
            className="mt-4 rounded-card border border-border bg-secondary/70 p-4 text-sm text-foreground"
          >
            {CATALOGUE_UNAVAILABLE_MESSAGE}
          </p>
          <Link
            className="mt-5 inline-flex min-h-11 items-center rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
            href="/launches"
          >
            Try again
          </Link>
        </div>
      </section>
    );
  }

  const hasFilters = Boolean(q || merchant || category || stage);
  const hasPrevious = page > 1;
  const maxPage = Math.floor(10_000 / LAUNCH_PAGE_SIZE) + 1;
  const hasNext = page < maxPage && page * LAUNCH_PAGE_SIZE < launches.total_count;

  return (
    <section className="mx-auto max-w-content px-4 py-8 sm:px-6">
      <header className="editorial-hero-surface mb-8 rounded-editorial border border-border/70 px-6 py-8 shadow-editorial sm:px-10 sm:py-10">
        <p className="inline-flex items-center gap-2 rounded-pill border border-border/60 bg-card/90 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-accent-ink shadow-sm">
          <Rocket className="h-3.5 w-3.5 text-cta" aria-hidden="true" />
          Merchant product launches
        </p>
        <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
          New Product Launches
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          Explore new products unveiled by partner merchants — complete with standout features,
          specifications, and launch availability.
        </p>
      </header>

      <form
        method="GET"
        action="/launches"
        aria-label="Filter product launches"
        className="mb-8 grid gap-3 rounded-card border border-border bg-card p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]"
      >
        <div>
          <label
            htmlFor="launches-filter-q"
            className="mb-1 block text-xs font-semibold text-muted-foreground"
          >
            Search
          </label>
          <input
            id="launches-filter-q"
            name="q"
            type="search"
            defaultValue={q ?? ''}
            placeholder="Product name or tagline…"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          />
        </div>

        <div>
          <label
            htmlFor="launches-filter-merchant"
            className="mb-1 block text-xs font-semibold text-muted-foreground"
          >
            Merchant
          </label>
          <select
            id="launches-filter-merchant"
            name="merchant"
            defaultValue={merchant ?? ''}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All merchants</option>
            {launches.merchants.map((m) => (
              <option key={m.slug} value={m.slug}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="launches-filter-category"
            className="mb-1 block text-xs font-semibold text-muted-foreground"
          >
            Category
          </label>
          <select
            id="launches-filter-category"
            name="category"
            defaultValue={category ?? ''}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="launches-filter-stage"
            className="mb-1 block text-xs font-semibold text-muted-foreground"
          >
            Stage
          </label>
          <select
            id="launches-filter-stage"
            name="stage"
            defaultValue={stage ?? ''}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="">All stages</option>
            {LAUNCH_STAGES.map((s) => (
              <option key={s} value={s}>
                {LAUNCH_STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-end gap-2">
          <button
            type="submit"
            className="inline-flex h-10 min-w-20 items-center justify-center rounded-pill bg-cta px-4 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
          >
            Apply
          </button>
          {hasFilters ? (
            <Link
              href="/launches"
              className="inline-flex h-10 items-center justify-center rounded-pill border border-border px-3 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Reset
            </Link>
          ) : null}
        </div>
      </form>

      {launches.launches.length === 0 ? (
        <div className="rounded-editorial border border-border bg-card p-8 text-center shadow-card">
          <p className="font-display text-lg font-bold text-foreground">
            {hasFilters
              ? 'No product launches match those filters.'
              : 'No product launches are live yet.'}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {hasFilters
              ? 'Try clearing a filter to see all published launches.'
              : 'Check back soon for new releases from our partner merchants.'}
          </p>
          <Link
            href={hasFilters ? '/launches' : '/freebies'}
            className="mt-4 inline-flex min-h-11 items-center rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
          >
            {hasFilters ? 'Clear filters' : 'Browse freebies instead'}
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-5 flex items-center justify-between gap-4">
            <p className="inline-flex items-center rounded-pill border border-border bg-card px-3.5 py-1.5 text-xs font-bold text-muted-foreground shadow-sm">
              {launches.total_count} {launches.total_count === 1 ? 'launch' : 'launches'}
            </p>
          </div>

          <ul className="grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
            {launches.launches.map((item) => (
              <li key={item.id}>
                <LaunchCard launch={item} />
              </li>
            ))}
          </ul>

          {(hasPrevious || hasNext) && (
            <nav
              aria-label="Product launch pages"
              className="mt-10 flex items-center justify-between gap-4 border-t border-border pt-6"
            >
              {hasPrevious ? (
                <Link
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-pill border border-border bg-card px-5 text-sm font-bold text-foreground shadow-sm transition-colors hover:bg-muted"
                  href={buildLaunchesHref({ q, merchant, category, stage, page: page - 1 })}
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Previous
                </Link>
              ) : (
                <span />
              )}
              <span className="inline-flex min-h-11 items-center rounded-pill bg-muted px-4 text-sm font-bold text-foreground">
                Page {page}
              </span>
              {hasNext ? (
                <Link
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-pill border border-border bg-card px-5 text-sm font-bold text-foreground shadow-sm transition-colors hover:bg-muted"
                  href={buildLaunchesHref({ q, merchant, category, stage, page: page + 1 })}
                >
                  Next
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
