import { normaliseQuery, sortOffers } from './query';
import type { CatalogueQuery, Category, SavedCatalogueOffer } from './types';

/** Filters the locally saved offers with the same catalogue refinements and sort order. */
export function filterSavedCatalogueOffers(
  offers: readonly SavedCatalogueOffer[],
  savedSlugs: readonly string[],
  query: CatalogueQuery,
  categories: readonly Category[]
): SavedCatalogueOffer[] {
  const saved = new Set(savedSlugs);
  const categoryNames = new Map(categories.map((category) => [category.slug, category.name]));
  const needle = normaliseQuery(query.q).toLowerCase();

  const matching = offers.filter((offer) => {
    if (!saved.has(offer.slug)) return false;
    if (query.category !== null && offer.categorySlug !== query.category) return false;
    if (query.types.length > 0 && !query.types.includes(offer.offerType)) return false;
    if (query.postage === 'free' && offer.postage.kind !== 'free') return false;
    if (needle !== '') {
      const searchText = [
        offer.title,
        offer.summary,
        offer.merchant?.name ?? '',
        categoryNames.get(offer.categorySlug) ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (!searchText.includes(needle)) return false;
    }
    return true;
  });

  return sortOffers(matching, query.sort);
}
