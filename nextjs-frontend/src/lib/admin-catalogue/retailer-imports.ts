export const RETAILER_IMPORTS_PATH = '/admin/retailer-imports';
export const RETAILER_PAGE_SIZE = 20;
export const RETAILER_RUN_MODES = ['discover', 'validate_published'] as const;
export const RETAILER_MODE_LABELS = {
  discover: 'Discover offers and launches',
  validate_published: 'Validate published offers',
} as const;

export type RetailerRunMode = (typeof RETAILER_RUN_MODES)[number];

export function retailerRunHref(id: string) {
  return `${RETAILER_IMPORTS_PATH}/${encodeURIComponent(id)}`;
}

const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
});

export function retailerTime(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : `${TIME_FORMAT.format(date)} UTC`;
}

const STATUS_LABELS: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  succeeded: 'Succeeded',
  partial: 'Partial',
  failed: 'Failed',
  skipped: 'Skipped',
};

export function retailerStatusLabel(status: string) {
  return Object.hasOwn(STATUS_LABELS, status) ? STATUS_LABELS[status] : 'Unknown';
}
