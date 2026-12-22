import { useId } from 'react';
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

/** Offer and conditions lead; the illustration is secondary. */
export function OfferHero({ offer, merchant, category, ended }: OfferHeroProps) {
  const subscriptionTermsId = useId();
  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:items-start lg:gap-12">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <OfferTypeBadge type={offer.offerType} className="border border-border" />
          <p className="text-sm font-bold text-accent-ink [overflow-wrap:anywhere]">
            {merchant.name} / {category.name}
          </p>
          {offer.sponsored && <SponsoredBadge />}
        </div>
        <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-5xl sm:leading-[1.08]">
          {offer.title}
        </h1>
        <p className="max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
          {offer.summary}
        </p>
        <OfferTrustPanel offer={offer} />
        {offer.subscriptionTerms && (
          <div
            id={subscriptionTermsId}
            className="rounded-card border border-border bg-card p-4 text-sm leading-relaxed [overflow-wrap:anywhere]"
          >
            <p className="font-bold">Subscription terms</p>
            <p className="mt-1 text-muted-foreground">{offer.subscriptionTerms}</p>
          </div>
        )}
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
            merchantName={merchant.name}
            subscriptionTermsId={offer.subscriptionTerms ? subscriptionTermsId : undefined}
          />
        )}
      </div>
      <div className="relative rounded-editorial border border-border/70 bg-card p-2 shadow-card sm:p-3">
        <div className="relative">
          <OfferArt
            image={offer.image}
            offerType={offer.demo ? undefined : offer.offerType}
            size="hero"
          />
          {offer.demo && <DemoBadge className="absolute bottom-3 right-3 sm:bottom-5 sm:right-5" />}
          <SaveButton
            slug={offer.slug}
            title={offer.title}
            className="absolute right-1 top-1 sm:right-3 sm:top-3"
          />
        </div>
      </div>
    </section>
  );
}
