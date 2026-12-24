'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { offerTypeLabel } from '@/lib/admin-catalogue/offer-labels';
import type { CommercialBasisValue } from '@/lib/admin-catalogue/offer-schema';
import type { OfferRowView } from '@/lib/admin-catalogue/offer-view';
import {
  bulkPublishOffersAction,
  prepareOffersBulkPublishAction,
  type OfferBulkPublishReview,
  type OfferBulkPublishItemResult,
} from '@/app/actions/admin/offer-actions';
import { formatAdminDate } from '../_components/format-admin-date';
import { Spinner } from '@/components/ui/spinner';
import { OfferImportBadge } from './_components/offer-import-badge';
import { OfferRowActions } from './_components/offer-row-actions';
import { OfferStatusPill } from './_components/offer-status-pill';

export type OfferTableRow = OfferRowView & { categoryName: string; merchantName: string };

export const OFFERS_COLUMNS = ['Offer', 'Category', 'Status', 'Verified', 'Actions'];
const COMMERCIAL_BASIS_OPTIONS: { value: CommercialBasisValue; label: string }[] = [
  { value: 'EDITORIAL', label: 'Editorial' },
  { value: 'AFFILIATE', label: 'Affiliate' },
  { value: 'SPONSORED', label: 'Sponsored' },
];

function isSelectable(row: OfferTableRow): boolean {
  return row.status === 'DRAFT' || row.status === 'EXPIRED';
}

function VerifiedCell({ value }: { value: string | null }) {
  const formatted = value ? formatAdminDate(value) : '';
  if (formatted) return <span className="text-muted-foreground">{formatted}</span>;
  return <span className="text-warn-foreground">Not verified</span>;
}

