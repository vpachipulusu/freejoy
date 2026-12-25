'use server';

import { revalidatePath } from 'next/cache';
import {
  launchFormSchema,
  parsePriceToMinor,
  splitDescriptionParagraphs,
  type LaunchFormValues,
  type LaunchStatusValue,
} from '@/lib/admin-catalogue/launch-schema';
import {
  asAdmin,
  invalidForm,
  refreshPublicCatalogue,
  resourceIdSchema,
  type CatalogueActionResult,
} from '@/lib/api/admin-catalogue-action';
import { ADMIN_REQUEST_FAILED_MESSAGE } from '@/lib/api/admin-errors';
import {
  archiveAdminLaunch,
  createAdminLaunch,
  patchAdminLaunch,
  publishAdminLaunch,
  unpublishAdminLaunch,
  type CreateLaunchRequest,
  type UpdateLaunchRequest,
} from '@/lib/api/admin-launches';

export type LaunchSavedData = {
  id: string;
  slug: string;
  status: LaunchStatusValue;
};

const ADMIN_LAUNCHES_PATH = '/admin/launches';

const LAUNCH_ERROR_MESSAGES: Record<string, string> = {
  slug_taken: 'That slug is already in use by another launch.',
  invalid_slug: 'Use lowercase letters, numbers and hyphens for the slug.',
  invalid_http_url: 'Enter valid http:// or https:// URLs for links and images.',
  invalid_launch_price: 'Provide both a non-negative price and a 3-letter currency code.',
  unknown_merchant: 'The selected merchant does not exist.',
  unknown_category: 'The selected category does not exist.',
  illegal_transition: 'That action is not allowed in the launch’s current state.',
  publish_blocked:
    'Check that the merchant and category are active and review any retailer source conflict before publishing.',
  not_found: 'This product launch could not be found.',
  permission_denied: 'You do not have permission to perform this action.',
};

function mapLaunchError(result: {
  error?: string;
  code?: string;
  status?: number;
}): CatalogueActionResult<never> {
  if (result.status === 403) {
    return { success: false, error: LAUNCH_ERROR_MESSAGES.permission_denied };
  }
  const code = result.code;
  if (code && LAUNCH_ERROR_MESSAGES[code]) {
    return {
      success: false,
      error: LAUNCH_ERROR_MESSAGES[code],
      ...(code === 'slug_taken' || code === 'invalid_slug'
        ? { fieldErrors: { slug: LAUNCH_ERROR_MESSAGES[code] } }
        : {}),
    };
  }
  return { success: false, error: ADMIN_REQUEST_FAILED_MESSAGE };
}

function toCreateBody(values: LaunchFormValues): CreateLaunchRequest {
  const priceMinor = parsePriceToMinor(values.priceAmount);
  const currency = priceMinor != null ? values.currency.trim().toUpperCase() : null;
  return {
    title: values.title,
    ...(values.slug ? { slug: values.slug } : {}),
    tagline: values.tagline,
    description: splitDescriptionParagraphs(values.descriptionText),
    merchant_id: values.merchantId,
    category_id: values.categoryId || null,
    launch_stage: values.launchStage,
    launch_date: values.launchDate || null,
    key_features: values.keyFeatures,
    specs: values.specs,
    price_minor: priceMinor,
    currency,
    hero_image_url: values.heroImageUrl || null,
    hero_image_alt: values.heroImageAlt || null,
    gallery_images: values.galleryImages,
    cta_url: values.ctaUrl,
    cta_label: values.ctaLabel,
    commercial_basis: values.commercialBasis,
    featured: values.featured,
    promote_in_banner: values.promoteInBanner,
  };
}

function toUpdateBody(values: LaunchFormValues): UpdateLaunchRequest {
  const priceMinor = parsePriceToMinor(values.priceAmount);
  const currency = priceMinor != null ? values.currency.trim().toUpperCase() : null;
  return {
    title: values.title,
    tagline: values.tagline,
    description: splitDescriptionParagraphs(values.descriptionText),
    merchant_id: values.merchantId,
    category_id: values.categoryId || null,
    launch_stage: values.launchStage,
    launch_date: values.launchDate || null,
    key_features: values.keyFeatures,
    specs: values.specs,
    price_minor: priceMinor,
    currency,
    hero_image_url: values.heroImageUrl || null,
    hero_image_alt: values.heroImageAlt || null,
    gallery_images: values.galleryImages,
    cta_url: values.ctaUrl,
    cta_label: values.ctaLabel,
    commercial_basis: values.commercialBasis,
    featured: values.featured,
    promote_in_banner: values.promoteInBanner,
  };
}

