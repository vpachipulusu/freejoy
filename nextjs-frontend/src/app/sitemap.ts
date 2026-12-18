import type { MetadataRoute } from 'next';
import { fetchLaunchesForSitemapSafe } from '@/lib/api/launches';
import { getCatalogueSource, getToday } from '@/lib/catalogue';
import { loadCategoriesForSeo, loadLiveOffersForSeo } from '@/lib/seo/live-offers';
import { buildSitemapEntries } from '@/lib/seo/sitemap';

/**
 * Rendered per request. The catalogue reads behind it are cached for a minute, so an offer that has
 * just expired drops out within that time, and an outage is never baked into a prerendered sitemap.
 */
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // A failed catalogue read gives no offers or categories, so only the static pages are listed
  // (fail secure).
  const [offers, categories, launches, today, source] = await Promise.all([
    loadLiveOffersForSeo('sitemap'),
    loadCategoriesForSeo('sitemap'),
    fetchLaunchesForSitemapSafe(),
    getToday(),
    getCatalogueSource(),
  ]);
  return buildSitemapEntries({
    offers,
    categories,
    launches: launches.map((l) => ({ slug: l.slug, publishedAt: l.published_at })),
    today,
    source,
  });
}
