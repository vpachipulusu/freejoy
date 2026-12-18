import 'server-only';

import { unstable_cache } from 'next/cache';
import { CatalogueUnavailableError } from '@/lib/catalogue/errors';
import { logger } from '@/lib/logger';
import { callBackend } from './server';
import {
  listLaunches,
  readLaunch,
  type LaunchStage,
  type PublicLaunchData,
  type PublicLaunchDetailData,
  type PublicLaunchListData,
} from './generated';

export type {
  PublicLaunchCategory,
  PublicLaunchData,
  PublicLaunchDetailData as PublicLaunchDetail,
  PublicLaunchFeature,
  PublicLaunchImage,
  PublicLaunchListData as PublicLaunchList,
  PublicLaunchMerchant,
  PublicLaunchMerchantFacet,
  PublicLaunchSpec,
  LaunchStage as PublicLaunchStage,
} from './generated';

export const LAUNCH_PAGE_SIZE = 12;
export const LAUNCH_CACHE_TAG = 'catalogue';
export const LAUNCH_CACHE_SECONDS = 60;

export interface LaunchListParams {
  merchant?: string;
  category?: string;
  stage?: LaunchStage;
  featured?: boolean;
  banner?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}

interface NormalizedLaunchListParams {
  merchant?: string;
  category?: string;
  stage?: LaunchStage;
  featured?: boolean;
  banner?: boolean;
  q?: string;
  limit: number;
  offset: number;
}

async function loadLaunches(params: NormalizedLaunchListParams): Promise<PublicLaunchListData> {
  const result = await callBackend(
    (client) =>
      listLaunches({
        client,
        query: {
          merchant: params.merchant,
          category: params.category,
          stage: params.stage,
          featured: params.featured,
          banner: params.banner,
          q: params.q,
          limit: params.limit,
          offset: params.offset,
        },
        signal: AbortSignal.timeout(3_000),
      }),
    { withSession: false, shared: true }
  );
  if (!result.success) {
    logger.warn('Launch catalogue read failed', {
      operation: 'list_launches',
      status: result.status,
      error: result.error,
    });
    throw new CatalogueUnavailableError();
  }
  return result.data;
}

const cachedLaunches = unstable_cache(loadLaunches, ['catalogue', 'launches'], {
  tags: [LAUNCH_CACHE_TAG],
  revalidate: LAUNCH_CACHE_SECONDS,
});

export function fetchLaunches(params: LaunchListParams = {}): Promise<PublicLaunchListData> {
  return cachedLaunches({
    merchant: params.merchant,
    category: params.category,
    stage: params.stage,
    featured: params.featured,
    banner: params.banner,
    q: params.q,
    limit: params.limit ?? LAUNCH_PAGE_SIZE,
    offset: params.offset ?? 0,
  });
}

async function loadLaunchBySlug(slug: string): Promise<PublicLaunchDetailData | null> {
  const result = await callBackend(
    (client) =>
      readLaunch({
        client,
        path: { slug },
        signal: AbortSignal.timeout(3_000),
      }),
    { withSession: false, shared: true }
  );
  if (!result.success) {
    if (result.status === 404) return null;
    logger.warn('Launch detail read failed', {
      operation: 'read_launch',
      slug,
      status: result.status,
      error: result.error,
    });
    throw new CatalogueUnavailableError();
  }
  return result.data;
}

const cachedLaunchBySlug = unstable_cache(loadLaunchBySlug, ['catalogue', 'launch-detail'], {
  tags: [LAUNCH_CACHE_TAG],
  revalidate: LAUNCH_CACHE_SECONDS,
});

export function fetchLaunchBySlug(slug: string): Promise<PublicLaunchDetailData | null> {
  return cachedLaunchBySlug(slug);
}

/** Fail-open helper for the homepage "New Product Launches" band. */
export async function fetchHomepageLaunchesSafe(limit = 4): Promise<PublicLaunchData[]> {
  try {
    const featured = await fetchLaunches({ featured: true, limit });
    if (featured.launches.length > 0) return featured.launches;
    const latest = await fetchLaunches({ limit });
    return latest.launches;
  } catch {
    return [];
  }
}

/** Fail-open helper for the site AnnouncementBar. */
export async function fetchBannerLaunchSafe(): Promise<PublicLaunchData | null> {
  try {
    const data = await fetchLaunches({ banner: true, limit: 1 });
    return data.launches[0] ?? null;
  } catch {
    return null;
  }
}

/** Fail-open helper for sitemap generation. */
export async function fetchLaunchesForSitemapSafe(): Promise<PublicLaunchData[]> {
  try {
    const data = await fetchLaunches({ limit: 100, offset: 0 });
    return data.launches;
  } catch {
    return [];
  }
}
