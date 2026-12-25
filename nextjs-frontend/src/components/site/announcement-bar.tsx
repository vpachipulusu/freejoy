import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Spark } from './brand-mark';

export interface BannerLaunchPromotion {
  slug: string;
  title: string;
  merchantName: string;
}

interface AnnouncementBarProps {
  promotedLaunch?: BannerLaunchPromotion | null;
}

/**
 * Mint strip above the header (design screens 01-07). Highlights a promoted merchant product
 * launch when one is active, falling back to static copy when none is promoted or if the backend
 * is unavailable.
 */
export function AnnouncementBar({ promotedLaunch = null }: AnnouncementBarProps) {
  if (promotedLaunch) {
    return (
      <div className="bg-accent text-accent-ink">
        <p className="mx-auto flex max-w-content items-center justify-center gap-2 px-4 py-2 text-center text-xs font-semibold sm:text-sm">
          <Spark className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
          <span className="truncate">
            New launch: <strong>{promotedLaunch.title}</strong> by {promotedLaunch.merchantName}
          </span>
          <Link
            href={`/launches/${promotedLaunch.slug}`}
            className="inline-flex shrink-0 items-center gap-1 underline underline-offset-4 hover:opacity-80"
          >
            Explore
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="bg-accent text-accent-ink">
      <p className="mx-auto flex max-w-content items-center justify-center gap-2 px-4 py-2 text-center text-xs font-semibold uppercase tracking-wide sm:text-sm sm:normal-case sm:tracking-normal">
        <Spark className="hidden h-3.5 w-3.5 sm:block" />
        <span className="sm:hidden">Free samples, trials and offers.</span>
        <span className="hidden sm:inline">
          UK samples, trials and offers, with the terms in plain words.
        </span>
      </p>
    </div>
  );
}
