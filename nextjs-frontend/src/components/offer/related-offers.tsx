import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { OfferGrid } from '@/components/catalogue/offer-card';
import type { Category, Merchant, Offer } from '@/lib/catalogue/types';

interface RelatedOffersProps {
  offers: Offer[];
  merchants: Merchant[];
  category: Category;
}

export function RelatedOffers({ offers, merchants, category }: RelatedOffersProps) {
  if (offers.length === 0) return null;
  return (
    <section aria-labelledby="related-heading">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h2
            id="related-heading"
            className="font-display text-2xl font-extrabold tracking-tight sm:text-3xl"
          >
            You might also love
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            More happy finds from the {category.shortName.toLowerCase()} edit.
          </p>
        </div>
        <Link
          href={`/category/${category.slug}`}
          className="group inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-bold text-accent-ink hover:underline"
        >
          More in {category.shortName}
          <ArrowRight
            className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>
      <OfferGrid offers={offers} merchants={merchants} className="mt-6" />
    </section>
  );
}
