import { DemoBadge } from '@/components/catalogue/demo-badge';
import { OfferArt } from '@/components/catalogue/offer-art';
import { OfferTypeBadge } from '@/components/catalogue/offer-type-badge';
import { SponsoredBadge } from '@/components/catalogue/sponsored-badge';
import { SaveButton } from '@/components/saved/save-button';
import type { Category, Merchant, Offer } from '@/lib/catalogue/types';
import { OfferCta } from './offer-cta';
import { ctaConditions } from './offer-format';
import { OfferEndedPanel } from './offer-ended-panel';
import { OfferTrustPanel } from './offer-trust-panel';

interface OfferHeroProps {
  offer: Offer;
  merchant: Merchant;
  category: Category;
  ended: boolean;
}

/** Art on the left, copy on the right from 1024px; stacked on phones (design screens 03, 07). */
export function OfferHero({ offer, merchant, category, ended }: OfferHeroProps) {
  return (
    <section className="grid gap-8 lg:grid-cols-2 lg:items-start lg:gap-14">
      <div className="relative rounded-editorial border border-border/70 bg-card p-2 shadow-editorial sm:p-3">
        <div className="relative">
          <OfferArt image={offer.image} size="hero" />
          <OfferTypeBadge
            type={offer.offerType}
            className="absolute left-3 top-3 sm:left-5 sm:top-5"
          />
          {offer.demo && (
            <DemoBadge className="absolute bottom-3 right-3 sm:bottom-5 sm:right-5" />
          )}
          <SaveButton
            slug={offer.slug}
            title={offer.title}
            className="absolute right-1 top-1 sm:right-3 sm:top-3"
          />
        </div>
      </div>
      <div className="flex flex-col gap-5 lg:pt-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="inline-flex items-center rounded-pill border border-border/70 bg-secondary/75 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-accent-ink">
            {merchant.name} / {category.name}
          </p>
          {offer.sponsored && <SponsoredBadge />}
        </div>
        <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl sm:leading-[1.08]">
          {offer.title}
        </h1>
        <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
          {offer.summary}
        </p>
        <OfferTrustPanel offer={offer} />
        {ended ? (
          <OfferEndedPanel categorySlug={category.slug} />
        ) : (
          <OfferCta
            offerType={offer.offerType}
            demo={offer.demo}
            sponsored={offer.sponsored}
            earnsCommission={offer.earnsCommission !== false}
            offerId={offer.demo ? null : offer.id}
            conditions={ctaConditions(offer)}
          />
        )}
      </div>
    </section>
  );
}
