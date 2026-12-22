import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { siteConfig } from '@/config/site';
import { isAlertsFormLive } from '@/lib/alerts/live';
import { BrandMark } from './brand-mark';
import { FOOTER_LINKS } from './nav-items';

const EXPLORE_LINKS = [
  { href: '/freebies', label: 'All freebies' },
  { href: '/freebies?sort=newest', label: 'Just added' },
  { href: '/products', label: 'Products' },
  { href: '/saved', label: 'Saved offers' },
  { href: '/about#how-it-works', label: 'How it works' },
] as const;

const OFFER_TYPE_LINKS = [
  { href: '/freebies?type=free_sample', label: 'Free samples' },
  { href: '/freebies?type=cashback', label: 'Cashback' },
  { href: '/freebies?type=voucher', label: 'Vouchers' },
  { href: '/freebies?type=competition', label: 'Competitions' },
] as const;

/** Structured editorial footer: brand intro, quick storefront links, alerts CTA, and policy links. */
export function SiteFooter() {
  const alertsLive = isAlertsFormLive();
  return (
    <footer className="mt-8 border-t border-border bg-card/60">
      <div className="mx-auto max-w-content px-4 py-12 sm:px-6">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
          <div className="space-y-4">
            <BrandMark />
            <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
              <span className="font-semibold text-foreground">grabyourperks</span> ·{' '}
              {siteConfig.tagline}
            </p>
            {alertsLive && (
              <div className="pt-1">
                <Link
                  href="/alerts"
                  className="group inline-flex min-h-11 items-center gap-2 rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-[background-color,transform] duration-200 hover:-translate-y-px hover:bg-cta-hover"
                >
                  Get free alerts
                  <ArrowRight
                    className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </div>
            )}
          </div>

          <nav aria-label="Explore GrabYourPerks">
            <p className="text-xs font-extrabold uppercase tracking-wider text-accent-ink">
              Explore
            </p>
            <ul className="mt-3 space-y-1 text-sm">
              {EXPLORE_LINKS.map(({ href, label }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="inline-flex min-h-11 items-center text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {label}
                  </Link>
                </li>
              ))}
              {!alertsLive && (
                <li>
                  <Link
                    href="/alerts"
                    className="inline-flex min-h-11 items-center text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Email alerts
                  </Link>
                </li>
              )}
            </ul>
          </nav>

          <nav aria-label="Offer types">
            <p className="text-xs font-extrabold uppercase tracking-wider text-accent-ink">
              Browse by type
            </p>
            <ul className="mt-3 space-y-1 text-sm">
              {OFFER_TYPE_LINKS.map(({ href, label }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="inline-flex min-h-11 items-center text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="mt-10 flex flex-col gap-4 border-t border-border pt-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            UK offers and deals — always check the brand&apos;s own terms before claiming.
          </p>
          <nav aria-label="Legal and about">
            <ul className="flex flex-wrap gap-x-1 gap-y-1">
              {FOOTER_LINKS.map(({ href, label }, index) => (
                <li key={href} className="flex items-center">
                  {index > 0 && (
                    <span aria-hidden="true" className="px-1 text-border">
                      •
                    </span>
                  )}
                  <Link
                    href={href}
                    className="inline-flex min-h-11 items-center rounded-pill px-1.5 transition-colors hover:text-foreground"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </div>
    </footer>
  );
}
