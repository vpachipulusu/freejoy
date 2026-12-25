import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiAdminProduct } from '@/lib/api/admin-products';
import type { OfferTableRow } from '@/app/(admin)/admin/offers/offers-table';

const mocks = vi.hoisted(() => ({
  prepareOffersBulkPublishAction: vi.fn(),
  bulkPublishOffersAction: vi.fn(),
  bulkPublishProductsAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('@/app/actions/admin/offer-actions', () => ({
  prepareOffersBulkPublishAction: mocks.prepareOffersBulkPublishAction,
  bulkPublishOffersAction: mocks.bulkPublishOffersAction,
}));
vi.mock('@/app/actions/admin/product-actions', async () => {
  const actual = await vi.importActual<typeof import('@/app/actions/admin/product-actions')>(
    '@/app/actions/admin/product-actions'
  );
  return { ...actual, bulkPublishProductsAction: mocks.bulkPublishProductsAction };
});

import { OffersTable } from '@/app/(admin)/admin/offers/offers-table';
import { ProductsReviewList } from '@/app/(admin)/admin/products/products-review-list';

const offerRow: OfferTableRow = {
  id: 'offer-1',
  title: 'Coffee sample',
  slug: 'coffee-sample',
  categoryId: 'category-1',
  merchantId: 'merchant-1',
  offerType: 'FREE_SAMPLE',
  commercialBasis: 'EDITORIAL',
  status: 'DRAFT',
  featured: false,
  endAt: null,
  lastVerifiedAt: null,
  updatedAt: '2026-03-06T10:00:00Z',
  importProvider: null,
  sourceChangedAt: null,
  partnerRef: null,
  categoryName: 'Food',
  merchantName: 'Good Beans',
};

const product = (id: string, title: string): ApiAdminProduct => ({
  id,
  external_id: `en_GB:gtin:${id}`,
  category_id: 'category-beauty',
  category_review_required: false,
  google_product_category: null,
  product_type: null,
  locale: 'en_GB',
  product_id: id,
  title,
  description: null,
  brand: null,
  gtin: id,
  mpn: null,
  price_minor: null,
  currency: null,
  availability: null,
  condition: null,
  source_url: null,
  image_url: null,
  advertiser_ids: [],
  tracking_url: 'https://www.awin1.com/pclick.php?p=123&a=456&m=1001',
  join_url: null,
  status: 'DRAFT',
  source_changed_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  review_token: 'a'.repeat(64),
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('admin bulk publish', () => {
  it('requires an offer-specific basis choice and shows its publish result', async () => {
    mocks.prepareOffersBulkPublishAction.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'offer-1',
          title: 'Coffee sample',
          status: 'DRAFT',
          updatedAt: '2026-03-06T10:00:00Z',
          reviewToken: 'b'.repeat(64),
          commercialBasis: 'EDITORIAL',
          needsBasisConfirmation: true,
          basisIsPlaceholder: false,
        },
      ],
    });
    mocks.bulkPublishOffersAction.mockResolvedValue({
      success: true,
      data: {
        items: [{ offerId: 'offer-1', success: true, title: 'Coffee sample' }],
      },
    });

    render(<OffersTable rows={[offerRow]} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Coffee sample' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review selected offers' }));

    expect(
      await screen.findByText('Confirm the commercial basis for each offer that needs it.')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /source URLs and eligible direct merchant links are checked before verification; affiliate-network tracking links are never opened/i
      )
    ).toBeInTheDocument();
    const basisGroup = screen.getByRole('group', { name: 'Commercial basis for Coffee sample' });
    fireEvent.click(within(basisGroup).getByRole('radio', { name: 'Affiliate' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Check links, verify and publish selected offers' })
    );

    await waitFor(() =>
      expect(mocks.bulkPublishOffersAction).toHaveBeenCalledWith([
        {
          offerId: 'offer-1',
          reviewToken: 'b'.repeat(64),
          commercialBasis: 'AFFILIATE',
        },
      ])
    );
    expect(await screen.findByText('Coffee sample published.')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Review selected offers' })
    ).not.toBeInTheDocument();
  });

  it('keeps the reviewed offer selection and basis after a bulk request failure', async () => {
    mocks.prepareOffersBulkPublishAction.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'offer-1',
          title: 'Coffee sample',
          status: 'DRAFT',
          updatedAt: '2026-03-06T10:00:00Z',
          reviewToken: 'b'.repeat(64),
          commercialBasis: 'EDITORIAL',
          needsBasisConfirmation: true,
          basisIsPlaceholder: false,
        },
      ],
    });
    mocks.bulkPublishOffersAction.mockResolvedValue({
      success: false,
      error: 'The admin session expired. Sign in again.',
    });

    render(<OffersTable rows={[offerRow]} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Coffee sample' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review selected offers' }));
    const basisGroup = await screen.findByRole('group', {
      name: 'Commercial basis for Coffee sample',
    });
    const affiliateChoice = within(basisGroup).getByRole('radio', { name: 'Affiliate' });
    fireEvent.click(affiliateChoice);
    fireEvent.click(
      screen.getByRole('button', { name: 'Check links, verify and publish selected offers' })
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The admin session expired. Sign in again.'
    );
    expect(screen.getByRole('heading', { name: 'Review selected offers' })).toBeInTheDocument();
    expect(affiliateChoice).toBeChecked();
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('shows loading feedback and prevents a second offer publish while the request is pending', async () => {
    let resolvePublish!: (result: {
      success: true;
      data: { items: { offerId: string; success: true; title: string }[] };
    }) => void;
    mocks.prepareOffersBulkPublishAction.mockResolvedValue({
      success: true,
      data: [
        {
          id: 'offer-1',
          title: 'Coffee sample',
          status: 'DRAFT',
          updatedAt: '2026-03-06T10:00:00Z',
          reviewToken: 'b'.repeat(64),
          commercialBasis: 'EDITORIAL',
          needsBasisConfirmation: false,
          basisIsPlaceholder: false,
        },
      ],
    });
    mocks.bulkPublishOffersAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePublish = resolve;
        })
    );

    render(<OffersTable rows={[offerRow]} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Coffee sample' }));
    fireEvent.click(screen.getByRole('button', { name: 'Review selected offers' }));
    await screen.findByRole('heading', { name: 'Review selected offers' });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Check links, verify and publish selected offers' })
      ).toBeEnabled()
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Check links, verify and publish selected offers' })
    );

    const pendingButton = await screen.findByRole('button', {
      name: /checking links, verifying and publishing selected offers/i,
    });
    expect(pendingButton).toBeDisabled();
    expect(within(pendingButton).getByRole('status')).toHaveTextContent(
      'Checking links, verifying and publishing selected offers'
    );
    fireEvent.click(pendingButton);
    expect(mocks.bulkPublishOffersAction).toHaveBeenCalledOnce();

    resolvePublish({
      success: true,
      data: { items: [{ offerId: 'offer-1', success: true, title: 'Coffee sample' }] },
    });
    expect(await screen.findByText('Coffee sample published.')).toBeInTheDocument();
  });

  it('shows success and failure for every selected product', async () => {
    mocks.bulkPublishProductsAction.mockResolvedValue({
      success: true,
      data: {
        items: [
          { productId: 'product-1', success: true, title: 'Bottle' },
          {
            productId: 'product-2',
            success: false,
            title: 'Mug',
            error: 'The product could not be published.',
          },
        ],
      },
    });

    render(
      <ProductsReviewList
        products={[product('product-1', 'Bottle'), product('product-2', 'Mug')]}
      />
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bottle' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Mug' }));
    expect(
      screen.getByText(
        /source URLs are checked before publish; Awin tracking links are never opened/i
      )
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Check source URLs and publish selected products' })
    );

    await waitFor(() =>
      expect(mocks.bulkPublishProductsAction).toHaveBeenCalledWith([
        { productId: 'product-1', reviewToken: 'a'.repeat(64) },
        { productId: 'product-2', reviewToken: 'a'.repeat(64) },
      ])
    );
    expect(await screen.findByText('Bottle published.')).toBeInTheDocument();
    expect(screen.getByText('Mug: The product could not be published.')).toBeInTheDocument();
  });

  it('prevents bulk publishing a product with unsaved edits', () => {
    render(<ProductsReviewList products={[product('product-1', 'Bottle')]} />);
    fireEvent.change(screen.getByLabelText('Title'), {
      target: { value: 'Unsaved bottle title' },
    });

    expect(screen.getByRole('checkbox', { name: 'Select Bottle' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Check source URLs and publish selected products' })
    ).toBeDisabled();
    expect(screen.getByText('Save edits before bulk publishing this product.')).toBeInTheDocument();
  });

  it('excludes products awaiting category review from bulk publishing', () => {
    render(
      <ProductsReviewList
        products={[
          { ...product('product-1', 'Unclassified'), category_review_required: true },
        ]}
      />
    );

    expect(screen.getByRole('checkbox', { name: 'Select Unclassified' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Check source URLs and publish selected products' })
    ).toBeDisabled();
  });

  it('does not keep a product selected when its review token changes', () => {
    const view = render(<ProductsReviewList products={[product('product-1', 'Bottle')]} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bottle' }));

    view.rerender(
      <ProductsReviewList
        products={[{ ...product('product-1', 'Bottle'), review_token: 'b'.repeat(64) }]}
      />
    );

    expect(screen.getByRole('checkbox', { name: 'Select Bottle' })).not.toBeChecked();
    expect(screen.getByText('0 selected')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Check source URLs and publish selected products' })
    ).toBeDisabled();
  });

  it('disables product edits and individual actions while bulk publishing', async () => {
    mocks.bulkPublishProductsAction.mockImplementation(() => new Promise(() => {}));

    render(<ProductsReviewList products={[product('product-1', 'Bottle')]} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Bottle' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Check source URLs and publish selected products' })
    );

    await waitFor(() => expect(mocks.bulkPublishProductsAction).toHaveBeenCalledOnce());
    expect(screen.getByLabelText('Title')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save edits' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Publish product' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Archive product' })).toBeDisabled();
  });
});
