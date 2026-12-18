import Link from 'next/link';
import { ArrowRight, Rocket } from 'lucide-react';
import { LaunchCard, type LaunchCardItem } from '@/components/launches/launch-card';

interface ProductLaunchesBandProps {
  launches: readonly LaunchCardItem[];
}

/**
 * Homepage showcase band for published merchant product launches.
 * Renders cleanly when launches exist and omits itself when the list is empty.
 */
export function ProductLaunchesBand({ launches }: ProductLaunchesBandProps) {
  if (launches.length === 0) return null;

  return (
    <section aria-labelledby="product-launches-heading" className="pt-12">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-accent-ink">
            <Rocket aria-hidden="true" className="size-3.5" />
            Merchant spotlights
          </p>
          <h2
            id="product-launches-heading"
            className="mt-1 font-display text-2xl font-extrabold tracking-tight sm:text-3xl"
          >
            New Product Launches
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Fresh product releases from our partner merchants, with key features and specs upfront.
          </p>
        </div>
        <Link
          href="/launches"
          className="group inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-bold text-accent-ink hover:underline"
        >
          See all launches
          <ArrowRight
            aria-hidden="true"
            className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5"
          />
        </Link>
      </div>

      <ul className="mt-5 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 sm:gap-5 lg:grid-cols-4">
        {launches.map((launch) => (
          <li key={launch.id}>
            <LaunchCard launch={launch} />
          </li>
        ))}
      </ul>
    </section>
  );
}
