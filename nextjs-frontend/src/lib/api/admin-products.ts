import 'server-only';

import { callBackend, type ApiResult } from './server';
import {
  adminBulkPublishProducts,
  adminArchiveProduct,
  adminDismissProductSourceChange,
  adminListProducts,
  adminPublishProduct,
  adminUpdateProduct,
  type ProductAdminData,
  type BulkPublishProductsRequest,
  type ProductsAdminPage,
  type ProductTransitionRequest,
  type UpdateProductRequest,
} from './generated';

export type { ProductAdminData as ApiAdminProduct } from './generated';

export const ADMIN_PRODUCTS_PAGE_SIZE = 20;

export interface AdminProductListParams {
  limit?: number;
  offset?: number;
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  q?: string;
}

const withSession = { withSession: true } as const;

export function fetchAdminProducts(
  params: AdminProductListParams = {}
): Promise<ApiResult<ProductsAdminPage>> {
  return callBackend(
    (client) =>
      adminListProducts({
        client,
        query: {
          limit: params.limit ?? ADMIN_PRODUCTS_PAGE_SIZE,
          offset: params.offset ?? 0,
          ...(params.status ? { status: params.status } : {}),
          ...(params.q ? { q: params.q } : {}),
        },
        signal: AbortSignal.timeout(5_000),
      }),
    withSession
  );
}

export function updateAdminProduct(
  productId: string,
  body: UpdateProductRequest
): Promise<ApiResult<ProductAdminData>> {
  return callBackend(
    (client) =>
      adminUpdateProduct({
        client,
        path: { product_id: productId },
        body,
        signal: AbortSignal.timeout(5_000),
      }),
    withSession
  );
}

function transition(
  operation: typeof adminPublishProduct,
  productId: string,
  body: ProductTransitionRequest
): Promise<ApiResult<ProductAdminData>> {
  return callBackend(
    (client) =>
      operation({
        client,
        path: { product_id: productId },
        body,
        signal: AbortSignal.timeout(5_000),
      }),
    withSession
  );
}

export function publishAdminProduct(
  productId: string,
  body: ProductTransitionRequest
): Promise<ApiResult<ProductAdminData>> {
  return transition(adminPublishProduct, productId, body);
}

export function bulkPublishAdminProducts(items: BulkPublishProductsRequest['items']) {
  return callBackend(
    (client) => adminBulkPublishProducts({ client, body: { items } }),
    withSession
  );
}

export function archiveAdminProduct(
  productId: string,
  body: ProductTransitionRequest
): Promise<ApiResult<ProductAdminData>> {
  return transition(adminArchiveProduct, productId, body);
}

export function dismissAdminProductSourceChange(
  productId: string,
  body: ProductTransitionRequest
): Promise<ApiResult<ProductAdminData>> {
  return transition(adminDismissProductSourceChange, productId, body);
}
