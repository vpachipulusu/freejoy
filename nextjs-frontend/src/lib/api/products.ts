import 'server-only';

import { unstable_cache } from 'next/cache';
import { CatalogueUnavailableError } from '@/lib/catalogue/errors';
import { logger } from '@/lib/logger';
import { callBackend, type ApiResult } from './server';
import {
  listProducts,
  productDestination,
  type ProductDestinationData,
  type ProductListData,
} from './generated';

export type { ProductData as ApiProduct } from './generated';

export const PRODUCT_PAGE_SIZE = 24;
export const PRODUCT_CACHE_TAG = 'catalogue';
export const PRODUCT_CACHE_SECONDS = 60;

export interface ProductListParams {
  limit?: number;
  offset?: number;
}

async function loadProducts(params: Required<ProductListParams>): Promise<ProductListData> {
  const result = await callBackend(
    (client) => listProducts({ client, query: params, signal: AbortSignal.timeout(3_000) }),
    { withSession: false, shared: true }
  );
  if (!result.success) {
    logger.warn('Product catalogue read failed', {
      operation: 'list_products',
      status: result.status,
      error: result.error,
    });
    throw new CatalogueUnavailableError();
  }
  return result.data;
}

const cachedProducts = unstable_cache(loadProducts, ['catalogue', 'products'], {
  tags: [PRODUCT_CACHE_TAG],
  revalidate: PRODUCT_CACHE_SECONDS,
});

export function fetchProducts(params: ProductListParams = {}): Promise<ProductListData> {
  return cachedProducts({
    limit: params.limit ?? PRODUCT_PAGE_SIZE,
    offset: params.offset ?? 0,
  });
}

export function fetchProductDestination(
  productId: string
): Promise<ApiResult<ProductDestinationData>> {
  return callBackend(
    (client) =>
      productDestination({
        client,
        path: { product_id: productId },
        signal: AbortSignal.timeout(3_000),
      }),
    { withSession: false, shared: true }
  );
}
