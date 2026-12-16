import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, ShoppingBag } from 'lucide-react';
import { Spark } from '@/components/site/brand-mark';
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

function availabilityMeta(
  availability: string | null
): { label: string; badgeClass: string } | null {
  switch (availability) {
    case 'IN_STOCK':
      return { label: 'In stock', badgeClass: 'bg-good text-good-foreground' };
    case 'OUT_OF_STOCK':
      return { label: 'Out of stock', badgeClass: 'bg-muted text-muted-foreground' };
    case 'PREORDER':
      return { label: 'Pre-order', badgeClass: 'bg-warn text-warn-foreground' };
    case 'BACKORDER':
      return { label: 'Back order', badgeClass: 'bg-warn text-warn-foreground' };
    default:
      return null;
  }
}

export function ProductCard({ product }: { product: ApiProduct }) {
  const href = PRODUCT_ID_PATTERN.test(product.id) ? `/go/products/${product.id}` : null;
  const price = formatPrice(product);
  const availability = availabilityMeta(product.availability);

  return (
    <article className="focus-proxy group/product card-interactive flex h-full flex-col overflow-hidden rounded-card border border-border bg-card">
      <div className="relative aspect-[4/3] overflow-hidden border-b border-border/60 bg-secondary/75">
        {product.image_url ? (
          <Image
            src={product.image_url}
            alt=""
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 25vw"
            className="object-contain p-4 transition-transform duration-300 ease-out group-hover/product:scale-[1.03]"
            referrerPolicy="no-referrer"
            unoptimized
          />
        ) : (
          <div
            aria-hidden="true"
            className="flex h-full w-full flex-col items-center justify-center gap-2 bg-secondary/80 p-6 text-accent-ink"
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-card shadow-sm">
              <ShoppingBag className="h-5 w-5" />
            </span>
            {product.brand ? (
              <span className="max-w-full truncate font-display text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                {product.brand}
              </span>
            ) : null}
            <Spark className="absolute right-4 top-4 h-5 w-5 text-cta" />
          </div>
        )}
        <span className="absolute left-3 top-3 inline-flex min-h-6 items-center rounded-pill border border-border/60 bg-card/95 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground shadow-sm backdrop-blur-sm">
          Ad
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        {product.brand ? (
          <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            {product.brand}
          </p>
        ) : null}
        <h2 className="font-display text-lg font-bold leading-snug text-foreground">
          {product.title}
        </h2>
        {product.description ? (
          <p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">
            {product.description}
          </p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          {price ? (
            <p className="font-display text-xl font-extrabold tracking-tight text-foreground">
              {price}
            </p>
          ) : (
            <span />
          )}
          {availability ? (
            <p
              className={`inline-flex items-center rounded-pill px-2.5 py-0.5 text-xs font-bold ${availability.badgeClass}`}
            >
              {availability.label}
            </p>
          ) : null}
        </div>
        {href ? (
          <Link
            href={href}
            prefetch={false}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-pill bg-cta px-4 py-2 text-center text-sm font-bold text-cta-foreground shadow-pill transition-[background-color,transform] duration-200 hover:-translate-y-px hover:bg-cta-hover"
          >
            Shop at {product.brand || 'retailer'}
            <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">This product link is unavailable.</p>
        )}
        <p className="text-xs leading-relaxed text-muted-foreground">
          We may earn a commission if you buy through this link.
        </p>
      </div>
    </article>
  );
}
