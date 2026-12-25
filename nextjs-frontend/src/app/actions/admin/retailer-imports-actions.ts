'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { RETAILER_IMPORTS_PATH, RETAILER_RUN_MODES } from '@/lib/admin-catalogue/retailer-imports';
import { asAdmin, resourceIdSchema } from '@/lib/api/admin-catalogue-action';
import { RATE_LIMITED_MESSAGE } from '@/lib/api/admin-catalogue-errors';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { adminErrorMessage } from '@/lib/api/admin-errors';
import {
  enqueueAdminRetailerRun,
  reviewAdminRetailerCandidate,
  searchAdminRetailerCandidates,
  updateAdminRetailer,
  type RetailerDiscoveryCandidateView,
} from '@/lib/api/admin-retailer-imports';

const settingsSchema = z.strictObject({
  enabled: z.boolean(),
  page_ids: z.array(resourceIdSchema).max(20),
});

const enqueueSchema = z.strictObject({
  mode: z.enum(RETAILER_RUN_MODES).default('discover'),
  dry_run: z.boolean().default(true),
  retailer_ids: z.array(resourceIdSchema).min(1).max(12).nullish(),
  request_id: z.uuid().nullish(),
});

const discoveryDecisionSchema = z.enum(['approved', 'skipped']);

export async function searchRetailerCandidatesAction() {
  return asAdmin<{ results_seen: number; unique_candidates: number; new_candidates: number }>(
    async () => {
      const result = await searchAdminRetailerCandidates();
      if (!result.success) {
        logCatalogueFailure('Admin retailer imports: discovery search failed', result);
        return {
          success: false,
          error:
            result.status === 503
              ? 'Retailer search is not configured. Add BRAVE_SEARCH_API_KEY to the backend environment.'
              : result.status === 429
                ? RATE_LIMITED_MESSAGE
                : 'Retailer search could not run. Check the backend discovery configuration and try again.',
        };
      }
      revalidatePath(RETAILER_IMPORTS_PATH);
      return {
        success: true,
        data: {
          results_seen: result.data.results_seen,
          unique_candidates: result.data.unique_candidates,
          new_candidates: result.data.new_candidates,
        },
      };
    }
  );
}

export async function reviewRetailerCandidateAction(id: unknown, decision: unknown) {
  return asAdmin<RetailerDiscoveryCandidateView>(async () => {
    const candidateId = resourceIdSchema.safeParse(id);
    const parsedDecision = discoveryDecisionSchema.safeParse(decision);
    if (!candidateId.success || !parsedDecision.success) {
      return { success: false, error: 'Choose a valid retailer candidate decision.' };
    }
    const result = await reviewAdminRetailerCandidate(candidateId.data, parsedDecision.data);
    if (!result.success) {
      logCatalogueFailure('Admin retailer imports: candidate review failed', result);
      return {
        success: false,
        error:
          result.status === 403
            ? 'You need offer editing permission to review retailer candidates.'
            : result.status === 404
              ? 'That retailer candidate no longer exists. Refresh and try again.'
              : adminErrorMessage(result, 'The retailer candidate could not be updated.'),
      };
    }
    revalidatePath(RETAILER_IMPORTS_PATH);
    return { success: true, data: result.data };
  });
}

export async function updateRetailerAction(id: unknown, input: unknown) {
  return asAdmin<undefined>(async () => {
    const retailerId = resourceIdSchema.safeParse(id);
    const settings = settingsSchema.safeParse(input);
    if (!retailerId.success || !settings.success) {
      return { success: false, error: 'Choose valid retailer settings and try again.' };
    }

    const result = await updateAdminRetailer(retailerId.data, settings.data);
    if (!result.success) {
      logCatalogueFailure('Admin retailer imports: settings update failed', result);
      return {
        success: false,
        error:
          result.status === 403
            ? 'You need offer editing permission to change retailer settings.'
            : result.status === 422
              ? 'Select only approved pages. An enabled retailer needs at least one page.'
              : result.status === 429
                ? RATE_LIMITED_MESSAGE
                : adminErrorMessage(result, 'This retailer source was not found.'),
      };
    }
    revalidatePath(RETAILER_IMPORTS_PATH);
    return { success: true, data: undefined };
  });
}

export async function enqueueRetailerRunAction(input: unknown) {
  return asAdmin<{ id: string }>(async () => {
    const parsed = enqueueSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: 'Choose a valid run mode and retailer selection.' };
    }
    const result = await enqueueAdminRetailerRun(parsed.data);
    if (!result.success) {
      logCatalogueFailure('Admin retailer imports: queue request failed', result);
      return {
        success: false,
        error:
          result.status === 403
            ? parsed.data.dry_run
              ? 'You need offer editing permission to queue a dry run.'
              : 'You need offer editing and publishing permission to queue a live run.'
            : result.status === 409
              ? 'The request could not be queued. Check the run history before retrying.'
              : result.status === 422
                ? 'Check that the selected retailers are still enabled and try again.'
                : result.status === 429
                  ? RATE_LIMITED_MESSAGE
                  : adminErrorMessage(result),
      };
    }

    const id = resourceIdSchema.safeParse(result.data?.id);
    if (!id.success) {
      return { success: false, error: 'Check the run history to confirm whether work was queued.' };
    }
    revalidatePath(RETAILER_IMPORTS_PATH);
    return { success: true, data: { id: id.data } };
  });
}