/** The offers list. Below 640px each row stacks and every cell names its column. */
export function OffersTable({ rows }: { rows: OfferTableRow[] }) {
  const router = useRouter();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [preparedOffers, setPreparedOffers] = useState<OfferBulkPublishReview[] | null>(null);
  const [basisChoices, setBasisChoices] = useState<Record<string, CommercialBasisValue>>({});
  const [offerTitles, setOfferTitles] = useState<Record<string, string>>({});
  const [results, setResults] = useState<OfferBulkPublishItemResult[] | null>(null);
  const [message, setMessage] = useState('');
  const [pending, startTransition] = useTransition();
  const [publishing, startPublishingTransition] = useTransition();
  const busy = pending || publishing;
  const selectableRows = rows.filter(isSelectable);
  const selectedRows = selectableRows.filter((row) => selectedIds.includes(row.id));
  const allSelected = selectableRows.length > 0 && selectedRows.length === selectableRows.length;
  const missingBasis = Boolean(
    preparedOffers?.some((offer) => offer.needsBasisConfirmation && !basisChoices[offer.id])
  );
  const preparedIsStale = Boolean(
    preparedOffers?.some((offer) => {
      const row = rows.find((current) => current.id === offer.id);
      return !row || row.status !== offer.status || row.updatedAt !== offer.updatedAt;
    })
  );

  function updateSelection(offerId: string, selected: boolean) {
    setSelectedIds((current) =>
      selected ? Array.from(new Set([...current, offerId])) : current.filter((id) => id !== offerId)
    );
    setPreparedOffers(null);
    setBasisChoices({});
    setOfferTitles({});
    setResults(null);
    setMessage('');
  }

  function togglePageSelection() {
    setSelectedIds(allSelected ? [] : selectableRows.map((row) => row.id));
    setPreparedOffers(null);
    setBasisChoices({});
    setOfferTitles({});
    setResults(null);
    setMessage('');
  }

  function prepareSelected() {
    setMessage('');
    startTransition(async () => {
      const prepared = await prepareOffersBulkPublishAction(selectedRows.map((row) => row.id));
      if (!prepared.success) {
        setMessage(prepared.error);
        return;
      }
      setPreparedOffers(prepared.data);
      setBasisChoices({});
      setOfferTitles(Object.fromEntries(prepared.data.map((offer) => [offer.id, offer.title])));
      setResults(null);
    });
  }

  function publishSelected() {
    if (preparedIsStale) {
      setMessage('The offer list changed after review. Prepare the selected offers again.');
      return;
    }
    if (!preparedOffers || missingBasis) {
      setMessage('Choose a commercial basis for each offer that needs confirmation.');
      return;
    }
    setMessage('');
    startPublishingTransition(async () => {
      const published = await bulkPublishOffersAction(
        preparedOffers.map((offer) => ({
          offerId: offer.id,
          reviewToken: offer.reviewToken,
          ...(offer.needsBasisConfirmation ? { commercialBasis: basisChoices[offer.id] } : {}),
        }))
      );
      if (!published.success) {
        setMessage(published.error);
        return;
      }
      setPreparedOffers(null);
      setBasisChoices({});
      setSelectedIds([]);
      setResults(published.data.items);
      router.refresh();
    });
  }

  return (
    <>
      {selectableRows.length > 0 ? (
        <div
          className="mb-4 flex flex-wrap items-center gap-3"
          role="group"
          aria-label="Bulk offer publishing"
        >
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium"
            disabled={busy}
            onClick={togglePageSelection}
          >
            {allSelected ? 'Clear selection' : 'Select all eligible offers on this page'}
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground"
            disabled={busy || selectedRows.length === 0}
            onClick={prepareSelected}
          >
            Review selected offers
          </button>
          <span className="text-sm text-muted-foreground" aria-live="polite">
            {selectedRows.length} selected
          </span>
          {selectedRows.length > 0 ? (
            <p className="basis-full text-sm text-muted-foreground">
              Source URLs and eligible direct merchant links are checked before verification;
              affiliate-network tracking links are never opened.
            </p>
          ) : null}
        </div>
      ) : null}
      {message ? (
        <p role="alert" className="mb-4 text-sm">
          {message}
        </p>
      ) : null}
      {preparedOffers ? (
        <section
          aria-labelledby="bulk-offer-confirm-heading"
          className="mb-5 grid gap-3 rounded-md border p-4"
        >
          <h3 id="bulk-offer-confirm-heading" className="font-semibold">
            Review selected offers
          </h3>
          <p className="text-sm text-muted-foreground">
            Confirm the commercial basis for each offer that needs it.
          </p>
          <p className="text-sm text-muted-foreground">
            Selected offers are checked, marked verified and published together when eligible.
          </p>
          {preparedIsStale ? (
            <p role="status" className="text-sm text-warn-foreground">
              The offer list changed after review. Prepare the selected offers again.
            </p>
          ) : null}
          <ul className="grid gap-3">
            {preparedOffers.map((offer) => (
              <li key={offer.id} className="rounded-md border p-3">
                <p className="font-medium">{offer.title}</p>
                <p className="text-sm text-muted-foreground">Current status: {offer.status}</p>
                {offer.needsBasisConfirmation ? (
                  <fieldset
                    className="mt-3 grid gap-2 sm:grid-cols-3"
                    aria-label={`Commercial basis for ${offer.title}`}
                  >
                    <legend className="mb-1 text-sm font-medium">
                      {offer.basisIsPlaceholder
                        ? 'Choose the commercial basis'
                        : 'Confirm the commercial basis'}
                    </legend>
                    {COMMERCIAL_BASIS_OPTIONS.map((option) => (
                      <label key={option.value} className="inline-flex min-h-11 items-center gap-2">
                        <input
                          type="radio"
                          name={`commercial-basis-${offer.id}`}
                          value={option.value}
                          required
                          checked={basisChoices[offer.id] === option.value}
                          onChange={() =>
                            setBasisChoices((current) => ({
                              ...current,
                              [offer.id]: option.value,
                            }))
                          }
                        />
                        {option.label}
                      </label>
                    ))}
                  </fieldset>
                ) : null}
              </li>
            ))}
          </ul>
          {missingBasis ? (
            <p role="status" className="text-sm text-warn-foreground">
              Choose a commercial basis for every offer that needs confirmation.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground"
              disabled={busy || missingBasis || preparedIsStale}
              aria-busy={publishing}
              onClick={publishSelected}
            >
              {publishing ? (
                <span role="status" className="inline-flex items-center gap-2">
                  <Spinner size="sm" decorative />
                  Checking links, verifying and publishing selected offers
                </span>
              ) : (
                'Check links, verify and publish selected offers'
              )}
            </button>
            <button
              type="button"
              className="inline-flex min-h-11 items-center rounded-md border px-4 font-medium"
              disabled={busy}
              onClick={() => {
                setPreparedOffers(null);
                setBasisChoices({});
              }}
            >
              Cancel
            </button>
          </div>
        </section>
      ) : null}
      {results ? (
        <ul className="mb-4 grid gap-1" aria-live="polite">
          {results.map((result) => {
            const title = offerTitles[result.offerId] ?? result.offerId;
            return (
              <li
                key={result.offerId}
                role={result.success ? 'status' : 'alert'}
                className="text-sm"
              >
                {result.success ? `${title} published.` : `${title}: ${result.error}`}
              </li>
            );
          })}
        </ul>
      ) : null}
      <Table stacked aria-labelledby="offers-heading">
        <TableHeader>
          <TableRow>
            <TableHead>Selection</TableHead>
            {OFFERS_COLUMNS.map((column) => (
              <TableHead key={column} className={column === 'Actions' ? 'text-right' : undefined}>
                {column}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell label="Select">
                {isSelectable(row) ? (
                  <label className="inline-flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.title}`}
                      checked={selectedIds.includes(row.id)}
                      disabled={busy}
                      onChange={(event) => updateSelection(row.id, event.target.checked)}
                    />
                    <span className="sr-only">Select {row.title}</span>
                  </label>
                ) : null}
              </TableCell>
              <TableCell className="max-sm:w-full">
                <Link
                  href={`/admin/offers/${row.id}`}
                  className="inline-flex min-h-11 items-center break-words font-medium underline-offset-4 hover:underline"
                >
                  {row.title}
                </Link>
                <div className="text-muted-foreground">
                  {row.merchantName} · {offerTypeLabel(row.offerType)}
                </div>
                <OfferImportBadge
                  importProvider={row.importProvider}
                  sourceChangedAt={row.sourceChangedAt}
                  partnerRef={row.partnerRef}
                />
              </TableCell>
              <TableCell label="Category" className="text-muted-foreground">
                {row.categoryName}
              </TableCell>
              <TableCell label="Status">
                <OfferStatusPill status={row.status} />
              </TableCell>
              <TableCell label="Verified">
                <VerifiedCell value={row.lastVerifiedAt} />
              </TableCell>
              <TableCell className="text-right">
                <div className="flex items-center justify-end gap-1">
                  {row.status === 'UNKNOWN' ? null : (
                    <OfferRowActions offerId={row.id} offerTitle={row.title} status={row.status} />
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
