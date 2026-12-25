import Link from 'next/link';
import { fetchAdminProducts, ADMIN_PRODUCTS_PAGE_SIZE } from '@/lib/api/admin-products';
import { fetchAdminCategories } from '@/lib/api/admin-categories';
import { catalogueErrorMessage } from '@/lib/api/admin-catalogue-errors';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { requireAdminPage } from '../_lib/require-admin-page';
import { InlineError } from '../_components/inline-error';
import { ProductsReviewList } from './products-review-list';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function getQuery(value: string | string[] | undefined): string | undefined {
  const query = Array.isArray(value) ? value[0] : value;
  return query?.trim().slice(0, 100) || undefined;
}

function getPage(value: string | string[] | undefined): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const page = Number.parseInt(raw ?? '1', 10);
  const maxPage = Math.floor(1_000_000 / ADMIN_PRODUCTS_PAGE_SIZE) + 1;
  return Number.isFinite(page) ? Math.min(Math.max(page, 1), maxPage) : 1;
}

function productsHref(page: number, query?: string): string {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `/admin/products?${search}` : '/admin/products';
}

export default async function AdminProductsPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdminPage();
  const params = await searchParams;
  const query = getQuery(params.q);
  const page = getPage(params.page);
  const result = await fetchAdminProducts({
    limit: ADMIN_PRODUCTS_PAGE_SIZE,
    offset: (page - 1) * ADMIN_PRODUCTS_PAGE_SIZE,
    q: query,
  });
  const categoryResult = await fetchAdminCategories();
  const categoryOptions = categoryResult.success
    ? categoryResult.data.categories
        .filter((category) => category.enabled)
        .map(({ id, name }) => ({ id, name }))
    : [];
  if (!categoryResult.success) {
    logCatalogueFailure('Admin products page: categories failed', categoryResult);
  }

  if (!result.success) {
    logCatalogueFailure('Admin products page: list failed', result);
    return (
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <h1 className="mb-4 text-3xl font-bold">Product review</h1>
        <InlineError
          message={catalogueErrorMessage(result, 'The products could not be loaded.')}
          retryHref={productsHref(page, query)}
        />
      </main>
    );
  }

  const { items, total_count: total } = result.data;
  const hasNext = page * ADMIN_PRODUCTS_PAGE_SIZE < total;

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <header className="mb-6">
        <h1 className="text-3xl font-bold">Product review</h1>
        <p className="mt-2 text-muted-foreground">
          Review Awin feed records, make editorial changes and approve drafts that require manual
          review.
        </p>
      </header>
      <form method="get" role="search" className="mb-6 flex flex-wrap gap-2">
        <label htmlFor="product-search" className="sr-only">
          Search products
        </label>
        <input
          id="product-search"
          name="q"
          type="search"
          defaultValue={query}
          maxLength={100}
          className="min-h-11 min-w-56 flex-1 rounded-md border bg-background px-3"
        />
        <button
          type="submit"
          className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium"
        >
          Search
        </button>
      </form>
      <p className="mb-4 text-sm text-muted-foreground">
        Showing {items.length} of {total} product records
      </p>
      {!categoryResult.success ? (
        <p role="alert" className="mb-4 rounded-md border border-warn p-3 text-sm">
          Enabled categories could not be loaded. Category review and reassignment are unavailable.
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="rounded-md border p-6 text-muted-foreground">
          No products match this search.
        </p>
      ) : (
        <ProductsReviewList
          key={`${page}|${items.map((product) => product.id).join('|')}`}
          products={items}
          categoryOptions={categoryOptions}
        />
      )}
      {(page > 1 || hasNext) && (
        <nav aria-label="Product review pages" className="mt-8 flex items-center justify-between">
          {page > 1 ? (
            <Link
              className="inline-flex min-h-11 items-center rounded-md border px-4"
              href={productsHref(page - 1, query)}
            >
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-muted-foreground">Page {page}</span>
          {hasNext ? (
            <Link
              className="inline-flex min-h-11 items-center rounded-md border px-4"
              href={productsHref(page + 1, query)}
            >
              Next
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </main>
  );
}