function revalidateLaunchPaths(launchId: string, slug?: string, includePublic = false): void {
  revalidatePath(ADMIN_LAUNCHES_PATH);
  revalidatePath(`${ADMIN_LAUNCHES_PATH}/${launchId}`);
  if (includePublic) {
    refreshPublicCatalogue();
    revalidatePath('/');
    revalidatePath('/launches');
    if (slug) {
      revalidatePath(`/launches/${slug}`);
    }
  }
}

export async function createLaunchAction(
  input: unknown
): Promise<CatalogueActionResult<LaunchSavedData>> {
  return asAdmin(async () => {
    const parsed = launchFormSchema.safeParse(input);
    if (!parsed.success) return invalidForm(parsed.error);

    const result = await createAdminLaunch(toCreateBody(parsed.data));
    if (!result.success) return mapLaunchError(result);

    revalidateLaunchPaths(result.data.id, result.data.slug, false);
    return {
      success: true,
      data: {
        id: result.data.id,
        slug: result.data.slug,
        status: result.data.status,
      },
    };
  });
}

export async function updateLaunchAction(
  launchId: string,
  input: unknown
): Promise<CatalogueActionResult<LaunchSavedData>> {
  return asAdmin(async () => {
    const idCheck = resourceIdSchema.safeParse(launchId);
    if (!idCheck.success) {
      return { success: false, error: LAUNCH_ERROR_MESSAGES.not_found };
    }
    const parsed = launchFormSchema.safeParse(input);
    if (!parsed.success) return invalidForm(parsed.error);

    const result = await patchAdminLaunch(idCheck.data, toUpdateBody(parsed.data));
    if (!result.success) return mapLaunchError(result);

    revalidateLaunchPaths(result.data.id, result.data.slug, result.data.status === 'PUBLISHED');
    return {
      success: true,
      data: {
        id: result.data.id,
        slug: result.data.slug,
        status: result.data.status,
      },
    };
  });
}

export async function publishLaunchAction(
  launchId: string
): Promise<CatalogueActionResult<LaunchSavedData>> {
  return asAdmin(async () => {
    const idCheck = resourceIdSchema.safeParse(launchId);
    if (!idCheck.success) {
      return { success: false, error: LAUNCH_ERROR_MESSAGES.not_found };
    }
    const result = await publishAdminLaunch(idCheck.data);
    if (!result.success) return mapLaunchError(result);

    revalidateLaunchPaths(result.data.id, result.data.slug, true);
    return {
      success: true,
      data: {
        id: result.data.id,
        slug: result.data.slug,
        status: result.data.status,
      },
    };
  });
}

export async function unpublishLaunchAction(
  launchId: string
): Promise<CatalogueActionResult<LaunchSavedData>> {
  return asAdmin(async () => {
    const idCheck = resourceIdSchema.safeParse(launchId);
    if (!idCheck.success) {
      return { success: false, error: LAUNCH_ERROR_MESSAGES.not_found };
    }
    const result = await unpublishAdminLaunch(idCheck.data);
    if (!result.success) return mapLaunchError(result);

    revalidateLaunchPaths(result.data.id, result.data.slug, true);
    return {
      success: true,
      data: {
        id: result.data.id,
        slug: result.data.slug,
        status: result.data.status,
      },
    };
  });
}

export async function archiveLaunchAction(
  launchId: string
): Promise<CatalogueActionResult<LaunchSavedData>> {
  return asAdmin(async () => {
    const idCheck = resourceIdSchema.safeParse(launchId);
    if (!idCheck.success) {
      return { success: false, error: LAUNCH_ERROR_MESSAGES.not_found };
    }
    const result = await archiveAdminLaunch(idCheck.data);
    if (!result.success) return mapLaunchError(result);

    revalidateLaunchPaths(result.data.id, result.data.slug, true);
    return {
      success: true,
      data: {
        id: result.data.id,
        slug: result.data.slug,
        status: result.data.status,
      },
    };
  });
}
