import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  fetch: vi.fn(),
  log: vi.fn(),
  form: vi.fn((props: Record<string, unknown>) => {
    void props;
    return null;
  }),
}));

vi.mock('@/app/(admin)/admin/_lib/require-admin-page', () => ({
  requireAdminPage: mocks.gate,
}));
vi.mock('@/lib/api/admin-merchants', () => ({
  fetchAdminMerchants: mocks.fetch,
  toMerchantView: (merchant: unknown) => merchant,
}));
vi.mock('@/lib/api/admin-catalogue-errors', () => ({
  catalogueErrorMessage: () => 'The merchants could not be loaded.',
}));
vi.mock('@/lib/api/admin-catalogue-log', () => ({ logCatalogueFailure: mocks.log }));
vi.mock('@/app/(admin)/admin/merchants/merchant-form', () => ({ MerchantForm: mocks.form }));
vi.mock('@/app/(admin)/admin/_components/state-toggle-button', () => ({
  StateToggleButton: () => null,
}));

import AdminMerchantsPage from '@/app/(admin)/admin/merchants/page';
import NewMerchantPage from '@/app/(admin)/admin/merchants/new/page';

const merchant = {
  id: 'merchant-1',
  name: 'Example offers',
  slug: 'example-offers',
  website: 'https://example.co.uk/',
  logoUrl: null,
  active: true,
  updatedAt: '2026-12-25T12:00:00Z',
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue(undefined);
  mocks.fetch.mockResolvedValue({
    success: true,
    data: { merchants: [merchant], total_count: 55 },
  });
});

describe('admin merchants pages', () => {
  it('loads and links pages of merchants using the existing paginated API', async () => {
    render(
      await AdminMerchantsPage({
        searchParams: Promise.resolve({ page: '2' }),
      } as never)
    );

    expect(mocks.fetch).toHaveBeenCalledWith({ limit: 25, offset: 25 });
    expect(screen.getByRole('navigation', { name: 'Merchant pages' })).toHaveTextContent(
      'Page 2 of 3'
    );
    expect(screen.getByRole('link', { name: 'Previous' })).toHaveAttribute(
      'href',
      '/admin/merchants'
    );
    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/admin/merchants?page=3'
    );
  });

  it('prefills merchant details from an approved retailer candidate', async () => {
    render(
      await NewMerchantPage({
        searchParams: Promise.resolve({
          name: 'Example offers',
          website: 'https://example.co.uk/',
        }),
      } as never)
    );

    expect(mocks.form.mock.calls.at(-1)?.[0]).toMatchObject({
      mode: 'create',
      initialValues: {
        name: 'Example offers',
        website: 'https://example.co.uk/',
      },
    });
  });
});
