import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Calendar, CheckCircle2, ChevronRight, ExternalLink, Info, Rocket } from 'lucide-react';
import { LaunchCard } from '@/components/launches/launch-card';
import { formatLaunchPrice, LAUNCH_STAGE_LABELS } from '@/lib/admin-catalogue/launch-schema';
import {
  fetchLaunchBySlug,
  type PublicLaunchData,
  type PublicLaunchDetail,
} from '@/lib/api/launches';
import { CATALOGUE_UNAVAILABLE_MESSAGE, CatalogueUnavailableError } from '@/lib/catalogue/errors';
import { openGraphFor, twitterFor } from '@/lib/seo/metadata';
import { absoluteUrl } from '@/lib/seo/urls';

export const dynamic = 'force-dynamic';

type PageParams = Promise<{ slug: string }>;

function formatLaunchDate(isoDate: string | null | undefined): string | null {
  if (!isoDate) return null;
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(parsed);
}

function buildProductJsonLd(launch: PublicLaunchData): string {
  const payload: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: launch.title,
    description: launch.tagline,
    url: absoluteUrl(`/launches/${launch.slug}`),
    brand: {
      '@type': 'Brand',
      name: launch.merchant.name,
    },
  };

  if (launch.hero_image_url) {
    payload.image = [launch.hero_image_url, ...launch.gallery_images.map((img) => img.url)];
  }

  if (launch.price_minor != null && launch.currency) {
    payload.offers = {
      '@type': 'Offer',
      price: (launch.price_minor / 100).toFixed(2),
      priceCurrency: launch.currency,
      url: launch.cta_url,
      availability:
        launch.launch_stage === 'COMING_SOON'
          ? 'https://schema.org/PreOrder'
          : 'https://schema.org/InStock',
    };
  }

  return JSON.stringify(payload).replace(/</g, '\\u003c');
}

export async function generateMetadata({ params }: { params: PageParams }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const detail = await fetchLaunchBySlug(slug);
    if (!detail) {
      return { title: 'Launch not found', robots: { index: false, follow: false } };
    }
    const { launch } = detail;
    const ogTitle = `${launch.title} — ${launch.merchant.name}`;
    const path = `/launches/${launch.slug}`;
    return {
      title: `${launch.title} by ${launch.merchant.name}`,
      description: launch.tagline,
      alternates: { canonical: path },
      openGraph: openGraphFor({
        title: ogTitle,
        description: launch.tagline,
        path,
        type: 'article',
        images: launch.hero_image_url ? [{ url: launch.hero_image_url }] : undefined,
      }),
      twitter: twitterFor({
        title: ogTitle,
        description: launch.tagline,
        images: launch.hero_image_url ? [launch.hero_image_url] : undefined,
      }),
    };
  } catch {
    return {
      title: 'Product Launch',
      robots: { index: false, follow: false },
    };
  }
}

