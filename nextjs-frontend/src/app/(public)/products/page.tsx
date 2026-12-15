import type { Metadata } from 'next';
import Link from 'next/link';
import { ProductCard } from '@/components/catalogue/product-card';
import {
  CatalogueUnavailableError,
  CATALOGUE_UNAVAILABLE_MESSAGE,
} from '@/lib/catalogue/errors';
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
      <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <h1 className="text-3xl font-bold">Products</h1>
        <p role="alert" className="mt-4 rounded-md border p-4">
          {CATALOGUE_UNAVAILABLE_MESSAGE}
        </p>
        <Link className="mt-4 inline-flex min-h-11 items-center underline" href="/products">
          Try again
        </Link>
      </section>
    );
  }

  const hasPrevious = page > 1;
  const maxPage = Math.floor(10_000 / PRODUCT_PAGE_SIZE) + 1;
  const hasNext = page < maxPage && page * PRODUCT_PAGE_SIZE < products.total;

  return (
    <section className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <header className="mb-8 max-w-2xl">
        <h1 className="text-3xl font-bold">Products</h1>
        <p className="mt-2 text-muted-foreground">
          Products from participating retailers. We may earn a commission when you shop through
          these links.
        </p>
      </header>
      {products.items.length === 0 ? (
        <p className="rounded-md border p-6 text-muted-foreground">
          No products are available yet.
        </p>
      ) : (
        <>
          <p className="mb-4 text-sm text-muted-foreground">
            {products.total} {products.total === 1 ? 'product' : 'products'}
          </p>
          <ul className="grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {products.items.map((product) => (
              <li key={product.id}>
                <ProductCard product={product} />
              </li>
            ))}
          </ul>
          {(hasPrevious || hasNext) && (
            <nav aria-label="Product pages" className="mt-8 flex items-center justify-between">
              {hasPrevious ? (
                <Link
                  className="inline-flex min-h-11 items-center rounded-md border px-4"
                  href={page === 2 ? '/products' : `/products?page=${page - 1}`}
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
                  href={`/products?page=${page + 1}`}
                >
                  Next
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
