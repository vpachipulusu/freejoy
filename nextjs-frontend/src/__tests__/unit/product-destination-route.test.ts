import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProductDestination } from '@/lib/api/products';
import { GET } from '@/app/go/products/[productId]/route';

vi.mock('@/lib/api/products', () => ({
  fetchProductDestination: vi.fn(),
}));

const lookup = vi.mocked(fetchProductDestination);

function request(id: string) {
  return new NextRequest(`https://freejoy.example/go/products/${id}`);
}

describe('GET /go/products/[productId]', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('redirects only to the backend-verified AWIN host without caching or referrer', async () => {
    lookup.mockResolvedValue({
      success: true,
      data: { destination_url: 'https://www.awin1.com/cread.php?awinmid=123' },
    });

    const response = await GET(request('product-1'), {
      params: Promise.resolve({ productId: 'product-1' }),
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://www.awin1.com/cread.php?awinmid=123'
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('rejects a destination outside the AWIN host allowlist', async () => {
    lookup.mockResolvedValue({
      success: true,
      data: { destination_url: 'https://attacker.example/redirect' },
    });

    const response = await GET(request('product-1'), {
      params: Promise.resolve({ productId: 'product-1' }),
    });

    expect(response.status).toBe(502);
    expect(response.headers.get('location')).toBeNull();
  });

  it('rejects malformed identifiers before making a backend request', async () => {
    const response = await GET(request('%2F%2Fattacker.example'), {
      params: Promise.resolve({ productId: '../attacker.example' }),
    });

    expect(response.status).toBe(404);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('does not redirect to a request-controlled host when the backend lookup fails', async () => {
    lookup.mockResolvedValue({
      success: false,
      status: 503,
      error: 'Backend unavailable',
    });

    const response = await GET(request('product-1'), {
      params: Promise.resolve({ productId: 'product-1' }),
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('location')).toBeNull();
  });
});