export default async function LaunchDetailPage({ params }: { params: PageParams }) {
  const { slug } = await params;

  let detail: PublicLaunchDetail | null;
  try {
    detail = await fetchLaunchBySlug(slug);
  } catch (error) {
    if (!(error instanceof CatalogueUnavailableError)) throw error;
    return (
      <section className="mx-auto max-w-content px-4 py-8 sm:px-6">
        <div className="rounded-editorial border border-border bg-card p-6 shadow-card sm:p-8">
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">
            Product launch unavailable
          </h1>
          <p
            role="alert"
            className="mt-4 rounded-card border border-border bg-secondary/70 p-4 text-sm text-foreground"
          >
            {CATALOGUE_UNAVAILABLE_MESSAGE}
          </p>
          <Link
            href="/launches"
            className="mt-5 inline-flex min-h-11 items-center rounded-pill bg-cta px-5 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
          >
            Back to all launches
          </Link>
        </div>
      </section>
    );
  }

  if (!detail) {
    notFound();
  }

  const { launch, related } = detail;

  const price = formatLaunchPrice(launch.price_minor, launch.currency);
  const formattedDate = formatLaunchDate(launch.launch_date);
  const ctaRel = launch.is_sponsored ? 'noopener noreferrer sponsored' : 'noopener noreferrer';

  return (
    <div className="mx-auto max-w-content px-4 py-8 sm:px-6">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: buildProductJsonLd(launch) }}
      />

      <nav
        aria-label="Breadcrumb"
        className="mb-6 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-muted-foreground"
      >
        <Link href="/" className="hover:text-foreground hover:underline">
          Home
        </Link>
        <ChevronRight aria-hidden="true" className="size-3.5" />
        <Link href="/launches" className="hover:text-foreground hover:underline">
          Product Launches
        </Link>
        <ChevronRight aria-hidden="true" className="size-3.5" />
        <span aria-current="page" className="text-foreground">
          {launch.title}
        </span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-[1.15fr_1fr] lg:items-start">
        <div className="space-y-4">
          <div className="overflow-hidden rounded-editorial border border-border bg-muted/40 shadow-card">
            {launch.hero_image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={launch.hero_image_url}
                alt={launch.hero_image_alt || launch.title}
                className="aspect-[16/10] w-full object-cover"
              />
            ) : (
              <div className="flex aspect-[16/10] w-full items-center justify-center bg-secondary/60 text-muted-foreground">
                <Rocket aria-hidden="true" className="size-16 opacity-40" />
              </div>
            )}
          </div>

          {launch.gallery_images.length > 0 ? (
            <ul
              aria-label="Product gallery"
              className="grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3"
            >
              {launch.gallery_images.map((image, index) => (
                <li
                  key={`${image.url}-${index}`}
                  className="overflow-hidden rounded-card border border-border bg-muted/30"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={image.url}
                    alt={image.alt || `${launch.title} image ${index + 1}`}
                    loading="lazy"
                    className="aspect-[4/3] w-full object-cover"
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div className="rounded-editorial border border-border bg-card p-6 shadow-card sm:p-8">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-pill bg-accent px-3 py-1 text-xs font-bold uppercase tracking-wide text-accent-ink">
              {LAUNCH_STAGE_LABELS[launch.launch_stage]}
            </span>
            {launch.is_sponsored ? (
              <span className="inline-flex items-center rounded-pill border border-border bg-muted px-3 py-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Sponsored
              </span>
            ) : null}
            {launch.category ? (
              <Link
                href={`/launches?category=${encodeURIComponent(launch.category.slug)}`}
                className="inline-flex items-center rounded-pill border border-border px-3 py-1 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {launch.category.name}
              </Link>
            ) : null}
          </div>

          <p className="mt-4 text-sm font-semibold text-muted-foreground">
            By{' '}
            <Link
              href={`/launches?merchant=${encodeURIComponent(launch.merchant.slug)}`}
              className="text-foreground underline underline-offset-4 hover:text-accent-ink"
            >
              {launch.merchant.name}
            </Link>
          </p>

          <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
            {launch.title}
          </h1>

          <p className="mt-3 text-base leading-relaxed text-muted-foreground">{launch.tagline}</p>

          <div className="mt-5 flex flex-wrap items-center gap-4 border-y border-border py-4">
            {price ? (
              <div>
                <span className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Guide price
                </span>
                <span className="font-display text-2xl font-extrabold text-foreground">
                  {price}
                </span>
              </div>
            ) : null}
            {formattedDate ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Calendar aria-hidden="true" className="size-4 shrink-0 text-accent-ink" />
                <span>
                  {launch.launch_stage === 'COMING_SOON' ? 'Launching' : 'Launched'}{' '}
                  <strong className="font-semibold text-foreground">{formattedDate}</strong>
                </span>
              </div>
            ) : null}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <a
              href={launch.cta_url}
              target="_blank"
              rel={ctaRel}
              className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-pill bg-cta px-6 text-sm font-bold text-cta-foreground shadow-pill transition-colors hover:bg-cta-hover"
            >
              {launch.cta_label}
              <ExternalLink aria-hidden="true" className="size-4" />
            </a>
          </div>

          <div className="mt-5 flex items-start gap-2.5 rounded-card border border-border/80 bg-secondary/40 p-3.5 text-xs leading-relaxed text-muted-foreground">
            <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent-ink" />
            <p>
              {launch.is_sponsored
                ? `This product launch is a sponsored showcase paid for by ${launch.merchant.name}. `
                : `This product launch is featured from ${launch.merchant.name}. `}
              You will be taken to the merchant&apos;s website to view availability and full terms.{' '}
              <Link
                href="/affiliate-disclosure"
                className="font-semibold underline underline-offset-4"
              >
                How GrabYourPerks makes money
              </Link>
              .
            </p>
          </div>
        </div>
      </div>

      {launch.description.length > 0 ? (
        <section aria-labelledby="launch-overview-heading" className="mt-12">
          <h2
            id="launch-overview-heading"
            className="font-display text-2xl font-extrabold tracking-tight text-foreground"
          >
            Overview
          </h2>
          <div className="mt-4 max-w-3xl space-y-4 text-base leading-relaxed text-muted-foreground">
            {launch.description.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
        </section>
      ) : null}

      {launch.key_features.length > 0 ? (
        <section aria-labelledby="launch-features-heading" className="mt-12">
          <h2
            id="launch-features-heading"
            className="font-display text-2xl font-extrabold tracking-tight text-foreground"
          >
            Key features
          </h2>
          <ul className="mt-5 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {launch.key_features.map((feature, index) => (
              <li
                key={`${feature.title}-${index}`}
                className="rounded-card border border-border bg-card p-5 shadow-sm"
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2
                    aria-hidden="true"
                    className="mt-0.5 size-5 shrink-0 text-accent-ink"
                  />
                  <div>
                    <h3 className="font-display text-base font-bold text-foreground">
                      {feature.title}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {feature.detail}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {launch.specs.length > 0 ? (
        <section aria-labelledby="launch-specs-heading" className="mt-12">
          <h2
            id="launch-specs-heading"
            className="font-display text-2xl font-extrabold tracking-tight text-foreground"
          >
            Specifications
          </h2>
          <div className="mt-4 overflow-hidden rounded-card border border-border bg-card shadow-sm">
            <dl className="divide-y divide-border">
              {launch.specs.map((spec, index) => (
                <div
                  key={`${spec.label}-${index}`}
                  className="grid gap-1 px-5 py-3.5 sm:grid-cols-[14rem_1fr] sm:gap-4"
                >
                  <dt className="text-sm font-semibold text-muted-foreground">{spec.label}</dt>
                  <dd className="text-sm font-medium text-foreground">{spec.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      ) : null}

      {related.length > 0 ? (
        <section
          aria-labelledby="related-launches-heading"
          className="mt-14 border-t border-border pt-10"
        >
          <div className="flex items-center justify-between gap-4">
            <h2
              id="related-launches-heading"
              className="font-display text-2xl font-extrabold tracking-tight text-foreground"
            >
              More product launches
            </h2>
            <Link href="/launches" className="text-sm font-bold text-accent-ink hover:underline">
              View all launches
            </Link>
          </div>
          <ul className="mt-5 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {related.map((item) => (
              <li key={item.id}>
                <LaunchCard launch={item} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
