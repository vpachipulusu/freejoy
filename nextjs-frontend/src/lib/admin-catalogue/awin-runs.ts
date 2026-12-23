export const AWIN_SOURCES = ['offers', 'products'] as const;
export const AWIN_SELECTIONS = ['all', ...AWIN_SOURCES] as const;
export const AWIN_ADMIN_PATH = '/admin/awin';
export const AWIN_PAGE_SIZE = 20;

export const AWIN_SOURCE_LABELS = {
  all: 'Offers and products',
  offers: 'Offers and vouchers',
  products: 'Products',
} as const;

const STATUS_LABELS: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  partial: 'Partial',
  succeeded: 'Succeeded',
  failed: 'Failed',
};

const REASON_MESSAGES: Record<string, string> = {
  auth_failed: 'Awin rejected the credentials. Check the worker’s Awin configuration.',
  missing_credentials: 'Awin credentials are missing from the worker environment.',
  rate_limited: 'Awin rate limited the worker. Wait before requesting another run.',
  server_error: 'Awin returned a server error. Check Awin service availability before retrying.',
  timeout: 'The request to Awin timed out. Check service availability before retrying.',
  connection_error: 'The worker could not reach Awin. Check network access before retrying.',
  tls_error: 'The worker could not verify the connection to Awin. Check worker network settings.',
  client_error: 'Awin rejected the request. Check the worker’s feed configuration.',
  redirected: 'Awin redirected the request. Check the configured feed access.',
  unexpected_status: 'Awin returned an unexpected response. Check feed access.',
  response_too_large: 'The feed response exceeded the worker’s size limit.',
  unsupported_encoding: 'Awin returned an unsupported encoding. Check feed access.',
  invalid_json: 'Awin returned an unreadable response. Check feed access.',
  unrecognised_response: 'The feed format was not recognised. Check the source configuration.',
  run_deadline: 'The run reached its time limit. A later run can continue processing.',
  lock_timeout: 'Another operation held the import lock. Check worker activity before retrying.',
  pagination_repeat: 'Awin repeated a feed page. Check the source before retrying.',
  import_category_enabled: 'Disable the import-only category before importing more draft offers.',
  import_error: 'The worker could not complete the import. Check the worker logs.',
  max_pages: 'The run reached its feed page limit.',
  limit: 'The run reached its item limit.',
  source_scope_unverified:
    'The feed’s UK scope could not be verified. Check the worker configuration.',
  interrupted:
    'The worker was interrupted and recovery was exhausted. Check the worker logs before retrying.',
  authorization_revoked:
    'The operator no longer has the permissions required to start this run. Ask an authorised administrator to review it.',
  checkpoint_write_failed:
    'Product changes may have been applied, but the worker could not save feed progress. Check the worker logs.',
};

export const AWIN_COUNT_LABELS: Readonly<Record<string, string>> = {
  pages: 'Feed pages',
  received: 'Received',
  valid: 'Valid',
  created: 'Created',
  updated: 'Updated',
  unchanged: 'Unchanged',
  source_changed: 'Source changed — check review queue',
  skipped: 'Skipped',
  published: 'Published',
  review_mapping_not_approved: 'Needs review: merchant or category mapping not approved',
  review_destination_not_approved: 'Needs review: destination not approved',
  review_offer_evidence_missing: 'Needs review: missing offer evidence',
  review_product_evidence_missing: 'Needs review: missing product evidence',
  review_offer_review_required: 'Needs manual offer review',
  skipped_invalid_item: 'Skipped: malformed item',
  skipped_invalid_id: 'Skipped: invalid ID',
  skipped_unsupported_type: 'Skipped: unsupported offer type',
  skipped_invalid_advertiser: 'Skipped: invalid advertiser',
  skipped_invalid_advertisers: 'Skipped: invalid advertisers',
  skipped_not_joined: 'Skipped: advertiser programme not joined',
  skipped_invalid_title: 'Skipped: invalid title',
  skipped_invalid_text: 'Skipped: invalid text',
  skipped_field_too_long: 'Skipped: field too long',
  skipped_invalid_start_date: 'Skipped: invalid start date',
  skipped_invalid_end_date: 'Skipped: invalid end date',
  skipped_invalid_window: 'Skipped: invalid offer window',
  skipped_ended: 'Skipped: offer ended',
  skipped_invalid_url: 'Skipped: invalid URL',
  skipped_source_url_on_tracking_host: 'Skipped: source URL on tracking host',
  skipped_missing_tracking_url: 'Skipped: missing tracking URL',
  skipped_invalid_tracking_url: 'Skipped: invalid tracking URL',
  skipped_tracking_host_not_allowed: 'Skipped: tracking host not allowed',
  skipped_tracking_shape_unrecognised: 'Skipped: unrecognised tracking link',
  skipped_tracking_owner_mismatch: 'Skipped: tracking owner mismatch',
  skipped_tracking_destination_mismatch: 'Skipped: tracking destination mismatch',
  skipped_region_mismatch: 'Skipped: outside the UK',
  skipped_invalid_voucher: 'Skipped: invalid voucher',
  skipped_duplicate_in_feed: 'Skipped: duplicate feed item',
  skipped_slug_unavailable: 'Skipped: no available offer slug',
  skipped_locale_mismatch: 'Skipped: product locale mismatch',
  skipped_invalid_price: 'Skipped: invalid product price',
  skipped_invalid_availability: 'Skipped: invalid product availability',
  skipped_invalid_awin_links: 'Skipped: invalid Awin links',
};

export function awinStatusLabel(status: string): string {
  return Object.hasOwn(STATUS_LABELS, status) ? STATUS_LABELS[status] : 'Unknown';
}

export function awinReasonMessage(reason: string): string {
  return Object.hasOwn(REASON_MESSAGES, reason)
    ? REASON_MESSAGES[reason]
    : 'No recognised reason was reported. Check the worker logs.';
}

export function awinRunHref(id: string): string {
  return `${AWIN_ADMIN_PATH}/${encodeURIComponent(id)}`;
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

export function awinTime(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : `${DATE_FORMAT.format(date)} UTC`;
}

export function awinQueueAge(createdAt: string, now: number): string | null {
  const elapsed = now - Date.parse(createdAt);
  if (!Number.isFinite(elapsed)) return null;
  const minutes = Math.max(0, Math.floor(elapsed / 60_000));
  if (minutes < 1) return 'Less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ${minutes % 60} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} hr`;
}
