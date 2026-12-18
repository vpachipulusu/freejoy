import 'server-only';

import type { LaunchStatusValue } from '@/lib/admin-catalogue/launch-schema';
import { callBackend } from './server';
import {
  adminArchiveLaunch,
  adminCreateLaunch,
  adminListLaunches,
  adminPublishLaunch,
  adminReadLaunch,
  adminUnpublishLaunch,
  adminUpdateLaunch,
  type CreateLaunchRequest,
  type LaunchAdminData,
  type UpdateLaunchRequest,
} from './generated';

export type { LaunchAdminData, CreateLaunchRequest, UpdateLaunchRequest };

export const ADMIN_LAUNCHES_PAGE_SIZE = 20;
const MAX_SEARCH_LENGTH = 100;

export interface AdminLaunchListParams {
  search?: string;
  status?: LaunchStatusValue;
  merchantId?: string;
  featured?: boolean;
  limit?: number;
  offset?: number;
}

export function fetchAdminLaunches(params: AdminLaunchListParams = {}) {
  const search = params.search?.trim().slice(0, MAX_SEARCH_LENGTH);
  return callBackend((client) =>
    adminListLaunches({
      client,
      query: {
        limit: params.limit ?? ADMIN_LAUNCHES_PAGE_SIZE,
        offset: params.offset ?? 0,
        ...(search ? { search } : {}),
        ...(params.status ? { status: params.status } : {}),
        ...(params.merchantId ? { merchant_id: params.merchantId } : {}),
        ...(params.featured !== undefined ? { featured: params.featured } : {}),
      },
    })
  );
}

export function fetchAdminLaunch(launchId: string) {
  return callBackend((client) =>
    adminReadLaunch({ client, path: { launch_id: launchId } })
  );
}

export function createAdminLaunch(body: CreateLaunchRequest) {
  return callBackend((client) => adminCreateLaunch({ client, body }));
}

export function patchAdminLaunch(launchId: string, body: UpdateLaunchRequest) {
  return callBackend((client) =>
    adminUpdateLaunch({ client, path: { launch_id: launchId }, body })
  );
}

export function publishAdminLaunch(launchId: string) {
  return callBackend((client) =>
    adminPublishLaunch({ client, path: { launch_id: launchId } })
  );
}

export function unpublishAdminLaunch(launchId: string) {
  return callBackend((client) =>
    adminUnpublishLaunch({ client, path: { launch_id: launchId } })
  );
}

export function archiveAdminLaunch(launchId: string) {
  return callBackend((client) =>
    adminArchiveLaunch({ client, path: { launch_id: launchId } })
  );
}
