import Link from 'next/link';
import { ArrowRight, Check, Rocket } from 'lucide-react';
import {
  formatLaunchPrice,
  LAUNCH_STAGE_LABELS,
  type LaunchStageValue,
} from '@/lib/admin-catalogue/launch-schema';

export interface LaunchCardItem {
  id: string;
  slug: string;
  title: string;
  tagline: string;
  launch_stage: LaunchStageValue;
  launch_date?: string | null;
  key_features: ReadonlyArray<{ title: string; detail: string }>;
  price_minor?: number | null;
  currency?: string | null;
  hero_image_url?: string | null;
  hero_image_alt?: string | null;
  is_sponsored: boolean;
  merchant: {
    name: string;
    slug: string;
  };
  category?: {
    name: string;
    slug: string;
  } | null;
}

const STAGE_BADGE_CLASSES: Record<LaunchStageValue, string> = {
  JUST_LAUNCHED: 'bg-accent text-accent-ink border-transparent',
  COMING_SOON: 'bg-secondary text-foreground border-border',
  AVAILABLE: 'bg-muted text-foreground border-border',
};

export function LaunchCard({ launch }: { launch: LaunchCardItem }) {
  const price = formatLaunchPrice(launch.price_minor, launch.currency);
  const topFeatures = launch.key_features.slice(0, 3);

  return (
    <article className="focus-proxy relative group flex h-full flex-col overflow-hidden rounded-card border border-border bg-card shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-editorial">
      <div className="relative aspect-[16/10] bg-muted/50">
        {launch.hero_image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={launch.hero_image_url}
            alt={launch.hero_image_alt || launch.title}
            loading="lazy"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-secondary/60 text-muted-foreground">
            <Rocket aria-hidden="true" className="size-10 opacity-50" />
          </div>
        )}
        <div className="absolute start-3 top-3 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded-pill border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide shadow-sm ${STAGE_BADGE_CLASSES[launch.launch_stage]}`}
          >
            {LAUNCH_STAGE_LABELS[launch.launch_stage]}
          </span>
          {launch.is_sponsored ? (
            <span className="inline-flex items-center rounded-pill border border-border bg-card/95 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground shadow-sm">
              Sponsored
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
          <span className="truncate">{launch.merchant.name}</span>
          {price ? <span className="shrink-0 font-bold text-foreground">{price}</span> : null}
        </div>

        <h3 className="mt-1.5 font-display text-lg font-extrabold leading-snug tracking-tight text-foreground">
          <Link href={`/launches/${launch.slug}`} className="after:absolute after:inset-0 hover:underline">
            {launch.title}
          </Link>
        </h3>

        <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{launch.tagline}</p>

        {topFeatures.length > 0 ? (
          <ul className="mt-4 space-y-1.5 border-t border-border/70 pt-3 text-xs text-muted-foreground">
            {topFeatures.map((feature, index) => (
              <li key={`${feature.title}-${index}`} className="flex items-start gap-1.5">
                <Check
                  aria-hidden="true"
                  className="mt-0.5 size-3.5 shrink-0 text-accent-ink"
                />
                <span className="line-clamp-1 font-medium text-foreground">{feature.title}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-auto pt-4">
          <span className="inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-accent-ink group-hover:underline">
            View launch details
            <ArrowRight
              aria-hidden="true"
              className="size-4 transition-transform duration-200 group-hover:translate-x-0.5"
            />
          </span>
        </div>
      </div>
    </article>
  );
}
