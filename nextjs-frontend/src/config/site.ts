/**
 * Single source of truth for brand strings. Everything that needs the app name,
 * description, URL or support email (metadata, manifest, logger, admin settings, seed scripts)
 * reads it from here. The backend's 2FA issuer is its own `TOTP_ISSUER` setting; keep the two equal.
 */
export const PRODUCTION_SITE_URL = 'https://www.grabyourperks.co.uk';

export const siteConfig = {
  name: process.env.NEXT_PUBLIC_APP_NAME || 'GrabYourPerks',
  description:
    'Discover UK freebies, free samples, vouchers and new brand launches, with postage, card requirements and terms shown before you click.',
  keywords: [
    'UK freebies',
    'free samples UK',
    'vouchers UK',
    'free trials',
    'product launches',
    'UK offers',
  ],
  tagline: 'Good perks, terms upfront.',
  url:
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.NODE_ENV === 'production'
      ? PRODUCTION_SITE_URL
      : 'http://localhost:3000'),
  supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || 'support@example.com',
  ogImage: '/opengraph-image',
  logo: '/icon.png',
};

export type SiteConfig = typeof siteConfig;
