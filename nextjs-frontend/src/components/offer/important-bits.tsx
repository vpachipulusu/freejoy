import type { Offer } from '@/lib/catalogue/types';
import { formatIsoDate, postageText, showPostage } from './offer-format';

interface ImportantBitsProps {
  offer: Offer;
}

interface Row {
  label: string;
  body: React.ReactNode;
}

function buildRows(offer: Offer): Row[] {
  const rows: Row[] = [{ label: 'Eligibility', body: <p>{offer.eligibility}</p> }];
  const hasPostage = showPostage(offer);
  if (hasPostage || offer.requiresCard) {
    rows.push({
      label: 'Postage & payment',
      body: (
        <>
          {hasPostage && <p>Postage: {postageText(offer.postage)}.</p>}
          {offer.requiresCard && <p className="mt-1">A payment card is required to start.</p>}
        </>
      ),
    });
  }
  rows.push({
    label: 'Availability',
    body: (
      <>
        {offer.endAt && (
          <p className="mb-1 font-semibold">
            Ends <time dateTime={offer.endAt}>{formatIsoDate(offer.endAt)}</time>
          </p>
        )}
        <p>{offer.availability}</p>
      </>
    ),
  });
  return rows;
}

/** White callout card with a definition grid: label/value rows on phones, tinted tiles from 768px. */
export function ImportantBits({ offer }: ImportantBitsProps) {
  const rows = buildRows(offer);
  const description = offer.description.filter(
    (paragraph) => paragraph.trim() && paragraph.trim() !== offer.summary.trim()
  );
  return (
    <section
      aria-labelledby="important-bits-heading"
      className="rounded-editorial border border-border bg-card p-5 shadow-card sm:p-8"
    >
      <h2
        id="important-bits-heading"
        className="font-display text-2xl font-extrabold tracking-tight"
      >
        The important bits
      </h2>
      {description.length > 0 && (
        <div className="mt-3 max-w-prose space-y-3 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          {description.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
      )}
      <dl className="mt-5 grid gap-y-4 md:grid-cols-3 md:gap-5">
        {rows.map((row) => (
          <div
            key={row.label}
            className="grid min-w-0 gap-1 border-b border-border pb-4 last:border-b-0 last:pb-0 md:block md:rounded-input md:border md:border-border/60 md:bg-background/70 md:p-4 md:last:border-b md:last:pb-4"
          >
            <dt className="text-xs font-extrabold uppercase tracking-wider text-accent-ink">
              {row.label}
            </dt>
            <dd className="text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere] md:mt-2">
              {row.body}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
