import Link from 'next/link';
import { ArrowRight, Bell, Check } from 'lucide-react';
import { Spark } from '@/components/site/brand-mark';

const ALERT_BENEFITS = [
  'Pick your categories',
  'Unsubscribe from any email',
  'UK offers only',
] as const;

/**
 * Mint sign-up band. It only links to /alerts, where the visitor picks categories, ticks consent and
 * starts the double opt-in. It collects no address itself, so none is ever put in a page address.
 */
export function NewsletterBand() {
  return (
    <section
      aria-labelledby="newsletter-heading"
      className="editorial-band-surface relative mt-14 overflow-hidden rounded-editorial border border-border/70 px-6 py-8 shadow-editorial sm:px-10 sm:py-11 lg:px-12"
    >
      <Spark className="absolute right-[16%] top-4 hidden h-8 w-8 text-cta lg:block" />
      <Spark className="absolute bottom-4 right-[6%] hidden h-5 w-5 text-accent-ink/70 lg:block" />
      <div className="grid items-center gap-8 lg:grid-cols-[1.2fr_0.8fr]">
        <div>
          <p className="inline-flex items-center gap-2 rounded-pill border border-border/60 bg-card/85 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-accent-ink shadow-sm">
            <Bell className="h-3.5 w-3.5 text-cta" aria-hidden="true" />
            Free email alerts
          </p>
          <h2
            id="newsletter-heading"
            className="mt-4 font-display text-2xl font-extrabold tracking-tight text-good-foreground sm:text-3xl"
          >
            Make your inbox a happier place.
          </h2>
          <p className="mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground sm:text-base">
            Alerts about offers in the categories you choose.
          </p>
          <ul className="mt-4 flex flex-wrap gap-2">
            {ALERT_BENEFITS.map((benefit) => (
              <li
                key={benefit}
                className="inline-flex items-center gap-1.5 rounded-pill border border-border/60 bg-card/80 px-3 py-1 text-xs font-semibold text-foreground"
              >
                <Check
                  className="h-3.5 w-3.5 text-accent-ink"
                  strokeWidth={2.5}
                  aria-hidden="true"
                />
                {benefit}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-card border border-border/60 bg-card/85 p-5 shadow-card backdrop-blur-sm sm:p-6">
          <Link
            href="/alerts"
            className="group inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-pill bg-cta px-6 text-base font-bold text-cta-foreground shadow-pill transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-px hover:bg-cta-hover hover:shadow-card sm:w-auto"
          >
            Get free alerts
            <ArrowRight
              className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Link>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Only the alerts you choose. Unsubscribe from any email. See{' '}
            <Link href="/privacy" className="font-semibold text-foreground underline">
              privacy details
            </Link>
            .
          </p>
        </div>
      </div>
    </section>
  );
}
