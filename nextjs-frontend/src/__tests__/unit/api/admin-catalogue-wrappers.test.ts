// @vitest-environment node
/**
 * The admin catalogue wrappers call the /v1/admin/{offers,categories,merchants} routes with the session cookie
 * and the internal key, build the right request bodies, and expose camelCase views.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cookieGet = vi.fn();
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: cookieGet })),
  headers: vi.fn(async () => ({ get: vi.fn() })),
}));

import { emptyOfferFormValues, type OfferFormValues } from '@/lib/admin-catalogue/offer-schema';
import {
  emptyCategoryFormValues,
  type CategoryFormValues,
} from '@/lib/admin-catalogue/category-schema';
import {
  emptyMerchantFormValues,
  type MerchantFormValues,
} from '@/lib/admin-catalogue/merchant-schema';
import {
  applyAdminOfferPartnerUpdate,
  bulkPublishAdminOffers,
  dismissAdminOfferPartnerUpdate,
  fetchAdminOffer,
  dismissAdminOfferSourceChange,
  fetchAdminOffers,
  fetchOfferStatusCounts,
  runAdminOfferAction,
  toOfferDetail,
  toOfferRow,
} from '@/lib/api/admin-offers';
import { bulkPublishAdminProducts } from '@/lib/api/admin-products';
import { toCreateOfferBody, toUpdateOfferBody } from '@/lib/api/admin-offers-body';
import {
  setAdminCategoryEnabled,
  toCategoryView,
  toCreateCategoryBody,
  toUpdateCategoryBody,
} from '@/lib/api/admin-categories';
import {
  setAdminMerchantActive,
  toCreateMerchantBody,
  toMerchantView,
  toUpdateMerchantBody,
} from '@/lib/api/admin-merchants';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const OFFER_SUMMARY = {
  id: 'o1',
  title: 'Free coffee',
  slug: 'free-coffee',
  category_id: 'c1',
  merchant_id: 'm1',
  offer_type: 'FREE_SAMPLE',
  commercial_basis: 'EDITORIAL',
  status: 'PUBLISHED',
  featured: false,
  end_at: null,
  last_verified_at: '2026-01-02T00:00:00Z',
  updated_at: '2026-01-03T00:00:00Z',
  import_provider: null,
  source_changed_at: null,
};

const PROVENANCE = {
  provider: 'awin',
  external_id: '1001',
  applied_at: '2026-02-01T00:00:00Z',
  source_changed_at: '2026-02-05T00:00:00Z',
};

const MARKER = '2026-02-05T09:00:00.123456Z';
const HASH = 'a'.repeat(64);

const OFFER_OUT = {
  ...OFFER_SUMMARY,
  provenance: null,
  review_token: 'a1b2c3-review-token',
  needs_basis_confirmation: true,
  summary: 'A sachet.',
  description: ['One'],
  image_tint: 'mint',
  image_label: 'coffee',
  image_alt: 'A sachet',
  source_url: 'https://example.com/x',
  postage_kind: 'FREE',
  postage_amount_minor: null,
  postage_currency: null,
  requires_card: false,
  subscription_terms: null,
  eligibility: 'UK',
  availability: 'Now',
  steps: [{ title: 'Go', detail: 'Click' }, { nope: 1 }],
  start_at: null,
  freshness: null,
  publisher_notes: null,
  created_at: '2026-01-01T00:00:00Z',
  links: [
    {
      id: 'l1',
      offer_id: 'o1',
      provider: 'awin',
      destination_url: 'https://example.com/go',
      tracking_id: 'secret-track',
      active: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ],
};

function offerForm(overrides: Partial<OfferFormValues> = {}): OfferFormValues {
  return {
    ...emptyOfferFormValues(),
    commercialBasis: 'EDITORIAL',
    title: 'Free coffee',
    summary: 'A sachet.',
    description: 'One.\n\nTwo.',
    categoryId: 'c1',
    merchantId: 'm1',
    imageLabel: 'coffee',
    imageAlt: 'A sachet',
    eligibility: 'UK',
    availability: 'Now',
    ...overrides,
  };
}

describe('admin catalogue wrappers', () => {
  const fetchMock = vi.fn<(request: Request) => Promise<Response>>();

  beforeEach(() => {
    vi.stubEnv('BACKEND_API_URL', 'http://backend.test');
    vi.stubEnv('BACKEND_INTERNAL_KEY', 'server-key');
    cookieGet.mockReturnValue({ name: 'session', value: 'firebase-session-cookie' });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    cookieGet.mockReset();
  });

  describe('offers', () => {
    it('lists with filters, trimming and capping the search text', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ success: true, data: { offers: [], total_count: 0, limit: 25, offset: 50 } })
      );

      const result = await fetchAdminOffers({
        search: `  ${'x'.repeat(150)}  `,
        status: 'DRAFT',
        categoryId: 'c1',
        offset: 50,
      });

      const request = fetchMock.mock.calls[0][0];
      const url = new URL(request.url);
      expect(url.pathname).toBe('/v1/admin/offers');
      expect(url.searchParams.get('limit')).toBe('25');
      expect(url.searchParams.get('offset')).toBe('50');
      expect(url.searchParams.get('status')).toBe('DRAFT');
      expect(url.searchParams.get('category_id')).toBe('c1');
      expect(url.searchParams.get('search')).toBe('x'.repeat(100));
      expect(request.headers.get('X-Session-Token')).toBe('firebase-session-cookie');
      expect(request.headers.get('X-Internal-Key')).toBe('server-key');
      expect(result.success).toBe(true);
    });

    it('omits empty filters', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ success: true, data: { offers: [], total_count: 0, limit: 25, offset: 0 } })
      );
      await fetchAdminOffers({ search: '   ' });
      const url = new URL(fetchMock.mock.calls[0][0].url);
      expect(url.searchParams.has('search')).toBe(false);
      expect(url.searchParams.has('status')).toBe(false);
      expect(url.searchParams.has('category_id')).toBe(false);
      expect(url.searchParams.has('needs_review')).toBe(false);
    });

    it('asks for the review queue only when told to', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ success: true, data: { offers: [], total_count: 0, limit: 25, offset: 0 } })
      );

      await fetchAdminOffers({ needsReview: true, status: 'DRAFT' });
      await fetchAdminOffers({ needsReview: false });

      const first = new URL(fetchMock.mock.calls[0][0].url);
      expect(first.searchParams.get('needs_review')).toBe('true');
      expect(first.searchParams.get('status')).toBe('DRAFT');
      expect(new URL(fetchMock.mock.calls[1][0].url).searchParams.has('needs_review')).toBe(false);
    });

    it('posts selected offers to the bulk publish route with their reviewed basis choices', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: { items: [] } }));

      await bulkPublishAdminOffers([
        { offer_id: 'o1', review_token: 'token-1', commercial_basis: 'AFFILIATE' },
      ]);

      const request = fetchMock.mock.calls[0][0];
      expect(request.method).toBe('POST');
      expect(new URL(request.url).pathname).toBe('/v1/admin/offers/bulk-publish');
      expect(await request.json()).toEqual({
        items: [{ offer_id: 'o1', review_token: 'token-1', commercial_basis: 'AFFILIATE' }],
      });
      expect(request.headers.get('X-Session-Token')).toBe('firebase-session-cookie');
      expect(request.headers.get('X-Internal-Key')).toBe('server-key');
    });

    it('posts the dismissal to its own route with the review token the admin loaded', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: OFFER_OUT }));

      const result = await dismissAdminOfferSourceChange('o1', 'tok-1', MARKER);

      const sent = fetchMock.mock.calls[0][0];
      expect(sent.method).toBe('POST');
      expect(new URL(sent.url).pathname).toBe('/v1/admin/offers/o1/dismiss-source-change');
      expect(await sent.json()).toEqual({ review_token: 'tok-1', source_changed_at: MARKER });
      expect(sent.headers.get('X-Session-Token')).toBe('firebase-session-cookie');
      expect(result.success).toBe(true);
    });

    it.each(['offer_changed', 'illegal_transition'])(
      'hands the 409 %s code back from a dismissal',
      async (code) => {
        fetchMock.mockResolvedValue(jsonResponse({ success: false, error: 'words', code }, 409));
        const result = await dismissAdminOfferSourceChange('o1', 'old', MARKER);
        expect(result).toMatchObject({ success: false, status: 409, code });
      }
    );

    it.each([
      ['apply', applyAdminOfferPartnerUpdate, '/v1/admin/offers/o1/apply-partner-update'],
      ['dismiss', dismissAdminOfferPartnerUpdate, '/v1/admin/offers/o1/dismiss-partner-update'],
    ] as const)(
      'posts the %s of a retailer update to its own route with the review token and the proposal hash',
      async (_name, call, path) => {
        fetchMock.mockResolvedValue(jsonResponse({ success: true, data: OFFER_OUT }));

        const result = await call('o1', 'tok-1', HASH);

        const sent = fetchMock.mock.calls[0][0];
        expect(sent.method).toBe('POST');
        expect(new URL(sent.url).pathname).toBe(path);
        expect(await sent.json()).toEqual({ review_token: 'tok-1', pending_hash: HASH });
        expect(sent.headers.get('X-Session-Token')).toBe('firebase-session-cookie');
        expect(sent.headers.get('X-Internal-Key')).toBe('server-key');
        expect(result.success).toBe(true);
      }
    );

    it.each([
      [409, 'offer_changed'],
      [409, 'illegal_transition'],
      [403, 'permission_denied'],
      [422, 'invalid_pending_payload'],
      [422, 'destination_not_allowed'],
    ])('hands the %s %s code back from applying a retailer update', async (status, code) => {
      fetchMock.mockResolvedValue(jsonResponse({ success: false, error: 'words', code }, status));

      const result = await applyAdminOfferPartnerUpdate('o1', 'old', HASH);

      expect(result).toMatchObject({ success: false, status, code });
    });

    it('reads one offer by id', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: OFFER_OUT }));
      const result = await fetchAdminOffer('o1');
      expect(new URL(fetchMock.mock.calls[0][0].url).pathname).toBe('/v1/admin/offers/o1');
      expect(result.success && result.data.id).toBe('o1');
    });

    it.each([
      [{ action: 'publish', reviewToken: 'tok-1' }, '/v1/admin/offers/o1/publish'],
      [{ action: 'unpublish' }, '/v1/admin/offers/o1/unpublish'],
      [{ action: 'expire' }, '/v1/admin/offers/o1/expire'],
      [{ action: 'archive' }, '/v1/admin/offers/o1/archive'],
      [{ action: 'verify', reviewToken: 'tok-1' }, '/v1/admin/offers/o1/verify'],
    ] as const)('posts %j to its own route', async (request, path) => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: OFFER_OUT }));
      await runAdminOfferAction('o1', request);
      const sent = fetchMock.mock.calls[0][0];
      expect(sent.method).toBe('POST');
      expect(new URL(sent.url).pathname).toBe(path);
    });

    it.each(['publish', 'verify'] as const)(
      'sends the review token the admin loaded with %s (and no note: the UI does not use it)',
      async (action) => {
        fetchMock.mockResolvedValue(jsonResponse({ success: true, data: OFFER_OUT }));
        await runAdminOfferAction('o1', { action, reviewToken: 'tok-1' });
        expect(await fetchMock.mock.calls[0][0].json()).toEqual({ review_token: 'tok-1' });
      }
    );

    it('sends the commercial basis the editor confirmed with publish, only when there is one', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: OFFER_OUT }));
      await runAdminOfferAction('o1', {
        action: 'publish',
        reviewToken: 'tok-1',
        commercialBasis: 'SPONSORED',
      });
      expect(await fetchMock.mock.calls[0][0].json()).toEqual({
        review_token: 'tok-1',
        commercial_basis: 'SPONSORED',
      });
    });

    it.each(['unpublish', 'expire', 'archive'] as const)(
      'sends no body with %s: taking an offer off the site needs no review token',
      async (action) => {
        fetchMock.mockResolvedValue(jsonResponse({ success: true, data: OFFER_OUT }));
        await runAdminOfferAction('o1', { action });
        expect(await fetchMock.mock.calls[0][0].text()).toBe('');
      }
    );

    it('hands the 409 offer_changed code back so the action can show its curated message', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ success: false, error: 'backend words', code: 'offer_changed' }, 409)
      );
      const result = await runAdminOfferAction('o1', { action: 'publish', reviewToken: 'old' });
      expect(result).toMatchObject({ success: false, status: 409, code: 'offer_changed' });
    });

    it('counts offers per status from the list totals, summing the total, without inventing numbers', async () => {
      const totals: Record<string, number> = {
        DRAFT: 3,
        PUBLISHED: 4,
        EXPIRED: 2,
        ARCHIVED: 1,
        queue: 5,
      };
      fetchMock.mockImplementation(async (request) => {
        const params = new URL(request.url).searchParams;
        const key = params.get('needs_review') === 'true' ? 'queue' : (params.get('status') ?? '');
        expect(key).not.toBe('');
        return jsonResponse({
          success: true,
          data: { offers: [], total_count: totals[key], limit: 1, offset: 0 },
        });
      });

      const result = await fetchOfferStatusCounts();

      // The queue overlaps the statuses (an imported draft is in both), so it is never added to the total.
      expect(result).toEqual({
        success: true,
        data: { TOTAL: 10, DRAFT: 3, PUBLISHED: 4, EXPIRED: 2, ARCHIVED: 1, NEEDS_REVIEW: 5 },
      });
      expect(fetchMock).toHaveBeenCalledTimes(5);
      const queueCalls = fetchMock.mock.calls.filter(
        ([request]) => new URL(request.url).searchParams.get('needs_review') === 'true'
      );
      expect(queueCalls).toHaveLength(1);
      expect(new URL(queueCalls[0][0].url).searchParams.get('limit')).toBe('1');
    });

    it('fails the whole count read when the review queue count fails', async () => {
      fetchMock.mockImplementation(async (request) =>
        new URL(request.url).searchParams.get('needs_review') === 'true'
          ? jsonResponse({ success: false, error: 'x' }, 500)
          : jsonResponse({
              success: true,
              data: { offers: [], total_count: 1, limit: 1, offset: 0 },
            })
      );
      const result = await fetchOfferStatusCounts();
      expect(result.success).toBe(false);
    });

    it('fails the whole count read when one call fails', async () => {
      fetchMock.mockImplementation(async (request) =>
        new URL(request.url).searchParams.get('status') === 'EXPIRED'
          ? jsonResponse({ success: false, error: 'x' }, 500)
          : jsonResponse({
              success: true,
              data: { offers: [], total_count: 1, limit: 1, offset: 0 },
            })
      );
      const result = await fetchOfferStatusCounts();
      expect(result.success).toBe(false);
    });

    it('maps rows and details to camelCase views, without tracking ids', () => {
      expect(toOfferRow({ ...OFFER_SUMMARY, status: 'PUBLISHED' } as never)).toMatchObject({
        id: 'o1',
        categoryId: 'c1',
        lastVerifiedAt: '2026-01-02T00:00:00Z',
        status: 'PUBLISHED',
      });
      const detail = toOfferDetail(OFFER_OUT as never);
      expect(detail.reviewToken).toBe('a1b2c3-review-token');
      expect('reviewToken' in toOfferRow(OFFER_SUMMARY as never)).toBe(false);
      expect(detail.steps).toEqual([
        { title: 'Go', detail: 'Click' },
        { title: '', detail: '' },
      ]);
      expect(detail.links).toEqual([
        { id: 'l1', provider: 'awin', destinationUrl: 'https://example.com/go', active: true },
      ]);
      expect(JSON.stringify(detail)).not.toContain('secret-track');
    });

    it('maps the import fields of a row, null for an offer made by hand', () => {
      expect(toOfferRow(OFFER_SUMMARY as never)).toMatchObject({
        importProvider: null,
        sourceChangedAt: null,
      });
      expect(
        toOfferRow({
          ...OFFER_SUMMARY,
          import_provider: 'awin',
          source_changed_at: '2026-02-05T00:00:00Z',
        } as never)
      ).toMatchObject({ importProvider: 'awin', sourceChangedAt: '2026-02-05T00:00:00Z' });
    });

    it('maps the provenance of an imported offer, and null for one made by hand', () => {
      expect(toOfferDetail(OFFER_OUT as never).provenance).toBeNull();
      expect(
        toOfferDetail({
          ...OFFER_OUT,
          import_provider: 'awin',
          source_changed_at: PROVENANCE.source_changed_at,
          provenance: PROVENANCE,
        } as never).provenance
      ).toEqual({
        provider: 'awin',
        externalId: '1001',
        appliedAt: '2026-02-01T00:00:00Z',
        sourceChangedAt: '2026-02-05T00:00:00Z',
      });
    });

    it('maps the retailer submission of a partner offer, with and without a waiting update', () => {
      const partner = {
        ref: 'sku-1',
        merchant_id: 'm1',
        merchant_name: 'Acme Ltd',
        submitted_at: '2026-02-01T09:00:00Z',
        pending: null,
      };
      const pending = {
        hash: HASH,
        submitted_at: '2026-02-05T09:00:00Z',
        payload: { title: 'Retailer title', steps: [] },
      };

      expect(
        toOfferDetail({ ...OFFER_OUT, partner_submission: partner } as never).partnerSubmission
      ).toEqual({
        ref: 'sku-1',
        merchantId: 'm1',
        merchantName: 'Acme Ltd',
        submittedAt: '2026-02-01T09:00:00Z',
        pending: null,
      });
      expect(
        toOfferDetail({ ...OFFER_OUT, partner_submission: { ...partner, pending } } as never)
          .partnerSubmission?.pending
      ).toEqual({
        hash: HASH,
        submittedAt: '2026-02-05T09:00:00Z',
        payload: { title: 'Retailer title', steps: [] },
      });
      expect(toOfferDetail(OFFER_OUT as never).partnerSubmission).toBeNull();
    });

    it('maps whether the basis is only a placeholder, and treats an absent flag as no', () => {
      expect(
        toOfferDetail({ ...OFFER_OUT, basis_is_placeholder: true } as never).basisIsPlaceholder
      ).toBe(true);
      expect(
        toOfferDetail({ ...OFFER_OUT, basis_is_placeholder: false } as never).basisIsPlaceholder
      ).toBe(false);
      expect(toOfferDetail(OFFER_OUT as never).basisIsPlaceholder).toBe(false);
    });

    it('keeps an unknown status as UNKNOWN instead of guessing a draft', () => {
      expect(toOfferRow({ ...OFFER_SUMMARY, status: 'SOMETHING_NEW' } as never).status).toBe(
        'UNKNOWN'
      );
    });
  });

  describe('commercial basis', () => {
    it('carries the basis on a list row and on the offer detail', () => {
      const row = toOfferRow({ ...OFFER_SUMMARY, commercial_basis: 'SPONSORED' } as never);
      expect(row.commercialBasis).toBe('SPONSORED');
      expect(
        toOfferDetail({ ...OFFER_OUT, commercial_basis: 'AFFILIATE' } as never).commercialBasis
      ).toBe('AFFILIATE');
    });

    it('says whether publishing needs the basis confirmation, as the API worked it out', () => {
      expect(toOfferDetail(OFFER_OUT as never).needsBasisConfirmation).toBe(true);
      expect(
        toOfferDetail({ ...OFFER_OUT, needs_basis_confirmation: false } as never)
          .needsBasisConfirmation
      ).toBe(false);
    });

    it('sends the review token of the shown version with an update, and none when there is none', () => {
      const values = offerForm();
      expect(toUpdateOfferBody(values, 'tok-1').review_token).toBe('tok-1');
      expect('review_token' in toUpdateOfferBody(values)).toBe(false);
      expect('review_token' in toCreateOfferBody(values)).toBe(false);
    });

    it('sends the basis on create and on update', () => {
      const values = offerForm({ commercialBasis: 'SPONSORED' });
      expect(toCreateOfferBody(values).commercial_basis).toBe('SPONSORED');
      expect(toUpdateOfferBody(values).commercial_basis).toBe('SPONSORED');
    });

    it('leaves an unchosen basis out of an update only when told it may be, never out of a create', () => {
      const unchosen = offerForm({ commercialBasis: '' });

      const body = toUpdateOfferBody(unchosen, 'tok-1', { basisOptional: true });

      expect('commercial_basis' in body).toBe(false);
      expect(body.review_token).toBe('tok-1');
      expect(() => toCreateOfferBody(unchosen)).toThrow('commercial basis was not chosen');
      expect(
        toUpdateOfferBody(offerForm({ commercialBasis: 'AFFILIATE' }), undefined, {
          basisOptional: true,
        }).commercial_basis
      ).toBe('AFFILIATE');
    });

    it('refuses to build a body for a form that skipped validation and has no basis', () => {
      const unvalidated = offerForm({ commercialBasis: '' });
      expect(() => toCreateOfferBody(unvalidated)).toThrow('commercial basis was not chosen');
      expect(() => toUpdateOfferBody(unvalidated)).toThrow('commercial basis was not chosen');
    });
  });

  describe('offer request bodies', () => {
    it('builds a create body in snake_case with nulls for blank optional fields', () => {
      const body = toCreateOfferBody(offerForm());
      expect(body).toMatchObject({
        title: 'Free coffee',
        description: ['One.', 'Two.'],
        category_id: 'c1',
        merchant_id: 'm1',
        offer_type: 'FREE_SAMPLE',
        postage_kind: 'FREE',
        postage_amount_minor: null,
        postage_currency: null,
        source_url: null,
        start_at: null,
        end_at: null,
        freshness: null,
        publisher_notes: null,
        subscription_terms: null,
        steps: [],
      });
      expect('slug' in body).toBe(false);
    });

    it('sends the slug on create only when typed, and never on update', () => {
      const values = offerForm({ slug: 'my-slug' });
      expect(toCreateOfferBody(values).slug).toBe('my-slug');
      expect('slug' in toUpdateOfferBody(values)).toBe(false);
    });

    it('prices postage in minor units and GBP, and clears it for other kinds', () => {
      expect(
        toCreateOfferBody(offerForm({ postageKind: 'COST', postageAmount: '2.99' }))
      ).toMatchObject({
        postage_kind: 'COST',
        postage_amount_minor: 299,
        postage_currency: 'GBP',
      });
      expect(
        toUpdateOfferBody(offerForm({ postageKind: 'CHECK_TERMS', postageAmount: '2.99' }))
      ).toMatchObject({
        postage_amount_minor: null,
        postage_currency: null,
      });
    });

    it('turns local date-times into UTC timestamps and trims steps to title and detail', () => {
      const body = toUpdateOfferBody(
        offerForm({
          startAt: '2026-03-01T09:30',
          endAt: '2026-03-02T10:00',
          freshness: 'POPULAR',
          sourceUrl: 'https://example.com/x',
          steps: [{ title: 'Go', detail: 'Click' }],
        })
      );
      expect(body).toMatchObject({
        start_at: '2026-03-01T09:30:00Z',
        end_at: '2026-03-02T10:00:00Z',
        freshness: 'POPULAR',
        source_url: 'https://example.com/x',
        steps: [{ title: 'Go', detail: 'Click' }],
      });
    });
  });

  describe('categories', () => {
    const values: CategoryFormValues = {
      ...emptyCategoryFormValues(),
      name: 'Beauty',
      shortName: 'Beauty',
      description: 'Skincare.',
      intro: 'Try it.',
      sortOrder: '3',
    };

    it('builds create and update bodies', () => {
      expect(toCreateCategoryBody({ ...values, slug: 'beauty' })).toEqual({
        name: 'Beauty',
        slug: 'beauty',
        short_name: 'Beauty',
        description: 'Skincare.',
        intro: 'Try it.',
        tint: 'blush',
        sort_order: 3,
        enabled: true,
      });
      expect('slug' in toCreateCategoryBody(values)).toBe(false);
      const update = toUpdateCategoryBody({ ...values, slug: 'ignored', enabled: false });
      expect(update).toEqual({
        name: 'Beauty',
        short_name: 'Beauty',
        description: 'Skincare.',
        intro: 'Try it.',
        tint: 'blush',
        sort_order: 3,
      });
    });

    it('enables and disables through their own routes', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: {} }));
      await setAdminCategoryEnabled('c1', true);
      await setAdminCategoryEnabled('c1', false);
      expect(new URL(fetchMock.mock.calls[0][0].url).pathname).toBe(
        '/v1/admin/categories/c1/enable'
      );
      expect(new URL(fetchMock.mock.calls[1][0].url).pathname).toBe(
        '/v1/admin/categories/c1/disable'
      );
    });

    it('maps a category to a view', () => {
      expect(
        toCategoryView({
          id: 'c1',
          name: 'Beauty',
          slug: 'beauty',
          short_name: 'B',
          description: 'd',
          intro: 'i',
          tint: 'blush',
          sort_order: 1,
          enabled: false,
          created_at: 'x',
          updated_at: 'y',
        })
      ).toMatchObject({ id: 'c1', shortName: 'B', sortOrder: 1, enabled: false, updatedAt: 'y' });
    });
  });

  describe('merchants', () => {
    const values: MerchantFormValues = { ...emptyMerchantFormValues(), name: 'Acme' };

    it('builds create and update bodies, clearing blank URLs with null', () => {
      expect(toCreateMerchantBody(values)).toEqual({
        name: 'Acme',
        website: null,
        logo_url: null,
        active: true,
      });
      expect(toCreateMerchantBody({ ...values, slug: 'acme' }).slug).toBe('acme');
      expect(
        toUpdateMerchantBody({ ...values, website: 'https://acme.example', active: false })
      ).toEqual({ name: 'Acme', website: 'https://acme.example', logo_url: null });
    });

    it('activates and deactivates through their own routes', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: {} }));
      await setAdminMerchantActive('m1', true);
      await setAdminMerchantActive('m1', false);
      expect(new URL(fetchMock.mock.calls[0][0].url).pathname).toBe(
        '/v1/admin/merchants/m1/activate'
      );
      expect(new URL(fetchMock.mock.calls[1][0].url).pathname).toBe(
        '/v1/admin/merchants/m1/deactivate'
      );
    });

    it('maps a merchant to a view', () => {
      expect(
        toMerchantView({
          id: 'm1',
          name: 'Acme',
          slug: 'acme',
          website: null,
          logo_url: null,
          active: true,
          created_at: 'x',
          updated_at: 'y',
        })
      ).toEqual({
        id: 'm1',
        name: 'Acme',
        slug: 'acme',
        website: null,
        logoUrl: null,
        active: true,
        updatedAt: 'y',
      });
    });
  });

  describe('products', () => {
    it('posts selected products to the bulk publish route with their reviewed tokens', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ success: true, data: { items: [] } }));

      await bulkPublishAdminProducts([{ product_id: 'p1', review_token: 'a'.repeat(64) }]);

      const request = fetchMock.mock.calls[0][0];
      expect(request.method).toBe('POST');
      expect(new URL(request.url).pathname).toBe('/v1/admin/products/bulk-publish');
      expect(await request.json()).toEqual({
        items: [{ product_id: 'p1', review_token: 'a'.repeat(64) }],
      });
      expect(request.headers.get('X-Session-Token')).toBe('firebase-session-cookie');
      expect(request.headers.get('X-Internal-Key')).toBe('server-key');
    });
  });
});
