import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ShoppingBag } from 'lucide-react';
import { ProductCard } from '@/components/catalogue/product-card';
import { CatalogueUnavailableError, CATALOGUE_UNAVAILABLE_MESSAGE } from '@/lib/catalogue/errors';
import { fetchProducts, PRODUCT_PAGE_SIZE } from '@/lib/api/products';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Products',
  description: 'Browse products from participating retailers.',
  alternates: { canonical: '/products' },
  robots: { index: false, follow: true },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function pageNumber(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = Number.parseInt(value ?? '1', 10);
  const maxPage = Math.floor(10_000 / PRODUCT_PAGE_SIZE) + 1;
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), maxPage) : 1;
}

export default async function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  const page = pageNumber((await searchParams).page);
  let products;
  try {
    products = await fetchProducts({
      limit: PRODUCT_PAGE_SIZE,
      offset: (page - 1) * PRODUCT_PAGE_SIZE,
    });
  } catch (error) {
    if (!(error instanceof CatalogueUnavailableError)) throw error;
    return (
      <section className="mx-auto max-w-content px-4 py-8 sm:px-6">
        <div className="rounded-editorial border border-border bg-card p-6 shadow-card sm:p-8">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-foreground">
            Products
          </h1>
          <p
            role="alert"
            className="mt-4 rounded-card border border-border bg-secondary/70 p-4 text-sm text-foreground"
          >
            {CATALOGUE_UNAVAILABLE_MESSAGE}
          </p>
          <Link
            className="mt-5 inline-flex min-h-11 items-center rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
            href="/products"
          >
            Try again
          </Link>
        </div>
      </section>
    );
  }

  const hasPrevious = page > 1;
  const maxPage = Math.floor(10_000 / PRODUCT_PAGE_SIZE) + 1;
  const hasNext = page < maxPage && page * PRODUCT_PAGE_SIZE < products.total;

  return (
    <section className="mx-auto max-w-content px-4 py-8 sm:px-6">
      <header className="editorial-hero-surface mb-8 rounded-editorial border border-border/70 px-6 py-8 shadow-editorial sm:px-10 sm:py-10">
        <p className="inline-flex items-center gap-2 rounded-pill border border-border/60 bg-card/90 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-accent-ink shadow-sm">
          <ShoppingBag className="h-3.5 w-3.5 text-cta" aria-hidden="true" />
          Partner products
        </p>
        <h1 className="mt-4 font-display text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
          Products
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          Products from participating retailers. We may earn a commission when you shop through
          these links.
        </p>
      </header>
      {products.items.length === 0 ? (
        <div className="rounded-editorial border border-border bg-card p-8 text-center shadow-card">
          <p className="font-display text-lg font-bold text-foreground">
            No products are available yet.
          </p>
          <Link
            href="/freebies"
            className="mt-4 inline-flex min-h-11 items-center rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
          >
            Browse freebies instead
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-5 flex items-center justify-between gap-4">
            <p className="inline-flex items-center rounded-pill border border-border bg-card px-3.5 py-1.5 text-xs font-bold text-muted-foreground shadow-sm">
              {products.total} {products.total === 1 ? 'product' : 'products'}
            </p>
          </div>
          <ul className="grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
            {products.items.map((product) => (
              <li key={product.id}>
                <ProductCard product={product} />
              </li>
            ))}
          </ul>
          {(hasPrevious || hasNext) && (
            <nav
              aria-label="Product pages"
              className="mt-10 flex items-center justify-between gap-4 border-t border-border pt-6"
            >
              {hasPrevious ? (
                <Link
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-pill border border-border bg-card px-5 text-sm font-bold text-foreground shadow-sm transition-colors hover:bg-muted"
                  href={page === 2 ? '/products' : `/products?page=${page - 1}`}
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
                  href={`/products?page=${page + 1}`}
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
