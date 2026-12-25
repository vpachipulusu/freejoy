// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfferOut } from '@/lib/api/generated';

const mocks = vi.hoisted(() => ({
  requireAdminSession: vi.fn(),
  fetchAdminOffer: vi.fn(),
  bulkPublishAdminOffers: vi.fn(),
  bulkPublishAdminProducts: vi.fn(),
  updateAdminProduct: vi.fn(),
  publishAdminProduct: vi.fn(),
  archiveAdminProduct: vi.fn(),
  dismissAdminProductSourceChange: vi.fn(),
  revalidatePath: vi.fn(),
  revalidateCatalogue: vi.fn(),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath, revalidateTag: vi.fn() }));
vi.mock('@/lib/catalogue/revalidate', () => ({ revalidateCatalogue: mocks.revalidateCatalogue }));
vi.mock('@/lib/api/admin-guard', () => ({ requireAdminSession: mocks.requireAdminSession }));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: mocks.logWarn, error: mocks.logError },
}));
vi.mock('@/lib/api/admin-offers', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/api/admin-offers')>('@/lib/api/admin-offers');
  return {
    ...actual,
    fetchAdminOffer: mocks.fetchAdminOffer,
    bulkPublishAdminOffers: mocks.bulkPublishAdminOffers,
  };
});
vi.mock('@/lib/api/admin-products', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/admin-products')>(
    '@/lib/api/admin-products'
  );
  return {
    ...actual,
    bulkPublishAdminProducts: mocks.bulkPublishAdminProducts,
    updateAdminProduct: mocks.updateAdminProduct,
    publishAdminProduct: mocks.publishAdminProduct,
    archiveAdminProduct: mocks.archiveAdminProduct,
    dismissAdminProductSourceChange: mocks.dismissAdminProductSourceChange,
  };
});

import {
  bulkPublishOffersAction,
  prepareOffersBulkPublishAction,
} from '@/app/actions/admin/offer-actions';
import {
  archiveProductAction,
  bulkPublishProductsAction,
  dismissProductSourceChangeAction,
  publishProductAction,
  updateProductAction,
} from '@/app/actions/admin/product-actions';
import { OFFER_NOT_FOUND_MESSAGE } from '@/lib/api/admin-catalogue-errors';

const ok = <T>(data: T) => ({ success: true as const, data });
const failed = (status = 500, code?: string) => ({
  success: false as const,
  error: 'backend details must not reach the browser',
  status,
  ...(code ? { code } : {}),
});

const OFFER: OfferOut = {
  id: 'offer-1',
  title: 'Coffee sample',
  slug: 'coffee-sample',
  category_id: 'category-1',
  merchant_id: 'merchant-1',
  offer_type: 'FREE_SAMPLE',
  commercial_basis: 'EDITORIAL',
  status: 'DRAFT',
  featured: false,
  end_at: null,
  last_verified_at: null,
  updated_at: '2026-03-06T10:00:00Z',
  import_provider: null,
  source_changed_at: null,
  partner_ref: null,
  review_token: 'a'.repeat(64),
  needs_basis_confirmation: true,
  basis_is_placeholder: false,
  provenance: null,
  partner_submission: null,
  summary: 'A sample.',
  description: ['One.'],
  image_tint: 'mint',
  image_label: 'coffee',
  image_alt: 'A coffee sample',
  source_url: null,
  postage_kind: 'FREE',
  postage_amount_minor: null,
  postage_currency: null,
  requires_card: false,
  subscription_terms: null,
  eligibility: 'UK',
  availability: 'Now',
  steps: [],
  start_at: null,
  freshness: null,
  publisher_notes: null,
  created_at: '2026-03-01T10:00:00Z',
  links: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdminSession.mockResolvedValue({ ok: true });
});

describe('prepareOffersBulkPublishAction', () => {
  it('fetches current review data for each selected offer', async () => {
    mocks.fetchAdminOffer.mockResolvedValue(ok(OFFER));

    const result = await prepareOffersBulkPublishAction(['offer-1']);

    expect(mocks.fetchAdminOffer).toHaveBeenCalledWith('offer-1');
    expect(result).toEqual({
      success: true,
      data: [
        {
          id: 'offer-1',
          title: 'Coffee sample',
          status: 'DRAFT',
          updatedAt: '2026-03-06T10:00:00Z',
          reviewToken: 'a'.repeat(64),
          commercialBasis: 'EDITORIAL',
          needsBasisConfirmation: true,
          basisIsPlaceholder: false,
        },
      ],
    });
  });

  it('rejects duplicate ids before fetching offers', async () => {
    const result = await prepareOffersBulkPublishAction(['offer-1', 'offer-1']);

    expect(result.success).toBe(false);
    expect(mocks.fetchAdminOffer).not.toHaveBeenCalled();
  });

  it('returns a curated failure if an offer cannot be read', async () => {
    mocks.fetchAdminOffer.mockResolvedValue(failed(404));

    await expect(prepareOffersBulkPublishAction(['offer-1'])).resolves.toEqual({
      success: false,
      error: OFFER_NOT_FOUND_MESSAGE,
    });
  });
});

