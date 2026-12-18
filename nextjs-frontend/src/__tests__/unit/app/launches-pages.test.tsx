import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogueUnavailableError } from '@/lib/catalogue/errors';

const mocks = vi.hoisted(() => ({
  fetchLaunches: vi.fn(),
  fetchLaunchBySlug: vi.fn(),
  getCategories: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: mocks.notFound,
}));

vi.mock('@/lib/api/launches', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/launches')>('@/lib/api/launches');
  return {
    ...actual,
    fetchLaunches: mocks.fetchLaunches,
    fetchLaunchBySlug: mocks.fetchLaunchBySlug,
  };
});

vi.mock('@/lib/catalogue', async () => {
  const actual = await vi.importActual<typeof import('@/lib/catalogue')>('@/lib/catalogue');
  return {
    ...actual,
    getCategories: mocks.getCategories,
  };
});

import LaunchesPage from '@/app/(public)/launches/page';
import LaunchDetailPage from '@/app/(public)/launches/[slug]/page';
import type { PublicLaunchData } from '@/lib/api/launches';

const sampleLaunch: PublicLaunchData = {
  id: 'launch-1',
  slug: 'solar-desk-lamp',
  title: 'Solar Desk Lamp',
  tagline: 'Rechargeable desk lamp with adaptive warmth.',
  description: ['First overview paragraph.', 'Second overview paragraph.'],
  launch_stage: 'JUST_LAUNCHED',
  launch_date: '2026-04-15',
  key_features: [{ title: 'Adaptive CRI 97', detail: 'Matches daylight through the afternoon.' }],
  specs: [{ label: 'Battery', value: '18 hours' }],
  price_minor: 5900,
  currency: 'GBP',
  hero_image_url: 'https://cdn.example.com/lamp.jpg',
  hero_image_alt: 'Solar Desk Lamp hero',
  gallery_images: [{ url: 'https://cdn.example.com/lamp-2.jpg', alt: 'Side profile' }],
  cta_url: 'https://merchant.example.com/solar-lamp',
  cta_label: 'Visit merchant',
  is_sponsored: true,
  featured: true,
  promote_in_banner: false,
  published_at: '2026-04-15T09:00:00Z',
  updated_at: '2026-04-15T09:00:00Z',
  merchant: {
    id: 'm-1',
    name: 'Lumina Home',
    slug: 'lumina-home',
    website: 'https://merchant.example.com',
    logo_url: null,
  },
  category: {
    id: 'c-1',
    name: 'Home',
    short_name: 'Home',
    slug: 'home',
  },
};

beforeEach(() => {
  mocks.fetchLaunches.mockReset();
  mocks.fetchLaunchBySlug.mockReset();
  mocks.getCategories.mockReset();
  mocks.notFound.mockClear();
  mocks.getCategories.mockResolvedValue([{ id: 'c-1', name: 'Home', slug: 'home', sortOrder: 1 }]);
});

describe('/launches page', () => {
  it('renders published launches and filter controls', async () => {
    mocks.fetchLaunches.mockResolvedValue({
      launches: [sampleLaunch],
      total_count: 1,
      limit: 12,
      offset: 0,
      merchants: [{ slug: 'lumina-home', name: 'Lumina Home' }],
    });

    const page = await LaunchesPage({ searchParams: Promise.resolve({}) });
    render(page as ReactElement);

    expect(screen.getByRole('heading', { name: 'New Product Launches' })).toBeInTheDocument();
    expect(screen.getByText('Solar Desk Lamp')).toBeInTheDocument();
    expect(screen.getByLabelText('Merchant')).toBeInTheDocument();
    expect(screen.getByLabelText('Stage')).toBeInTheDocument();
  });

  it('renders an alert when the catalogue is unavailable', async () => {
    mocks.fetchLaunches.mockRejectedValue(new CatalogueUnavailableError());

    const page = await LaunchesPage({ searchParams: Promise.resolve({}) });
    render(page as ReactElement);

    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

describe('/launches/[slug] page', () => {
  it('renders rich product details, sponsored CTA rel, specs, features and JSON-LD', async () => {
    mocks.fetchLaunchBySlug.mockResolvedValue({
      launch: sampleLaunch,
      related: [],
    });

    const page = await LaunchDetailPage({
      params: Promise.resolve({ slug: 'solar-desk-lamp' }),
    });
    const { container } = render(page as ReactElement);

    expect(screen.getByRole('heading', { name: 'Solar Desk Lamp' })).toBeInTheDocument();
    expect(screen.getByText('First overview paragraph.')).toBeInTheDocument();
    expect(screen.getByText('Adaptive CRI 97')).toBeInTheDocument();
    expect(screen.getByText('18 hours')).toBeInTheDocument();

    const cta = screen.getByRole('link', { name: /Visit merchant/i });
    expect(cta).toHaveAttribute('href', 'https://merchant.example.com/solar-lamp');
    expect(cta).toHaveAttribute('rel', 'noopener noreferrer sponsored');

    const jsonLd = container.querySelector('script[type="application/ld+json"]');
    expect(jsonLd?.textContent).toContain('"@type":"Product"');
    expect(jsonLd?.textContent).toContain('Solar Desk Lamp');
  });

  it('calls notFound when the launch is missing or unpublished', async () => {
    mocks.fetchLaunchBySlug.mockResolvedValue(null);

    await expect(
      LaunchDetailPage({ params: Promise.resolve({ slug: 'missing-launch' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.notFound).toHaveBeenCalledTimes(1);
  });
});
