import Link from 'next/link';
import { Check, RotateCcw } from 'lucide-react';
import type { CatalogueQuery, Category } from '@/lib/catalogue';
import { catalogueBasePath, catalogueHref } from './catalogue-links';
import {
  FavouritesOption,
  FilterHeading,
  OptionLink,
  PostageOption,
  TypeOptions,
} from './filter-options';

interface FilterSidebarProps {
  query: CatalogueQuery;
  categories: Category[];
  /** Set on a category page: the category control is replaced by a link to the full filter set. */
  scopeCategory?: string;
}

/**
 * Desktop filters (design screen 02), shown from 1024px. Every control is a link built from the
 * current query, so the URL stays the single source of truth.
 */
export function FilterSidebar({ query, categories, scopeCategory }: FilterSidebarProps) {
  const hasActiveFilters =
    (!scopeCategory && query.category !== null) ||
    query.types.length > 0 ||
    query.postage !== null ||
    query.favouritesOnly ||
    query.q !== '';

  return (
    <aside
      aria-labelledby="filter-heading"
      className="hidden rounded-card border border-border bg-card p-5 shadow-card lg:sticky lg:top-24 lg:block"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border px-2 pb-4 pt-1">
        <h2 id="filter-heading" className="font-display text-lg font-extrabold text-foreground">
          Filter freebies
        </h2>
        {hasActiveFilters && (
          <Link
            href={catalogueBasePath(scopeCategory)}
            className="inline-flex min-h-11 items-center gap-1 rounded-pill px-2.5 text-xs font-bold text-accent-ink transition-colors hover:bg-muted"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset
          </Link>
        )}
      </div>

      <section aria-labelledby="filter-categories" className="border-b border-border py-4">
        <FilterHeading>
          <span id="filter-categories">Categories</span>
        </FilterHeading>
        {scopeCategory ? (
          <p className="mt-2 px-3 text-sm text-muted-foreground">
            You are browsing one category.{' '}
            <Link
              href={`/freebies?category=${scopeCategory}#categories`}
              className="font-bold text-accent-ink underline-offset-2 hover:underline"
            >
              Switch category
            </Link>
          </p>
        ) : (
          <ul className="mt-2 space-y-0.5">
            <li>
              <OptionLink
                kind="radio"
                selected={query.category === null}
                href={catalogueHref(query, { category: null })}
              >
                All freebies
              </OptionLink>
            </li>
            {categories.map((category) => (
              <li key={category.slug}>
                <OptionLink
                  kind="radio"
                  selected={query.category === category.slug}
                  href={catalogueHref(query, { category: category.slug })}
                >
                  {category.name}
                </OptionLink>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="filter-types" className="border-b border-border py-4">
        <FilterHeading>
          <span id="filter-types">Offer type</span>
        </FilterHeading>
        <div className="mt-2">
          <TypeOptions query={query} scopeCategory={scopeCategory} />
        </div>
      </section>

      <section aria-labelledby="filter-availability" className="py-4">
        <FilterHeading>
          <span id="filter-availability">Availability</span>
        </FilterHeading>
        <div className="mt-2">
          <PostageOption query={query} scopeCategory={scopeCategory} />
        </div>
      </section>

      <section aria-labelledby="filter-favourites" className="border-t border-border py-4">
        <FilterHeading>
          <span id="filter-favourites">Favourites</span>
        </FilterHeading>
        <div className="mt-2">
          <FavouritesOption query={query} scopeCategory={scopeCategory} />
        </div>
      </section>

      <div className="flex items-start gap-3 rounded-input border border-border/50 bg-accent/85 p-3.5">
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-card text-accent-ink shadow-sm"
        >
          <Check className="h-4 w-4" strokeWidth={3} />
        </span>
        <p className="text-xs leading-snug text-muted-foreground">
          <span className="block text-sm font-bold text-accent-ink">Terms on every listing</span>
          Postage, eligibility and card needs, in plain words.
        </p>
      </div>
    </aside>
  );
}
