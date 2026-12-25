'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  bulkPublishProductsAction,
  type BulkProductPublishItemResult,
} from '@/app/actions/admin/product-actions';
import type { ApiAdminProduct } from '@/lib/api/admin-products';
import { ProductReviewCard } from './product-review-card';

export type ProductCategoryOption = { id: string; name: string };

export function ProductsReviewList({
  products,
  categoryOptions = [],
}: {
  products: ApiAdminProduct[];
  categoryOptions?: ProductCategoryOption[];
}) {
  const router = useRouter();
  const [selectedTokens, setSelectedTokens] = useState<Record<string, string>>({});
  const [dirtyTokens, setDirtyTokens] = useState<Record<string, string>>({});
  const [results, setResults] = useState<BulkProductPublishItemResult[] | null>(null);
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();
  const draftProducts = products.filter((product) => product.status === 'DRAFT');
  const dirtyProductIds = new Set(
    products
      .filter((product) => dirtyTokens[product.id] === product.review_token)
      .map((product) => product.id)
  );
  const eligibleDrafts = draftProducts.filter(
    (product) => !product.category_review_required && !dirtyProductIds.has(product.id)
  );
  const selectedProducts = eligibleDrafts.filter(
    (product) => selectedTokens[product.id] === product.review_token
  );
  const allSelected =
    eligibleDrafts.length > 0 && selectedProducts.length === eligibleDrafts.length;

  function updateSelection(productId: string, reviewToken: string, selected: boolean) {
    setSelectedTokens((current) => {
      if (selected) return { ...current, [productId]: reviewToken };
      if (current[productId] !== reviewToken) return current;
      const next = { ...current };
      delete next[productId];
      return next;
    });
    setResults(null);
    setMessage('');
  }

  function togglePageSelection() {
    setSelectedTokens(
      allSelected
        ? {}
        : Object.fromEntries(eligibleDrafts.map((product) => [product.id, product.review_token]))
    );
    setResults(null);
    setMessage('');
  }

  function updateDirtyState(productId: string, reviewToken: string, dirty: boolean) {
    setDirtyTokens((current) => {
      if (dirty) return { ...current, [productId]: reviewToken };
      if (current[productId] !== reviewToken) return current;
      const next = { ...current };
      delete next[productId];
      return next;
    });
    if (dirty) {
      setSelectedTokens((current) => {
        if (current[productId] !== reviewToken) return current;
        const next = { ...current };
        delete next[productId];
        return next;
      });
    }
  }

  function publishSelected() {
    setMessage('');
    startTransition(async () => {
      const result = await bulkPublishProductsAction(
        selectedProducts.map((product) => ({
          productId: product.id,
          reviewToken: product.review_token,
        }))
      );
      if (!result.success) {
        setMessage(result.error);
        return;
      }
      setResults(result.data.items);
      setSelectedTokens({});
      if (result.data.items.some((item) => item.success)) router.refresh();
    });
  }

  return (
    <>
      {draftProducts.length > 0 ? (
        <div
          className="mb-4 flex flex-wrap items-center gap-3"
          role="group"
          aria-label="Bulk product publishing"
        >
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium"
            disabled={pending || eligibleDrafts.length === 0}
            onClick={togglePageSelection}
          >
            {allSelected ? 'Clear page selection' : 'Select all saved draft products on this page'}
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground"
            disabled={pending || selectedProducts.length === 0}
            onClick={publishSelected}
          >
            Check source URLs and publish selected products
          </button>
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {selectedProducts.length} selected
          </span>
          {selectedProducts.length > 0 ? (
            <p className="basis-full text-sm text-muted-foreground">
              Source URLs are checked before publish; Awin tracking links are never opened.
            </p>
          ) : null}
          {dirtyProductIds.size > 0 ? (
            <span className="text-sm text-muted-foreground">
              Save edits before bulk publishing those products.
            </span>
          ) : null}
        </div>
      ) : null}
      {message ? (
        <p role="alert" className="mb-4 text-sm">
          {message}
        </p>
      ) : null}
      {results ? (
        <ul className="mb-4 grid gap-1" aria-live="polite">
          {results.map((result) => {
            const title =
              products.find((product) => product.id === result.productId)?.title ??
              result.productId;
            return (
              <li
                key={result.productId}
                role={result.success ? 'status' : 'alert'}
                className="text-sm"
              >
                {result.success ? `${title} published.` : `${title}: ${result.error}`}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="grid gap-5">
        {products.map((product) => (
          <ProductReviewCard
            key={`${product.id}:${product.review_token}`}
            product={product}
            categoryOptions={categoryOptions}
            selected={selectedTokens[product.id] === product.review_token}
            onSelectionChange={updateSelection}
            onDirtyChange={updateDirtyState}
            selectionDisabled={pending}
            bulkPublishPending={pending}
          />
        ))}
      </div>
    </>
  );
}
