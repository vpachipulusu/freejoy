import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiAdminProduct } from '@/lib/api/admin-products';

const mocks = vi.hoisted(() => ({
  fetchAdminProducts: vi.fn(),
  fetchAdminCategories: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/app/(admin)/admin/_lib/require-admin-page', () => ({
  requireAdminPage: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/api/admin-products', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/admin-products')>(
    '@/lib/api/admin-products'
  );
  return { ...actual, fetchAdminProducts: mocks.fetchAdminProducts };
});
vi.mock('@/lib/api/admin-categories', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/admin-categories')>(
    '@/lib/api/admin-categories'
  );
  return { ...actual, fetchAdminCategories: mocks.fetchAdminCategories };
});
vi.mock('@/app/actions/admin/product-actions', () => ({
  archiveProductAction: vi.fn(),
  dismissProductSourceChangeAction: vi.fn(),
  publishProductAction: vi.fn(),
  updateProductAction: vi.fn(),
}));

import AdminProductsPage from '@/app/(admin)/admin/products/page';

const product: ApiAdminProduct = {
  id: 'product-1',
  external_id: 'en_GB:gtin:036000291452',
  category_id: 'category-beauty',
  category_review_required: false,
  google_product_category: null,
  product_type: null,
  locale: 'en_GB',
  product_id: 'merchant-1',
  title: 'Original feed title',
  description: 'Original description',
  brand: 'Original brand',
  gtin: '036000291452',
  mpn: null,
  price_minor: 1499,
  currency: 'GBP',
  availability: 'IN_STOCK',
  condition: 'NEW',
  source_url: 'https://shop.example/item',
  image_url: null,
  advertiser_ids: ['1001'],
  tracking_url: 'https://www.awin1.com/pclick.php?p=123&a=456&m=1001',
  join_url: null,
  status: 'DRAFT',
  source_changed_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  review_token: 'a'.repeat(64),
};

function result(item: ApiAdminProduct) {
  return {
    success: true as const,
    data: { items: [item], total_count: 1, limit: 20, offset: 0 },
  };
}

beforeEach(() => {
  mocks.fetchAdminProducts.mockReset();
  mocks.fetchAdminCategories.mockResolvedValue({
    success: true,
    data: {
      categories: [{ id: 'category-beauty', name: 'Beauty', enabled: true }],
      total_count: 1,
      limit: 100,
      offset: 0,
    },
  });
});

describe('admin products page', () => {
  it('discards stale form fields when the review token changes', async () => {
    mocks.fetchAdminProducts.mockResolvedValueOnce(result(product));
    const initial = await AdminProductsPage({ searchParams: Promise.resolve({}) });
    const { rerender } = render(initial);

    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Unsaved stale edit' },
    });
    expect(screen.getByLabelText('Title')).toHaveValue('Unsaved stale edit');

    mocks.fetchAdminProducts.mockResolvedValueOnce(
      result({
        ...product,
        title: 'Latest feed title',
        review_token: 'b'.repeat(64),
      })
    );
    const refreshed = await AdminProductsPage({ searchParams: Promise.resolve({}) });
    rerender(refreshed);

    expect(screen.getByLabelText('Title')).toHaveValue('Latest feed title');
  });
});
