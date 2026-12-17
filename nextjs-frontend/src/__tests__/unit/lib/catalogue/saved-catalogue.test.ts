// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { filterSavedCatalogueOffers } from '@/lib/catalogue/saved-catalogue';
import { DEFAULT_QUERY, parseCatalogueParams } from '@/lib/catalogue';
import { CATEGORIES, OFFERS } from '@/lib/catalogue/fixtures';
import { toSavedCatalogueOffer, type SavedCatalogueOffer } from '@/lib/catalogue/types';

const baseOffer = toSavedCatalogueOffer(OFFERS[0] as (typeof OFFERS)[number]);

function offer(overrides: Partial<SavedCatalogueOffer> = {}): SavedCatalogueOffer {
  return {
    ...baseOffer,
    title: 'Pet treat',
    summary: 'A sample for pets',
    categorySlug: 'pets',
    offerType: 'voucher',
    postage: { kind: 'free' },
    startAt: '2026-01-01',
    endAt: null,
    ...overrides,
  };
}

describe('filterSavedCatalogueOffers', () => {
  it('keeps only saved offers and composes search, category, type, postage and sort filters', () => {
    const offers = [
      offer({ id: 'saved-pet', slug: 'saved-pet', title: 'Pet treat', startAt: '2026-01-02' }),
      offer({ id: 'unsaved-pet', slug: 'unsaved-pet', title: 'Pet voucher' }),
      offer({ id: 'saved-other-category', slug: 'saved-other-category', categorySlug: 'beauty' }),
      offer({ id: 'saved-other-type', slug: 'saved-other-type', offerType: 'cashback' }),
      offer({
        id: 'saved-paid',
        slug: 'saved-paid',
        postage: { kind: 'cost', amountMinor: 100, currency: 'GBP' },
      }),
    ];
    const query = parseCatalogueParams({
      q: 'pet',
      category: 'pets',
      type: 'voucher',
      postage: 'free',
      sort: 'newest',
      favourites: '1',
    });

    const filtered = filterSavedCatalogueOffers(
      offers,
      ['saved-pet', 'saved-other-category', 'saved-other-type', 'saved-paid'],
      query,
      CATEGORIES
    );

    expect(filtered.map((item) => item.slug)).toEqual(['saved-pet']);
  });

  it('sorts matching saved offers by the selected catalogue order', () => {
    const offers = [
      offer({ id: 'z', slug: 'z', title: 'Zebra', endAt: '2026-12-20' }),
      offer({ id: 'a', slug: 'a', title: 'Apple', endAt: '2026-12-18' }),
    ];

    const sorted = filterSavedCatalogueOffers(
      offers,
      ['a', 'z'],
      { ...DEFAULT_QUERY, favouritesOnly: true, sort: 'ending_soon' },
      CATEGORIES
    );

    expect(sorted.map((item) => item.slug)).toEqual(['a', 'z']);
  });
});
