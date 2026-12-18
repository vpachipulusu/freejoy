import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  LAUNCH_STAGE_LABELS,
  LAUNCH_STATUS_LABELS,
  type LaunchFormValues,
} from '@/lib/admin-catalogue/launch-schema';
import { fetchAdminLaunch, type LaunchAdminData } from '@/lib/api/admin-launches';
import { InlineError } from '../../_components/inline-error';
import { loadCategoryOptions, loadMerchantOptions, TRUNCATED_NOTICE } from '../../_lib/pick-lists';
import { requireAdminPage } from '../../_lib/require-admin-page';
import { LaunchForm } from '../_components/launch-form';
import { LaunchLifecycleControls } from '../_components/launch-lifecycle-controls';

export const metadata = { title: 'Edit product launch' };

function toFormValues(launch: LaunchAdminData): LaunchFormValues {
  return {
    title: launch.title,
    slug: launch.slug,
    tagline: launch.tagline,
    descriptionText: launch.description.join('\n\n'),
    merchantId: launch.merchant_id,
    categoryId: launch.category_id ?? '',
    launchStage: launch.launch_stage,
    launchDate: launch.launch_date ?? '',
    keyFeatures: launch.key_features,
    specs: launch.specs,
    priceAmount: launch.price_minor != null ? (launch.price_minor / 100).toFixed(2) : '',
    currency: launch.currency ?? '',
    heroImageUrl: launch.hero_image_url ?? '',
    heroImageAlt: launch.hero_image_alt ?? '',
    galleryImages: launch.gallery_images,
    ctaUrl: launch.cta_url,
    ctaLabel: launch.cta_label,
    commercialBasis: launch.commercial_basis,
    featured: launch.featured,
    promoteInBanner: launch.promote_in_banner,
  };
}

export default async function EditLaunchPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdminPage();
  const { id } = await params;

  const [launchResult, categories, merchants] = await Promise.all([
    fetchAdminLaunch(id),
    loadCategoryOptions(),
    loadMerchantOptions(),
  ]);

  if (!launchResult.success) {
    if (launchResult.status === 404) notFound();
    return <InlineError message={launchResult.error} retryHref={`/admin/launches/${id}`} />;
  }

  const launch = launchResult.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/admin/launches"
            className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to launches
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold tracking-tight">{launch.title}</h1>
            <Badge
              variant={
                launch.status === 'PUBLISHED'
                  ? 'default'
                  : launch.status === 'DRAFT'
                    ? 'secondary'
                    : 'outline'
              }
            >
              {LAUNCH_STATUS_LABELS[launch.status]}
            </Badge>
            <Badge variant="outline">{LAUNCH_STAGE_LABELS[launch.launch_stage]}</Badge>
          </div>
          {launch.status === 'PUBLISHED' ? (
            <p className="mt-1 text-sm text-muted-foreground">
              Live at{' '}
              <Link
                href={`/launches/${launch.slug}`}
                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
              >
                /launches/{launch.slug}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </Link>
            </p>
          ) : null}
        </div>

        <LaunchLifecycleControls launchId={launch.id} status={launch.status} />
      </div>

      {!categories.ok || !merchants.ok ? (
        <InlineError
          message={!categories.ok ? categories.message : !merchants.ok ? merchants.message : ''}
          retryHref={`/admin/launches/${id}`}
        />
      ) : (
        <>
          {categories.truncated || merchants.truncated ? (
            <p className="text-sm text-muted-foreground">{TRUNCATED_NOTICE}</p>
          ) : null}
          <LaunchForm
            mode="edit"
            launchId={launch.id}
            initialValues={toFormValues(launch)}
            merchants={merchants.options}
            categories={categories.options}
            readOnly={launch.status === 'ARCHIVED'}
          />
        </>
      )}
    </div>
  );
}
