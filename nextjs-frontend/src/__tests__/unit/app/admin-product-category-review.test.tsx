import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiAdminProduct } from '@/lib/api/admin-products';

const updateProductAction = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/app/actions/admin/product-actions', () => ({
  archiveProductAction: vi.fn(),
  dismissProductSourceChangeAction: vi.fn(),
  publishProductAction: vi.fn(),
  updateProductAction,
}));

import { ProductReviewCard } from '@/app/(admin)/admin/products/product-review-card';

const product = {
  id: 'product-1',
  external_id: 'en_GB:gtin:036000291452',
  category_id: 'category-other',
  category_review_required: true,
  google_product_category: null,
  product_type: 'unmapped product group',
  locale: 'en_GB',
  product_id: 'merchant-1',
  title: 'Unclassified product',
  description: null,
  brand: null,
  gtin: '036000291452',
  mpn: null,
  price_minor: null,
  currency: null,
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
} as ApiAdminProduct;

describe('admin product category review', () => {
  beforeEach(() => {
    updateProductAction.mockReset();
    updateProductAction.mockResolvedValue({ success: true, data: null });
  });

  it('requires a reviewed category and saves a manual category choice', async () => {
    render(
      <ProductReviewCard
        product={product}
        categoryOptions={[
          { id: 'category-beauty', name: 'Beauty' },
          { id: 'category-other', name: 'Other' },
        ]}
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent(/choose a category before publishing/i);
    expect(screen.getByRole('status')).toHaveTextContent('unmapped product group');
    expect(screen.getByRole('button', { name: 'Publish product' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Category'), {
      target: { value: 'category-beauty' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save edits' }));

    expect(updateProductAction).toHaveBeenCalledWith(
      'product-1',
      expect.objectContaining({
        review_token: product.review_token,
        category_id: 'category-beauty',
      })
    );
  });
});
