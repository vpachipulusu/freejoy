'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { AWIN_ADMIN_PATH, AWIN_SELECTIONS } from '@/lib/admin-catalogue/awin-runs';
import { enqueueAdminAwinRun } from '@/lib/api/admin-awin';
import { asAdmin, resourceIdSchema } from '@/lib/api/admin-catalogue-action';
import { RATE_LIMITED_MESSAGE } from '@/lib/api/admin-catalogue-errors';
import { logCatalogueFailure } from '@/lib/api/admin-catalogue-log';
import { adminErrorMessage } from '@/lib/api/admin-errors';

const enqueueSchema = z.strictObject({
  source: z.enum(AWIN_SELECTIONS),
  dry_run: z.boolean(),
  request_id: z.uuid().optional(),
});

export async function enqueueAwinRunAction(input: unknown) {
  return asAdmin<{ id: string }>(async () => {
    const parsed = enqueueSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false, error: 'Choose a valid source and try again.' };
    }

    const result = await enqueueAdminAwinRun(parsed.data);
    if (!result.success) {
      logCatalogueFailure('Admin Awin: queue request failed', result);
      return {
        success: false,
        error:
          result.status === 403
            ? parsed.data.dry_run
              ? 'You need offer editing permission to queue a dry run.'
              : 'You need offer editing and publishing permission to queue a live import.'
            : result.status === 409
              ? 'This request conflicts with an existing run. Check the run history before retrying.'
              : result.status === 429
                ? result.error === 'Too many outstanding Awin import runs'
                  ? 'You already have too many outstanding runs. Wait for one to finish before queuing another.'
                  : RATE_LIMITED_MESSAGE
                : adminErrorMessage(result),
      };
    }

    const id = resourceIdSchema.safeParse(result.data.id);
    if (!id.success) {
      return { success: false, error: 'Check the run history to confirm whether work was queued.' };
    }
    revalidatePath(AWIN_ADMIN_PATH);
    return { success: true, data: { id: id.data } };
  });
}