describe('bulkPublishOffersAction', () => {
  it('preserves each reviewed token and basis, and refreshes only successful or changed offers', async () => {
    mocks.bulkPublishAdminOffers.mockResolvedValue(
      ok({
        items: [
          { success: true, offer_id: 'offer-1', data: { slug: 'coffee-sample' } },
          {
            success: false,
            offer_id: 'offer-2',
            code: 'offer_changed',
            error: 'Review this offer again.',
          },
          {
            success: false,
            offer_id: 'offer-3',
            code: 'publish_blocked',
            error: 'The offer cannot be published yet: one of its destinations is unavailable.',
          },
        ],
      })
    );

    const result = await bulkPublishOffersAction([
      { offerId: 'offer-1', reviewToken: 'token-1', commercialBasis: 'AFFILIATE' },
      { offerId: 'offer-2', reviewToken: 'token-2' },
      { offerId: 'offer-3', reviewToken: 'token-3' },
    ]);

    expect(mocks.bulkPublishAdminOffers).toHaveBeenCalledWith([
      { offer_id: 'offer-1', review_token: 'token-1', commercial_basis: 'AFFILIATE' },
      { offer_id: 'offer-2', review_token: 'token-2' },
      { offer_id: 'offer-3', review_token: 'token-3' },
    ]);
    expect(result).toEqual({
      success: true,
      data: {
        items: [
          { offerId: 'offer-1', success: true },
          {
            offerId: 'offer-2',
            success: false,
            error: 'This offer changed since it was reviewed. Refresh and try again.',
          },
          {
            offerId: 'offer-3',
            success: false,
            error: 'This offer cannot be published yet: a destination is unavailable.',
          },
        ],
      },
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/offers');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/offers/offer-2');
    expect(mocks.revalidatePath).not.toHaveBeenCalledWith('/admin/offers/offer-3');
    expect(mocks.revalidateCatalogue).toHaveBeenCalledWith([
      '/freebies',
      '/freebies/coffee-sample',
    ]);
  });

  it('rejects malformed or duplicate selections before calling the API', async () => {
    const result = await bulkPublishOffersAction([
      { offerId: 'offer-1', reviewToken: 'token-1' },
      { offerId: 'offer-1', reviewToken: 'token-2' },
    ]);

    expect(result.success).toBe(false);
    expect(mocks.bulkPublishAdminOffers).not.toHaveBeenCalled();
  });

  it('returns a curated failure when the bulk request fails', async () => {
    mocks.bulkPublishAdminOffers.mockResolvedValue(failed());

    const result = await bulkPublishOffersAction([{ offerId: 'offer-1', reviewToken: 'token-1' }]);

    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain('backend details');
    expect(mocks.logError).toHaveBeenCalled();
  });
});

describe('bulkPublishProductsAction', () => {
  it('maps mixed item results and refreshes the catalogue when any product publishes', async () => {
    mocks.bulkPublishAdminProducts.mockResolvedValue(
      ok({
        items: [
          { success: true, product_id: 'product-1' },
          {
            success: false,
            product_id: 'product-2',
            code: 'publish_blocked',
            error: 'The offer cannot be published yet: one of its destinations is unavailable.',
          },
        ],
      })
    );

    const result = await bulkPublishProductsAction([
      { productId: 'product-1', reviewToken: 'a'.repeat(64) },
      { productId: 'product-2', reviewToken: 'b'.repeat(64) },
    ]);

    expect(mocks.bulkPublishAdminProducts).toHaveBeenCalledWith([
      { product_id: 'product-1', review_token: 'a'.repeat(64) },
      { product_id: 'product-2', review_token: 'b'.repeat(64) },
    ]);
    expect(result).toEqual({
      success: true,
      data: {
        items: [
          { productId: 'product-1', success: true },
          {
            productId: 'product-2',
            success: false,
            error: 'This product cannot be published yet: a destination is unavailable.',
          },
        ],
      },
    });
    expect(mocks.revalidateCatalogue).toHaveBeenCalledWith(['/products', '/admin/products']);
  });

  it('does not refresh the catalogue when all item publications fail', async () => {
    mocks.bulkPublishAdminProducts.mockResolvedValue(
      ok({
        items: [
          {
            success: false,
            product_id: 'product-1',
            code: 'illegal_transition',
            error: 'Cannot publish.',
          },
        ],
      })
    );

    await bulkPublishProductsAction([{ productId: 'product-1', reviewToken: 'a'.repeat(64) }]);

    expect(mocks.revalidateCatalogue).not.toHaveBeenCalled();
  });

  it('rejects duplicate ids and invalid review tokens', async () => {
    const result = await bulkPublishProductsAction([
      { productId: 'product-1', reviewToken: 'a'.repeat(64) },
      { productId: 'product-1', reviewToken: 'b'.repeat(64) },
    ]);

    expect(result.success).toBe(false);
    expect(mocks.bulkPublishAdminProducts).not.toHaveBeenCalled();
  });

  it('returns a curated failure when the bulk request fails', async () => {
    mocks.bulkPublishAdminProducts.mockResolvedValue(failed());

    const result = await bulkPublishProductsAction([
      { productId: 'product-1', reviewToken: 'a'.repeat(64) },
    ]);

    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain('backend details');
    expect(mocks.logError).toHaveBeenCalled();
  });
});

describe('product review actions', () => {
  const reviewToken = 'a'.repeat(64);
  const validProduct = {
    review_token: reviewToken,
    title: 'Reviewed product',
    description: null,
    brand: null,
    category_id: 'category-beauty',
  };

  it('rejects invalid product edits and transition tokens before calling the API', async () => {
    await expect(
      updateProductAction('product-1', { ...validProduct, title: ' ' })
    ).resolves.toEqual({
      success: false,
      error: 'Check the title, description and brand, then try again.',
    });
    await expect(publishProductAction('product-1', { review_token: 'invalid' })).resolves.toEqual({
      success: false,
      error: 'This product needs to be reloaded before review.',
    });
    expect(mocks.updateAdminProduct).not.toHaveBeenCalled();
    expect(mocks.publishAdminProduct).not.toHaveBeenCalled();
  });

  it('saves valid product edits and maps backend failures to a safe message', async () => {
    mocks.updateAdminProduct.mockResolvedValueOnce(ok({ id: 'product-1' }));
    await expect(updateProductAction('product-1', validProduct)).resolves.toEqual({
      success: true,
      data: null,
    });
    expect(mocks.updateAdminProduct).toHaveBeenCalledWith('product-1', validProduct);
    expect(mocks.revalidateCatalogue).toHaveBeenCalledWith(['/products', '/admin/products']);

    mocks.updateAdminProduct.mockResolvedValueOnce(failed());
    const result = await updateProductAction('product-1', validProduct);
    expect(result).toMatchObject({ success: false, error: expect.any(String) });
    expect(JSON.stringify(result)).not.toContain('backend details');
    expect(mocks.logError).toHaveBeenCalled();
  });

  it('uses the correct transition endpoint and refreshes after successful actions', async () => {
    mocks.publishAdminProduct.mockResolvedValueOnce(ok({ id: 'product-1' }));
    mocks.archiveAdminProduct.mockResolvedValueOnce(ok({ id: 'product-1' }));
    mocks.dismissAdminProductSourceChange.mockResolvedValueOnce(ok({ id: 'product-1' }));

    await expect(publishProductAction('product-1', { review_token: reviewToken })).resolves.toEqual(
      {
        success: true,
        data: null,
      }
    );
    await expect(archiveProductAction('product-1', { review_token: reviewToken })).resolves.toEqual(
      {
        success: true,
        data: null,
      }
    );
    await expect(
      dismissProductSourceChangeAction('product-1', { review_token: reviewToken })
    ).resolves.toEqual({ success: true, data: null });

    expect(mocks.publishAdminProduct).toHaveBeenCalledWith('product-1', {
      review_token: reviewToken,
    });
    expect(mocks.archiveAdminProduct).toHaveBeenCalledWith('product-1', {
      review_token: reviewToken,
    });
    expect(mocks.dismissAdminProductSourceChange).toHaveBeenCalledWith('product-1', {
      review_token: reviewToken,
    });
    expect(mocks.revalidateCatalogue).toHaveBeenCalledTimes(3);
  });

  it('does not refresh after a failed transition', async () => {
    mocks.publishAdminProduct.mockResolvedValueOnce(failed());

    await expect(
      publishProductAction('product-1', { review_token: reviewToken })
    ).resolves.toMatchObject({
      success: false,
      error: expect.any(String),
    });
    expect(mocks.logError).toHaveBeenCalled();
    expect(mocks.revalidateCatalogue).not.toHaveBeenCalled();
  });
});
