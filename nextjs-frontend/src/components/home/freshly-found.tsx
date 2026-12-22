import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { OfferGrid } from '@/components/catalogue/offer-card';
import type { Merchant, Offer } from '@/lib/catalogue';

interface FreshlyFoundProps {
  title: string;
  offers: Offer[];
  merchants: Merchant[];
  demo: boolean;
}

export function FreshlyFound({ title, offers, merchants, demo }: FreshlyFoundProps) {
  const headingId = `home-${title.toLowerCase().replaceAll(' ', '-')}`;
  return (
    <section aria-labelledby={headingId} className="mt-7 sm:mt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2
          id={headingId}
          className="font-display text-2xl font-extrabold tracking-tight sm:text-3xl"
        >
          {title}
        </h2>
        <Link
          href="/freebies"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-accent-ink hover:underline"
        >
          View all offers
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
      {offers.length === 0 ? (
        <div className="mt-3 rounded-editorial border border-border bg-card p-5 sm:p-6">
          <p className="font-bold">No live offers at the moment</p>
          <p className="mt-1 text-sm text-muted-foreground">Check back for new listings.</p>
        </div>
      ) : (
        <>
          {demo && (
            <p className="text-sm text-muted-foreground">Sample listings, not real offers.</p>
          )}
          <OfferGrid offers={offers} merchants={merchants} className="mt-3" />
        </>
      )}
    </section>
  );
}
