import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { emptyMerchantFormValues } from '@/lib/admin-catalogue/merchant-schema';
import { isSingleLine } from '@/lib/admin-catalogue/text-rules';
import { requireAdminPage } from '../../_lib/require-admin-page';
import { MerchantForm } from '../merchant-form';

export const metadata = { title: 'Add merchant' };

export default async function NewMerchantPage({
  searchParams,
}: {
  searchParams?: Promise<{ name?: string | string[]; website?: string | string[] }>;
} = {}) {
  await requireAdminPage();
  const params = searchParams ? await searchParams : {};
  const rawName = Array.isArray(params.name) ? params.name[0] : params.name;
  const rawWebsite = Array.isArray(params.website) ? params.website[0] : params.website;
  const initialValues = emptyMerchantFormValues();
  if (rawName) {
    const name = rawName.trim();
    if (name.length <= 120 && isSingleLine(name)) initialValues.name = name;
  }
  if (rawWebsite) {
    try {
      const website = new URL(rawWebsite);
      if (website.protocol === 'https:' && website.hostname) {
        initialValues.website = `${website.origin}/`;
      }
    } catch {
      // Invalid query values are ignored; the merchant can enter the details manually.
    }
  }
  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/merchants"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to merchants
        </Link>
        <h1 className="text-3xl font-bold tracking-tight">Add merchant</h1>
      </div>
      <MerchantForm mode="create" initialValues={initialValues} />
    </div>
  );
}
