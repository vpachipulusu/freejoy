import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { emptyLaunchFormValues } from '@/lib/admin-catalogue/launch-schema';
import { InlineError } from '../../_components/inline-error';
import { loadCategoryOptions, loadMerchantOptions, TRUNCATED_NOTICE } from '../../_lib/pick-lists';
import { requireAdminPage } from '../../_lib/require-admin-page';
import { LaunchForm } from '../_components/launch-form';

export const metadata = { title: 'New product launch' };

export default async function NewLaunchPage() {
  await requireAdminPage();
  const [categories, merchants] = await Promise.all([
    loadCategoryOptions(),
    loadMerchantOptions(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/launches"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to launches
        </Link>
        <h1 className="text-3xl font-bold tracking-tight">New product launch</h1>
        <p className="text-muted-foreground">
          New launches start as drafts. Publish when ready to promote on the storefront.
        </p>
      </div>

      {!categories.ok || !merchants.ok ? (
        <InlineError
          message={!categories.ok ? categories.message : !merchants.ok ? merchants.message : ''}
          retryHref="/admin/launches/new"
        />
      ) : merchants.options.length === 0 ? (
        <p className="rounded-lg border p-4 text-sm">
          A product launch needs a merchant.{' '}
          <Link href="/admin/merchants" className="font-semibold underline underline-offset-4">
            Add a merchant
          </Link>{' '}
          first.
        </p>
      ) : (
        <>
          {categories.truncated || merchants.truncated ? (
            <p className="text-sm text-muted-foreground">{TRUNCATED_NOTICE}</p>
          ) : null}
          <LaunchForm
            mode="create"
            initialValues={emptyLaunchFormValues()}
            merchants={merchants.options}
            categories={categories.options}
          />
        </>
      )}
    </div>
  );
}
