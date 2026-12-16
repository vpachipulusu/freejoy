import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { OfferGrid } from '@/components/catalogue/offer-card';
import { Spark } from '@/components/site/brand-mark';
import type { Merchant, Offer } from '@/lib/catalogue';

const QUICK_JUMP_LINKS = [
  { href: '/freebies?sort=newest', label: 'Just added' },
  { href: '/freebies?type=free_sample', label: 'Free samples' },
  { href: '/freebies?type=cashback', label: 'Cashback' },
  { href: '/freebies?type=voucher', label: 'Vouchers' },
  { href: '/freebies?type=competition', label: 'Competitions' },
] as const;

interface FreshlyFoundProps {
  offers: Offer[];
  merchants: Merchant[];
  /** True when the offers are fixtures: the section says so. */
  demo: boolean;
}

export function FreshlyFound({ offers, merchants, demo }: FreshlyFoundProps) {
  return (
    <section aria-labelledby="freshly-found-heading" className="pt-12">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2
            id="freshly-found-heading"
            className="font-display text-2xl font-extrabold tracking-tight sm:text-3xl"
          >
            Freshly found
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {demo
              ? 'Featured picks from the sample catalogue.'
              : 'Featured picks from our latest finds.'}
          </p>
        </div>
        <Link
          href="/freebies"
          className="group inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-bold text-accent-ink hover:underline"
        >
          See all freebies
          <ArrowRight
            className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {QUICK_JUMP_LINKS.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            className="inline-flex min-h-11 items-center rounded-pill border border-border bg-card px-4 text-xs font-bold text-foreground shadow-sm transition-[background-color,border-color,transform] duration-200 hover:-translate-y-px hover:border-foreground/20 hover:bg-muted"
          >
            {label}
          </Link>
        ))}
      </div>
      {demo && (
        <p className="mt-3 text-xs text-muted-foreground">
          Sample listings for the design preview, not real offers.
        </p>
      )}
      {offers.length === 0 ? (
        <div className="mt-5 flex flex-col items-start gap-4 rounded-editorial border border-border bg-card p-6 shadow-card sm:flex-row sm:items-center sm:justify-between sm:p-8">
          <div className="flex items-start gap-3.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary text-cta">
              <Spark className="h-5 w-5" />
            </span>
            <div>
              <p className="font-display text-lg font-extrabold text-foreground">
                Nothing featured at the moment
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                There are no featured freebies right now. Browse all freebies to see what is
                available.
              </p>
            </div>
          </div>
          <Link
            href="/freebies"
            className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
          >
            Browse all freebies
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <OfferGrid offers={offers} merchants={merchants} className="stagger-children mt-5" />
      )}
    </section>
  );
}
