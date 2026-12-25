'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { ApiAdminProduct } from '@/lib/api/admin-products';
import {
  archiveProductAction,
  dismissProductSourceChangeAction,
  publishProductAction,
  updateProductAction,
  type ProductActionResult,
} from '@/app/actions/admin/product-actions';
import type { ProductCategoryOption } from './products-review-list';

function statusLabel(status: ApiAdminProduct['status']): string {
  switch (status) {
    case 'DRAFT':
      return 'Draft';
    case 'PUBLISHED':
      return 'Published';
    case 'ARCHIVED':
      return 'Archived';
  }
}

export function ProductReviewCard({
  product,
  categoryOptions,
  selected = false,
  onSelectionChange,
  onDirtyChange,
  selectionDisabled = false,
  bulkPublishPending = false,
}: {
  product: ApiAdminProduct;
  categoryOptions: ProductCategoryOption[];
  selected?: boolean;
  onSelectionChange?: (productId: string, reviewToken: string, selected: boolean) => void;
  onDirtyChange?: (productId: string, reviewToken: string, dirty: boolean) => void;
  selectionDisabled?: boolean;
  bulkPublishPending?: boolean;
}) {
  const router = useRouter();
  const titleId = useId();
  const descriptionId = useId();
  const brandId = useId();
  const [title, setTitle] = useState(product.title);
  const [description, setDescription] = useState(product.description ?? '');
  const [brand, setBrand] = useState(product.brand ?? '');
  const [categoryId, setCategoryId] = useState(product.category_id);
  const [savedValues, setSavedValues] = useState({
    title: product.title,
    description: product.description ?? '',
    brand: product.brand ?? '',
    categoryId: product.category_id,
  });
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();
  const isDirty =
    title !== savedValues.title ||
    description !== savedValues.description ||
    brand !== savedValues.brand ||
    categoryId !== savedValues.categoryId;

  function reportDirty(changes: Partial<typeof savedValues>) {
    const next = {
      title: changes.title ?? title,
      description: changes.description ?? description,
      brand: changes.brand ?? brand,
      categoryId: changes.categoryId ?? categoryId,
    };
    onDirtyChange?.(
      product.id,
      product.review_token,
      next.title !== savedValues.title ||
        next.description !== savedValues.description ||
        next.brand !== savedValues.brand ||
        next.categoryId !== savedValues.categoryId
    );
  }

  function run(
    action: () => Promise<ProductActionResult>,
    successMessage: string,
    onSuccess?: () => void
  ) {
    setMessage('');
    startTransition(async () => {
      const result = await action();
      if (!result.success) {
        setMessage(result.error);
        if (result.error.toLowerCase().includes('reload')) router.refresh();
        return;
      }
      setMessage(successMessage);
      onSuccess?.();
      router.refresh();
    });
  }

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run(
      () =>
        updateProductAction(product.id, {
          review_token: product.review_token,
          title,
          description: description || null,
          brand: brand || null,
          ...(categoryId !== savedValues.categoryId ? { category_id: categoryId } : {}),
        }),
      'Product changes saved.',
      () => {
        setSavedValues({ title, description, brand, categoryId });
        onDirtyChange?.(product.id, product.review_token, false);
      }
    );
  }

  const transitionInput = { review_token: product.review_token };
  const canEdit = product.status !== 'ARCHIVED';
  const controlsDisabled = pending || bulkPublishPending;

  return (
    <article className="focus-proxy rounded-card border bg-card p-5">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {onSelectionChange ? (
            <label className="inline-flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                aria-label={`Select ${product.title}`}
                checked={selected}
                disabled={
                  controlsDisabled ||
                  selectionDisabled ||
                  product.status !== 'DRAFT' ||
                  product.category_review_required ||
                  isDirty
                }
                onChange={(event) =>
                  onSelectionChange(product.id, product.review_token, event.target.checked)
                }
              />
              <span className="sr-only">Select {product.title}</span>
            </label>
          ) : null}
          <div>
            <h2 className="text-xl font-semibold">{product.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {product.locale} · product {product.product_id} · {statusLabel(product.status)}
            </p>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {product.price_minor !== null && product.currency
            ? new Intl.NumberFormat('en-GB', {
                style: 'currency',
                currency: product.currency,
              }).format(product.price_minor / 100)
            : 'Price not supplied'}
        </p>
      </header>

      {product.source_changed_at ? (
        <div role="status" className="mb-4 rounded-md border border-warn p-3 text-sm">
          AWIN source data changed on{' '}
          <time dateTime={product.source_changed_at}>
            {new Date(product.source_changed_at).toLocaleDateString('en-GB')}
          </time>
          . Review the current values before publishing or dismissing this notice.
          <button
            type="button"
            className="ml-2 inline-flex min-h-11 items-center underline"
            disabled={controlsDisabled}
            onClick={() =>
              run(
                () => dismissProductSourceChangeAction(product.id, transitionInput),
                'Source-change notice dismissed.'
              )
            }
          >
            Dismiss notice
          </button>
        </div>
      ) : null}

      {product.category_review_required ? (
        <div role="status" className="mb-4 rounded-md border border-warn p-3 text-sm">
          Choose a category before publishing this product. Source taxonomy:{' '}
          {product.product_type || 'no product type'};{' '}
          {product.google_product_category || 'no Google category'}.
        </div>
      ) : null}

      <dl className="mb-4 grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-medium">Advertiser IDs</dt>
          <dd className="break-all text-muted-foreground">{product.advertiser_ids.join(', ')}</dd>
        </div>
        <div>
          <dt className="font-medium">Tracking</dt>
          <dd className="text-muted-foreground">
            {product.tracking_url ? 'Tracking link supplied' : 'Join link required'}
          </dd>
        </div>
        {product.gtin ? (
          <div>
            <dt className="font-medium">GTIN</dt>
            <dd className="text-muted-foreground">{product.gtin}</dd>
          </div>
        ) : null}
        {product.mpn ? (
          <div>
            <dt className="font-medium">MPN</dt>
            <dd className="text-muted-foreground">{product.mpn}</dd>
          </div>
        ) : null}
      </dl>

      {canEdit ? (
        <form onSubmit={save} className="grid gap-4">
          <div className="grid gap-1">
            <label htmlFor={`${titleId}-category`} className="font-medium">
              Category
            </label>
            <select
              id={`${titleId}-category`}
              className="min-h-11 rounded-md border bg-background px-3"
              value={categoryId}
              disabled={controlsDisabled || categoryOptions.length === 0}
              onChange={(event) => {
                setCategoryId(event.target.value);
                reportDirty({ categoryId: event.target.value });
              }}
            >
              {!categoryOptions.some((option) => option.id === categoryId) ? (
                <option value={categoryId}>Current category unavailable</option>
              ) : null}
              {categoryOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <label htmlFor={titleId} className="font-medium">
              Title
            </label>
            <input
              id={titleId}
              className="min-h-11 rounded-md border bg-background px-3"
              maxLength={150}
              required
              value={title}
              disabled={controlsDisabled}
              onChange={(event) => {
                setTitle(event.target.value);
                reportDirty({ title: event.target.value });
              }}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={brandId} className="font-medium">
              Brand
            </label>
            <input
              id={brandId}
              className="min-h-11 rounded-md border bg-background px-3"
              maxLength={500}
              value={brand}
              disabled={controlsDisabled}
              onChange={(event) => {
                setBrand(event.target.value);
                reportDirty({ brand: event.target.value });
              }}
            />
          </div>
          <div className="grid gap-1">
            <label htmlFor={descriptionId} className="font-medium">
              Description
            </label>
            <textarea
              id={descriptionId}
              className="min-h-24 rounded-md border bg-background p-3"
              maxLength={5000}
              value={description}
              disabled={controlsDisabled}
              onChange={(event) => {
                setDescription(event.target.value);
                reportDirty({ description: event.target.value });
              }}
            />
          </div>
          {isDirty ? (
            <p className="text-sm text-muted-foreground">
              Save edits before bulk publishing this product.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium"
              disabled={controlsDisabled}
            >
              Save edits
            </button>
            {product.status === 'DRAFT' ? (
              <button
                type="button"
                className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground"
                disabled={controlsDisabled || product.category_review_required}
                onClick={() =>
                  run(() => publishProductAction(product.id, transitionInput), 'Product published.')
                }
              >
                Publish product
              </button>
            ) : null}
            {product.status !== 'ARCHIVED' ? (
              <button
                type="button"
                className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium"
                disabled={controlsDisabled}
                onClick={() =>
                  run(() => archiveProductAction(product.id, transitionInput), 'Product archived.')
                }
              >
                Archive product
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
      {message ? (
        <p role="status" className="mt-4 text-sm">
          {message}
        </p>
      ) : null}
    </article>
  );
}
