'use server';

import { z } from 'zod';
import { revalidateCatalogue } from '@/lib/catalogue/revalidate';
import {
  bulkPublishItemErrorMessage,
  catalogueErrorMessage,
} from '@/lib/api/admin-catalogue-errors';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { asAdmin } from '@/lib/api/admin-catalogue-action';
import {
  bulkPublishAdminProducts,
  archiveAdminProduct,
  dismissAdminProductSourceChange,
  publishAdminProduct,
  updateAdminProduct,
} from '@/lib/api/admin-products';

const transitionSchema = z.object({
  review_token: z.string().regex(/^[0-9a-f]{64}$/),
});
const bulkTransitionSchema = z
  .array(
    z.object({
      productId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      reviewToken: transitionSchema.shape.review_token,
    })
  )
  .min(1)
  .max(20)
  .refine((items) => new Set(items.map((item) => item.productId)).size === items.length);

const editSchema = transitionSchema.extend({
  title: z.string().trim().min(1).max(150),
  description: z.string().max(5000).nullable(),
  brand: z.string().max(500).nullable(),
  category_id: z.string().trim().min(1).max(128).optional(),
});

export type ProductActionResult = { success: true; data: null } | { success: false; error: string };
export type BulkProductPublishItemResult =
  | { productId: string; success: true }
  | { productId: string; success: false; error: string };
export type BulkProductPublishResult = { items: BulkProductPublishItemResult[] };

function failure(
  result: Parameters<typeof catalogueErrorMessage>[0],
  fallback: string,
  operation: string
): ProductActionResult {
  logCatalogueFailure(operation, result);
  return { success: false, error: catalogueErrorMessage(result, fallback) };
}

export async function updateProductAction(
  productId: string,
  input: unknown
): Promise<ProductActionResult> {
  return asAdmin(async () => {
    const parsed = editSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: 'Check the title, description and brand, then try again.' };
    }

    const result = await updateAdminProduct(productId, parsed.data);
    if (!result.success) {
      return failure(result, 'The product could not be saved.', 'Admin product update failed');
    }
    revalidateCatalogue(['/products', '/admin/products']);
    return { success: true, data: null };
  });
}

async function transitionProduct(
  productId: string,
  input: unknown,
  action: typeof publishAdminProduct,
  fallback: string,
  operation: string
): Promise<ProductActionResult> {
  return asAdmin(async () => {
    const parsed = transitionSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: 'This product needs to be reloaded before review.' };
    }

    const result = await action(productId, parsed.data);
    if (!result.success) return failure(result, fallback, operation);
    revalidateCatalogue(['/products', '/admin/products']);
    return { success: true, data: null };
  });
}

export async function publishProductAction(
  productId: string,
  input: unknown
): Promise<ProductActionResult> {
  return transitionProduct(
    productId,
    input,
    publishAdminProduct,
    'The product could not be published.',
    'Admin product publish failed'
  );
}

export async function bulkPublishProductsAction(
  input: unknown
): Promise<{ success: true; data: BulkProductPublishResult } | { success: false; error: string }> {
  return asAdmin(async () => {
    const parsed = bulkTransitionSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: 'Select valid draft products, then try again.' };
    }

    const result = await bulkPublishAdminProducts(
      parsed.data.map(({ productId, reviewToken }) => ({
        product_id: productId,
        review_token: reviewToken,
      }))
    );
    if (!result.success) {
      logCatalogueFailure('Admin bulk product publish failed', result);
      return {
        success: false,
        error: catalogueErrorMessage(result, 'The selected products could not be published.'),
      };
    }

    const items: BulkProductPublishItemResult[] = result.data.items.map((item) =>
      item.success
        ? { productId: item.product_id, success: true }
        : {
            productId: item.product_id,
            success: false,
            error: bulkPublishItemErrorMessage(
              item,
              'The product could not be published.',
              'product'
            ),
          }
    );
    if (items.some((item) => item.success)) {
      revalidateCatalogue(['/products', '/admin/products']);
    }
    return { success: true, data: { items } };
  });
}

export async function archiveProductAction(
  productId: string,
  input: unknown
): Promise<ProductActionResult> {
  return transitionProduct(
    productId,
    input,
    archiveAdminProduct,
    'The product could not be archived.',
    'Admin product archive failed'
  );
}

export async function dismissProductSourceChangeAction(
  productId: string,
  input: unknown
): Promise<ProductActionResult> {
  return transitionProduct(
    productId,
    input,
    dismissAdminProductSourceChange,
    'The source change could not be dismissed.',
    'Admin product source-change dismissal failed'
  );
}
