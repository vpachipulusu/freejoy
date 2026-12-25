import 'server-only';

import { MAX_CLICK_RANGE_DAYS } from '@/lib/admin-clicks/range';
import {
  ADMIN_REQUEST_FAILED_MESSAGE,
  adminErrorMessage as baseAdminErrorMessage,
} from './admin-errors';
import type { ApiResult } from './server';

/**
 * Curated messages for failed admin catalogue calls. The backend sends a stable `code` with its 404, 409 and 422
 * answers; the code (never the backend text) picks the wording, so ids, URLs and provider text cannot reach the
 * admin's browser. A refused publish lists its unmet rules, each taken from this fixed table.
 */

type FailedResult = Extract<ApiResult<unknown>, { success: false }>;

export const OFFER_NOT_FOUND_MESSAGE = 'That offer no longer exists. Go back to the list.';
export const CATEGORY_NOT_FOUND_MESSAGE = 'That category no longer exists. Go back to the list.';
export const MERCHANT_NOT_FOUND_MESSAGE = 'That merchant no longer exists. Go back to the list.';
export const PARTNER_KEY_NOT_FOUND_MESSAGE =
  'That key or merchant no longer exists. Refresh the page.';
export const CLICKS_MERCHANT_NOT_FOUND_MESSAGE = 'That merchant no longer exists. Choose another.';
export const OFFER_CHANGED_MESSAGE = 'This offer changed since you opened it. Review it again.';
export const NO_SOURCE_CHANGE_MESSAGE =
  'There is no source change to dismiss on this offer. This page has been refreshed.';
export const NO_PARTNER_UPDATE_MESSAGE =
  'There is no retailer update waiting on this offer any more. This page has been refreshed.';
export const PARTNER_UPDATE_ARCHIVED_MESSAGE =
  'This offer is archived, so the retailer update cannot be applied. You can only dismiss it. This page has been refreshed.';
export const PARTNER_UPDATE_NOT_APPLICABLE_MESSAGE =
  'The retailer update cannot be applied to this offer as it is now. This page has been refreshed.';
export const RATE_LIMITED_MESSAGE = 'Too many requests. Wait a minute and try again.';
export const INVALID_INPUT_MESSAGE = 'Some values were rejected. Check the form and try again.';
export const INVALID_FORM_MESSAGE = 'Check the highlighted fields and try again.';

const CODE_MESSAGES: Record<string, string> = {
  slug_taken: 'That slug is already in use. Choose another.',
  offer_changed: OFFER_CHANGED_MESSAGE,
  review_token_required: OFFER_CHANGED_MESSAGE,
  permission_denied:
    'Changing the commercial basis of a published offer needs permission to publish. Ask an editor who can publish.',
  partner_merchant_fixed: "A retailer's submission cannot be moved to another merchant.",
  illegal_transition:
    'That change is not allowed for an offer in its current status. Refresh the page and try again.',
  invalid_url: 'A web address was rejected. Use a full https:// address.',
  invalid_slug: 'The slug is not valid. Use lower-case letters, numbers and single hyphens.',
  invalid_postage: 'The postage amount does not match the postage type.',
  invalid_window: 'The end date must be after the start date.',
  unknown_category: 'That category does not exist. Choose another.',
  unknown_merchant: 'That merchant does not exist. Choose another.',
  merchant_inactive: 'Activate the merchant before issuing a key.',
  merchant_no_website: 'Add the merchant website before issuing a key.',
  keys_unavailable: 'Partner keys cannot be issued in this environment.',
  invalid_label: 'A label is a name, not a key. Do not paste a key.',
  invalid_range: `Choose dates where the start is on or before the end, at most ${MAX_CLICK_RANGE_DAYS} days apart.`,
};

/**
 * Wording for the codes applying a retailer update can return, which differ from the edit form's: an update is not
 * edited, so "choose another" and "check the form" lead nowhere. Used for the apply action only.
 */
const APPLY_CODE_MESSAGES: Record<string, string> = {
  permission_denied:
    'Applying a retailer update to a published offer needs permission to publish. Ask an editor who can publish.',
  invalid_pending_payload:
    'This retailer update cannot be applied as it was sent. Dismiss it and ask the retailer to send it again.',
  destination_not_allowed:
    "The retailer's link is not on the merchant's website, so the update cannot be applied. Check the merchant's website address, or dismiss the update.",
  unknown_category:
    'The category in this retailer update no longer exists, so it cannot be applied. Dismiss it and ask the retailer to send it again.',
};

