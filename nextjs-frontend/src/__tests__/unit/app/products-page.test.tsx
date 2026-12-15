import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetchProducts: vi.fn() }));
vi.mock('@/lib/api/products', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/api/products')>('@/lib/api/products');
  return { ...actual, fetchProducts: mocks.fetchProducts };
});

import ProductsPage from '@/app/(public)/products/page';
import type { ApiProduct } from '@/lib/api/products';

const products: ApiProduct[] = [
  {
    id: 'public-product-1',
    locale: 'en_GB',
    product_id: 'merchant-duplicate',
    title: 'First product',
    description: null,
    brand: 'Brand',
    price_minor: 1000,
    currency: 'GBP',
    availability: 'IN_STOCK',
    image_url: null,
    earns_commission: true,
  },
  {
    id: 'public-product-2',
    locale: 'en_GB',
    product_id: 'merchant-duplicate',
    title: 'Second product',
    description: null,
    brand: 'Brand',
    price_minor: 2000,
    currency: 'GBP',
    availability: 'IN_STOCK',
    image_url: null,
    earns_commission: true,
  },
];

function listItemKeys(node: ReactNode): string[] {
  if (Array.isArray(node)) return node.flatMap(listItemKeys);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  return node.type === 'li' ? [String(node.key)] : listItemKeys(node.props.children);
}

beforeEach(() => mocks.fetchProducts.mockReset());

describe('products page', () => {
  it('uses the public record ID as the card key when source product IDs collide', async () => {
    mocks.fetchProducts.mockResolvedValue({
      items: products,
      total: 2,
      limit: 24,
      offset: 0,
    });

    const page = await ProductsPage({ searchParams: Promise.resolve({}) });

    expect(listItemKeys(page as ReactNode)).toEqual(['public-product-1', 'public-product-2']);
  });

  it('does not offer pagination beyond the backend offset boundary', async () => {
    mocks.fetchProducts.mockResolvedValue({
      items: [products[0]],
      total: 20_000,
      limit: 24,
      offset: 9_984,
    });

    const page = await ProductsPage({
      searchParams: Promise.resolve({ page: '417' }),
    });
    render(page as ReactElement);

    expect(screen.getByText('Page 417')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Next' })).not.toBeInTheDocument();
  });
});
