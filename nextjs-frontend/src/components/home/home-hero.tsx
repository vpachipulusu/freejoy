import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { HomeHeroArt } from './home-hero-art';

const QUICK_BROWSE_TYPES = [
  { href: '/freebies?type=free_sample', label: 'Free samples' },
  { href: '/freebies?type=cashback', label: 'Cashback' },
  { href: '/freebies?type=voucher', label: 'Vouchers' },
  { href: '/freebies?type=competition', label: 'Competitions' },
] as const;

/** Cream editorial hero (design screens 01/05): copy, CTAs, quick-browse pills, and illustration. */
export function HomeHero({ demo }: { demo: boolean }) {
  return (
    <section
      aria-labelledby="home-hero-heading"
      className="editorial-hero-surface relative overflow-hidden rounded-editorial border border-border/70 px-5 py-8 shadow-editorial sm:px-10 sm:py-12 lg:px-14 lg:py-14"
    >
      <div className="grid items-center gap-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-10">
        <div>
          <p className="inline-flex items-center gap-2 rounded-pill border border-border/60 bg-card/90 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-accent-ink shadow-sm">
            <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-cta" />
            Samples, trials and offers
          </p>
          <h1
            id="home-hero-heading"
            className="mt-5 font-display text-[clamp(2.35rem,5vw+1rem,3.75rem)] font-extrabold leading-[1.06] tracking-tight text-foreground"
          >
            Small treats.
            <br />
            Big free energy.
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
            Discover freebies, samples and offers from brands you might like. All in one happy
            place.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/freebies"
              className="group inline-flex min-h-12 items-center gap-2 rounded-pill bg-cta px-6 text-base font-bold text-cta-foreground shadow-pill transition-[background-color,transform,box-shadow] duration-200 hover:-translate-y-px hover:bg-cta-hover hover:shadow-card"
            >
              Explore freebies
              <ArrowRight
                className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
            <Link
              href="/about#how-it-works"
              className="inline-flex min-h-12 items-center rounded-pill border border-border bg-card/95 px-6 text-base font-bold text-foreground shadow-sm transition-[background-color,border-color,transform] duration-200 hover:-translate-y-px hover:border-foreground/20 hover:bg-card"
            >
              How it works
            </Link>
          </div>
          <nav aria-label="Quick browse by offer type" className="mt-6">
            <ul className="flex flex-wrap items-center gap-2">
              {QUICK_BROWSE_TYPES.map(({ href, label }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="inline-flex min-h-11 items-center rounded-pill border border-border/80 bg-card/85 px-3.5 text-xs font-bold text-foreground shadow-sm transition-[background-color,border-color,transform] duration-200 hover:-translate-y-px hover:border-foreground/20 hover:bg-card"
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {demo && (
            <p className="mt-5 flex items-center gap-2 text-xs font-bold text-accent-ink">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-accent-ink" />
              Design preview with sample listings
            </p>
          )}
        </div>
        <div className="rounded-editorial border border-border/50 bg-card/45 p-3 shadow-card backdrop-blur-[2px] sm:p-4">
          <HomeHeroArt demo={demo} className="mx-auto w-4/5 max-w-sm lg:w-full lg:max-w-none" />
        </div>
      </div>
    </section>
  );
}