const APPLY_PUBLISH_BLOCKED_PREFIX =
  'The retailer update cannot be applied because the published offer would no longer meet the publishing rules';

/** The backend's fixed publish rules (`PUBLISH_BLOCKERS`), mapped to our own wording. */
const PUBLISH_REASONS: Record<string, string> = {
  'its category is disabled': 'its category is disabled',
  'its merchant is inactive': 'its merchant is inactive',
  'it has no active affiliate link or source URL': 'it has no active affiliate link or source URL',
  'it has no active affiliate-network tracking link':
    'it has no active affiliate-network tracking link (set up the affiliate programme and add a real tracking URL to the offer; the retailer website alone does not count)',
  'its end date has passed': 'its end date has passed',
  'it has not been verified': 'it has not been verified',
  'its commercial basis has not been confirmed':
    'its commercial basis has not been confirmed (confirm it on the offer page; for a live offer, unpublish it, change its links, then publish again)',
  'one of its destinations is unavailable': 'a destination is unavailable',
  'one of its destinations could not be checked safely':
    'a destination could not be checked safely',
  'one of its destinations could not be confirmed as active':
    'a destination could not be confirmed as active',
};

const PUBLISH_BLOCKED_PREFIX = 'The offer cannot be published yet: ';
const PUBLISH_BLOCKED_MESSAGE = 'This offer cannot be published yet.';

/** The unmet publish rules named in a `publish_blocked` answer, from the fixed table only. */
export function publishBlockedReasons(backendText: string): string[] {
  if (!backendText.startsWith(PUBLISH_BLOCKED_PREFIX)) return [];
  return backendText
    .slice(PUBLISH_BLOCKED_PREFIX.length)
    .split('; ')
    .map((reason) => PUBLISH_REASONS[reason.replace(/\.$/, '')])
    .filter((reason): reason is string => reason !== undefined);
}

function publishBlockedMessage(backendText: string): string {
  const reasons = publishBlockedReasons(backendText);
  if (reasons.length === 0) return PUBLISH_BLOCKED_MESSAGE;
  return `This offer cannot be published yet: ${reasons.join('; ')}.`;
}

export function bulkPublishItemErrorMessage(
  item: { code: string; error: string },
  fallback: string,
  subject: 'offer' | 'product'
): string {
  if (item.code === 'publish_blocked') {
    const reasons = publishBlockedReasons(item.error);
    return reasons.length
      ? `This ${subject} cannot be published yet: ${reasons.join('; ')}.`
      : `This ${subject} cannot be published yet.`;
  }
  if (item.code === 'offer_changed' || item.code === 'review_token_required') {
    return `This ${subject} changed since it was reviewed. Refresh and try again.`;
  }
  if (item.code === 'illegal_transition') {
    return `This ${subject} cannot be published in its current status. Refresh and try again.`;
  }
  return catalogueErrorMessage(
    {
      success: false,
      error: item.error,
      status: item.code === 'not_found' ? 404 : 422,
      code: item.code,
    },
    fallback
  );
}

/**
 * The message for a refused apply, or undefined when the code is not one apply words differently (the general
 * wording then applies). Never the backend's text: a refused publish only lists reasons from the fixed table.
 */
export function applyErrorMessage(result: FailedResult): string | undefined {
  if (result.code === 'publish_blocked') {
    const reasons = publishBlockedReasons(result.error);
    return reasons.length > 0
      ? `${APPLY_PUBLISH_BLOCKED_PREFIX}: ${reasons.join('; ')}.`
      : `${APPLY_PUBLISH_BLOCKED_PREFIX}.`;
  }
  if (result.code !== undefined && Object.hasOwn(APPLY_CODE_MESSAGES, result.code)) {
    return APPLY_CODE_MESSAGES[result.code];
  }
  return undefined;
}

/** `notFoundMessage` names what was not found (offer, category or merchant). */
export function catalogueErrorMessage(result: FailedResult, notFoundMessage: string): string {
  if (result.code === 'publish_blocked') return publishBlockedMessage(result.error);
  if (result.code !== undefined && Object.hasOwn(CODE_MESSAGES, result.code)) {
    return CODE_MESSAGES[result.code];
  }
  if (result.status === 429) return RATE_LIMITED_MESSAGE;
  if (result.status === 422) return INVALID_INPUT_MESSAGE;
  if (result.status === 409) return ADMIN_REQUEST_FAILED_MESSAGE;
  return baseAdminErrorMessage(result, notFoundMessage);
}
