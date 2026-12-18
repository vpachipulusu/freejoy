import { z } from 'zod';

export const LAUNCH_STAGES = ['COMING_SOON', 'JUST_LAUNCHED', 'AVAILABLE'] as const;
export type LaunchStageValue = (typeof LAUNCH_STAGES)[number];

export const LAUNCH_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'] as const;
export type LaunchStatusValue = (typeof LAUNCH_STATUSES)[number];

export const LAUNCH_COMMERCIAL_BASES = ['EDITORIAL', 'AFFILIATE', 'SPONSORED'] as const;
export type LaunchCommercialBasisValue = (typeof LAUNCH_COMMERCIAL_BASES)[number];

export const LAUNCH_STAGE_LABELS: Record<LaunchStageValue, string> = {
  COMING_SOON: 'Coming soon',
  JUST_LAUNCHED: 'Just launched',
  AVAILABLE: 'Available now',
};

export const LAUNCH_STATUS_LABELS: Record<LaunchStatusValue, string> = {
  DRAFT: 'Draft',
  PUBLISHED: 'Published',
  ARCHIVED: 'Archived',
};

const httpUrlSchema = z
  .string()
  .trim()
  .max(2048, 'URL is too long')
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Enter a valid http:// or https:// URL' }
  );

const optionalHttpUrlSchema = z
  .string()
  .trim()
  .max(2048, 'URL is too long')
  .refine(
    (val) => {
      if (!val) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Enter a valid http:// or https:// URL' }
  );

export const featureItemSchema = z.object({
  title: z.string().trim().min(1, 'Feature title is required').max(120),
  detail: z.string().trim().min(1, 'Feature detail is required').max(500),
});

export const specItemSchema = z.object({
  label: z.string().trim().min(1, 'Spec label is required').max(80),
  value: z.string().trim().min(1, 'Spec value is required').max(200),
});

export const galleryImageSchema = z.object({
  url: httpUrlSchema,
  alt: z.string().trim().min(1, 'Alt text is required').max(200),
});

export const launchFormSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(150),
    slug: z
      .string()
      .trim()
      .max(80)
      .refine((v) => v === '' || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v), {
        message: 'Slug must use lowercase letters, numbers and hyphens',
      }),
    tagline: z.string().trim().min(1, 'Tagline is required').max(240),
    descriptionText: z.string().trim().max(15000),
    merchantId: z.string().trim().min(1, 'Select a merchant'),
    categoryId: z.string().trim(),
    launchStage: z.enum(LAUNCH_STAGES),
    launchDate: z
      .string()
      .trim()
      .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), {
        message: 'Use YYYY-MM-DD date format',
      }),
    keyFeatures: z.array(featureItemSchema).max(20),
    specs: z.array(specItemSchema).max(30),
    priceAmount: z
      .string()
      .trim()
      .refine((v) => v === '' || (/^\d+(?:\.\d{1,2})?$/.test(v) && Number(v) >= 0), {
        message: 'Enter a non-negative price (e.g. 49.99)',
      }),
    currency: z
      .string()
      .trim()
      .refine((v) => v === '' || /^[A-Za-z]{3}$/.test(v), {
        message: 'Use a 3-letter currency code (e.g. GBP)',
      }),
    heroImageUrl: optionalHttpUrlSchema,
    heroImageAlt: z.string().trim().max(200),
    galleryImages: z.array(galleryImageSchema).max(12),
    ctaUrl: httpUrlSchema,
    ctaLabel: z.string().trim().min(1, 'Button label is required').max(60),
    commercialBasis: z.enum(LAUNCH_COMMERCIAL_BASES),
    featured: z.boolean(),
    promoteInBanner: z.boolean(),
  })
  .superRefine((data, ctx) => {
    const hasPrice = data.priceAmount !== '';
    const hasCurrency = data.currency !== '';
    if (hasPrice !== hasCurrency) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [hasPrice ? 'currency' : 'priceAmount'],
        message: 'Provide both price and currency, or leave both blank',
      });
    }
  });

export type LaunchFormValues = z.infer<typeof launchFormSchema>;

export function emptyLaunchFormValues(): LaunchFormValues {
  return {
    title: '',
    slug: '',
    tagline: '',
    descriptionText: '',
    merchantId: '',
    categoryId: '',
    launchStage: 'JUST_LAUNCHED',
    launchDate: '',
    keyFeatures: [],
    specs: [],
    priceAmount: '',
    currency: '',
    heroImageUrl: '',
    heroImageAlt: '',
    galleryImages: [],
    ctaUrl: '',
    ctaLabel: 'Explore launch',
    commercialBasis: 'EDITORIAL',
    featured: false,
    promoteInBanner: false,
  };
}

export function splitDescriptionParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function parsePriceToMinor(amount: string): number | null {
  const trimmed = amount.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

export function formatMinorPrice(
  priceMinor: number | null | undefined,
  currency: string | null | undefined
): string | null {
  if (priceMinor == null || !currency) return null;
  try {
    return new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: priceMinor % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(priceMinor / 100);
  } catch {
    return `${(priceMinor / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

export const formatLaunchPrice = formatMinorPrice;

export function isLaunchStatus(value: string | undefined): value is LaunchStatusValue {
  return LAUNCH_STATUSES.includes(value as LaunchStatusValue);
}

export function isLaunchStage(value: string | undefined): value is LaunchStageValue {
  return LAUNCH_STAGES.includes(value as LaunchStageValue);
}
