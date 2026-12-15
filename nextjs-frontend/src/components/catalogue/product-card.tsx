import Image from 'next/image';
import Link from 'next/link';
import type { ApiProduct } from '@/lib/api/products';

const PRODUCT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function formatPrice(product: ApiProduct): string | null {
  if (product.price_minor === null || product.currency === null) return null;
  if (!/^[A-Z]{3}$/.test(product.currency)) return null;

  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: product.currency,
    }).format(product.price_minor / 100);
  } catch {
    return null;
  }
}

function availabilityLabel(availability: string | null): string | null {
  switch (availability) {
    case 'IN_STOCK':
      return 'In stock';
    case 'OUT_OF_STOCK':
      return 'Out of stock';
    case 'PREORDER':
      return 'Pre-order';
    case 'BACKORDER':
      return 'Back order';
    default:
      return null;
  }
}

export function ProductCard({ product }: { product: ApiProduct }) {
  const href = PRODUCT_ID_PATTERN.test(product.id) ? `/go/products/${product.id}` : null;
  const price = formatPrice(product);
  const availability = availabilityLabel(product.availability);

  return (
    <article className="focus-proxy flex h-full flex-col overflow-hidden rounded-card border bg-card">
      {product.image_url ? (
        <div className="relative aspect-[4/3] bg-secondary">
          <Image
            src={product.image_url}
            alt=""
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
            className="object-contain p-3"
            referrerPolicy="no-referrer"
            unoptimized
          />
        </div>
      ) : null}
      <div className="flex flex-1 flex-col gap-2 p-4">
        {product.brand ? <p className="text-sm text-muted-foreground">{product.brand}</p> : null}
        <h2 className="text-lg font-semibold leading-snug">{product.title}</h2>
        {product.description ? (
          <p className="line-clamp-3 text-sm text-muted-foreground">{product.description}</p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-3">
          {price ? <p className="font-semibold">{price}</p> : <span />}
          {availability ? <p className="text-sm text-muted-foreground">{availability}</p> : null}
        </div>
        <p className="text-xs font-medium text-muted-foreground">Ad</p>
        {href ? (
          <Link
            href={href}
            prefetch={false}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 py-2 text-center font-medium text-primary-foreground underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            Shop at {product.brand || 'retailer'}
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">This product link is unavailable.</p>
        )}
        <p className="text-xs text-muted-foreground">
          We may earn a commission if you buy through this link.
        </p>
      </div>
    </article>
  );
}
