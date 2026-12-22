import Link from 'next/link';
import { ArrowRight, FileText } from 'lucide-react';

export function TrustStrip() {
  return (
    <section
      aria-labelledby="home-terms-heading"
      className="mt-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-editorial border border-border bg-good p-4 text-good-foreground sm:p-6"
    >
      <div className="flex items-start gap-3">
        <FileText className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
        <div>
          <h2 id="home-terms-heading" className="font-display text-xl font-extrabold">
            Good stuff. Terms upfront.
          </h2>
          <p className="mt-1 text-sm">
            See the offer type, eligibility and published conditions before you visit the brand.
          </p>
        </div>
      </div>
      <Link
        href="/about#how-it-works"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm font-bold underline underline-offset-4"
      >
        How it works <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </section>
  );
}
