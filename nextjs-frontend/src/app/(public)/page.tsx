import type { Metadata } from 'next';
import { Suspense } from 'react';
import { HomeHero } from '@/components/home/home-hero';
import { HomeLaunches, HomeSections } from '@/components/home/home-sections';
import { NewsletterBand } from '@/components/home/newsletter-band';
import { TrustStrip } from '@/components/home/trust-strip';
import { JsonLd } from '@/components/seo/json-ld';
import { siteConfig } from '@/config/site';
import { isAlertsFormLive } from '@/lib/alerts/live';
import { getCatalogueSource } from '@/lib/catalogue';
import { isCatalogueApiBacked } from '@/lib/seo/indexing';
import { buildOrganization, buildWebSite } from '@/lib/seo/json-ld';
import { listingRobots, openGraphFor, twitterFor } from '@/lib/seo/metadata';

/**
 * Rendered per request. The catalogue reads behind it are cached for a minute, so the page tracks the
 * catalogue closely, and an outage can never be baked into a prerendered page.
 */
export const dynamic = 'force-dynamic';

const TITLE = 'GrabYourPerks – UK Freebies, Samples, Vouchers & Launches';
const DESCRIPTION =
  'Browse UK freebies, samples, vouchers, trials and new product launches. Check offer terms, including postage and card requirements where listed.';

export async function generateMetadata(): Promise<Metadata> {
  // Indexable only when API-backed. An outage does not change this: the page keeps its normal robots
  // while it shows the error (see freejoy-seo.md).
  const indexable = isCatalogueApiBacked(await getCatalogueSource());
  return {
    title: { absolute: TITLE },
    description: DESCRIPTION,
    alternates: { canonical: '/' },
    openGraph: openGraphFor({ title: TITLE, description: DESCRIPTION, path: '/' }),
    twitter: twitterFor({ title: TITLE, description: DESCRIPTION }),
    robots: listingRobots({ indexable }),
  };
}

export default async function HomePage() {
  const demo = (await getCatalogueSource()) === 'fixture';
  const sections = await HomeSections({ demo });

  return (
    <div className="mx-auto max-w-content px-4 py-6 sm:px-6 lg:py-8">
      <JsonLd data={[buildWebSite(), buildOrganization(siteConfig.logo)]} />
      <HomeHero demo={demo} />
      {sections}
      <TrustStrip />
      <Suspense fallback={null}>
        <HomeLaunches />
      </Suspense>
      {isAlertsFormLive() && <NewsletterBand />}
    </div>
  );
}
