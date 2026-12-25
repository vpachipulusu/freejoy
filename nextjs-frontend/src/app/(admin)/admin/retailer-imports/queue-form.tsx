'use client';

import Link from 'next/link';
import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import { enqueueRetailerRunAction } from '@/app/actions/admin/retailer-imports-actions';
import { Button } from '@/components/ui/button';
import {
  RETAILER_MODE_LABELS,
  RETAILER_RUN_MODES,
  retailerRunHref,
  type RetailerRunMode,
} from '@/lib/admin-catalogue/retailer-imports';
import { settleAction } from '@/lib/admin-catalogue/settle-action';

type Result = Awaited<ReturnType<typeof enqueueRetailerRunAction>>;

export function RetailerQueueForm({
  retailers,
}: {
  retailers: readonly { id: string; name: string }[];
}) {
  const id = useId();
  const [mode, setMode] = useState<RetailerRunMode>('discover');
  const [dryRun, setDryRun] = useState(true);
  const [selectSubset, setSelectSubset] = useState(false);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Result | null>(null);
  const inFlight = useRef(false);
  const requestIds = useRef(new Map<string, string>());

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = new FormData(event.currentTarget);
    const selected = new Set(form.getAll('retailer_ids'));
    const targets = retailers
      .filter((retailer) => !selectSubset || selected.has(retailer.id))
      .map((retailer) => retailer.id)
      .sort();
    if (targets.length === 0) {
      setResult({ success: false, error: 'Select at least one retailer to queue a run.' });
      return;
    }
    // Pin the visible scope for live runs so a newly enabled retailer is not added on the server.
    const input = {
      mode,
      dry_run: dryRun,
      retailer_ids: dryRun && !selectSubset ? null : targets,
    };
    const key = JSON.stringify(input);
    inFlight.current = true;
    setResult(null);
    startTransition(async () => {
      const response = await settleAction(() => {
        const request_id = requestIds.current.get(key) ?? crypto.randomUUID();
        requestIds.current.set(key, request_id);
        return enqueueRetailerRunAction({ ...input, request_id });
      });
      if (response.success) requestIds.current.delete(key);
      inFlight.current = false;
      setResult(response);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={pending} className="space-y-4">
        <div className="grid gap-1">
          <label htmlFor={`${id}-mode`} className="text-sm font-medium">
            Run mode
          </label>
          <select
            id={`${id}-mode`}
            value={mode}
            onChange={(event) => {
              const nextMode = RETAILER_RUN_MODES.find((option) => option === event.target.value);
              if (!nextMode) return;
              setMode(nextMode);
              setDryRun(true);
            }}
            className="min-h-11 w-full max-w-sm rounded-md border bg-background px-3 text-sm"
          >
            {RETAILER_RUN_MODES.map((option) => (
              <option key={option} value={option}>
                {RETAILER_MODE_LABELS[option]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={dryRun}
              aria-describedby={`${id}-dry-hint`}
              onChange={(event) => setDryRun(event.target.checked)}
            />
            Dry run (no catalogue changes)
          </label>
          <p id={`${id}-dry-hint`} className="text-sm text-muted-foreground">
            {mode === 'discover'
              ? dryRun
                ? 'Turn off dry run to import eligible items as drafts.'
                : 'This run can create drafts for review; it does not publish items.'
              : 'Only published offers, vouchers and freebies are validated, not launches.'}
            {mode === 'validate_published' &&
              (dryRun
                ? ' Turn off dry run to apply lifecycle changes.'
                : ' This run can apply lifecycle changes.')}
          </p>
        </div>
        <fieldset aria-describedby={`${id}-subset-hint`}>
          <legend className="text-sm font-medium">Retailers to include</legend>
          <label className="flex min-h-11 w-fit items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={!selectSubset}
              onChange={() => setSelectSubset(false)}
            />
            All enabled retailers
          </label>
          <label className="flex min-h-11 w-fit items-center gap-2 text-sm">
            <input
              type="radio"
              name="scope"
              checked={selectSubset}
              onChange={() => setSelectSubset(true)}
            />
            Select retailers
          </label>
          <p id={`${id}-subset-hint`} className="text-sm text-muted-foreground">
            {selectSubset
              ? 'Choose at least one retailer below.'
              : `Enabled: ${retailers.map(({ name }) => name).join(', ')}.`}
          </p>
          {selectSubset && (
            <div>
              {retailers.map((retailer) => (
                <label key={retailer.id} className="flex min-h-11 w-fit items-center gap-2 text-sm">
                  <input type="checkbox" name="retailer_ids" value={retailer.id} />
                  {retailer.name}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      </fieldset>
      <Button type="submit" aria-disabled={pending}>
        {pending ? 'Sending request…' : 'Queue run'}
      </Button>
      <div role="status" className="text-sm">
        {pending && 'Sending run request.'}
        {result?.success && (
          <>
            Run request accepted.{' '}
            <Link
              href={retailerRunHref(result.data.id)}
              className="inline-flex min-h-6 items-center underline"
            >
              View run status
            </Link>
          </>
        )}
      </div>
      {result?.success === false && (
        <p role="alert" className="text-sm text-destructive">
          {result.error}
        </p>
      )}
    </form>
  );
}
