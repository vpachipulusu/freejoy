import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ state: null as unknown }));
vi.mock('@/components/saved/use-saved-offers', () => ({
  useSavedOffers: () => mocks.state,
}));
vi.mock('@/components/catalogue/offer-card', () => ({
  OfferGrid: ({ offers }: { offers: { id: string; title: string }[] }) => (
    <ul>
      {offers.map((offer) => (
        <li key={offer.id}>{offer.title}</li>
      ))}
    </ul>
  ),
}));

import { FavouritesResults } from '@/components/catalogue/favourites-results';
import type { SavedOffersState } from '@/components/saved/use-saved-offers';
import { CATEGORIES, OFFERS } from '@/lib/catalogue/fixtures';
import { DEFAULT_QUERY } from '@/lib/catalogue';
import { toSavedCatalogueOffer } from '@/lib/catalogue/types';

const saved = toSavedCatalogueOffer(OFFERS.find((offer) => offer.status === 'published')!);
const unsaved = toSavedCatalogueOffer(
  OFFERS.find((offer) => offer.status === 'published' && offer.slug !== saved.slug)!
);

function state(patch: Partial<SavedOffersState> = {}): SavedOffersState {
  return {
    phase: 'list',
    savedSlugs: [saved.slug],
    offers: [saved, unsaved],
    total: 1,
    pendingCount: 0,
    unavailableCount: 0,
    removedCount: 0,
    failed: false,
    hasMore: false,
    showMore: vi.fn(),
    retry: vi.fn(),
    ...patch,
  };
}

beforeEach(() => {
  mocks.state = state();
});

describe('FavouritesResults', () => {
  it('renders only saved offers', () => {
    render(
      <FavouritesResults
        query={{ ...DEFAULT_QUERY, favouritesOnly: true }}
        categories={CATEGORIES}
      />
    );

    expect(screen.getByText(saved.title)).toBeInTheDocument();
    expect(screen.queryByText(unsaved.title)).toBeNull();
  });

  it('explains an empty saved list and links back to the catalogue', () => {
    mocks.state = state({ phase: 'empty', savedSlugs: [], offers: [], total: 0 });

    render(
      <FavouritesResults
        query={{ ...DEFAULT_QUERY, favouritesOnly: true }}
        categories={CATEGORIES}
      />
    );

    expect(screen.getByRole('heading', { name: 'Nothing saved yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse freebies' })).toHaveAttribute(
      'href',
      '/freebies'
    );
  });

  it('does not claim there are no matches when saved offers could not be checked', () => {
    mocks.state = state({
      savedSlugs: [saved.slug],
      offers: [],
      total: 1,
      unavailableCount: 1,
    });

    render(
      <FavouritesResults
        query={{ ...DEFAULT_QUERY, favouritesOnly: true }}
        categories={CATEGORIES}
      />
    );

    expect(screen.getByText(/cannot confirm whether any match/i)).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'No saved freebies match those filters' })
    ).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
