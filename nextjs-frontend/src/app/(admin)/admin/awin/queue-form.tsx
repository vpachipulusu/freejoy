'use client';

import { useRef, useState, useTransition, type FormEvent } from 'react';
import Link from 'next/link';
import { enqueueAwinRunAction } from '@/app/actions/admin/awin-actions';
import { Button } from '@/components/ui/button';
import { AWIN_SELECTIONS, AWIN_SOURCE_LABELS, awinRunHref } from '@/lib/admin-catalogue/awin-runs';
import { settleAction } from '@/lib/admin-catalogue/settle-action';

type Result = Awaited<ReturnType<typeof enqueueAwinRunAction>>;

export function QueueForm() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Result | null>(null);
  const inFlight = useRef(false);
  const requests = useRef(new Map<string, string>());

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const source = form.get('source');
    const mode = form.get('mode');
    const key = `${source}:${mode}`;
    if (
      inFlight.current ||
      typeof source !== 'string' ||
      !AWIN_SELECTIONS.some((option) => option === source) ||
      (mode !== 'dry' && mode !== 'live')
    )
      return;
    inFlight.current = true;
    setResult(null);
    startTransition(async () => {
      const response = await settleAction(() => {
        const id = requests.current.get(key) ?? crypto.randomUUID();
        requests.current.set(key, id);
        return enqueueAwinRunAction({ source, dry_run: mode === 'dry', request_id: id });
      });
      if (response.success) {
        requests.current.delete(key);
      }
      inFlight.current = false;
      setResult(response);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset disabled={pending} className="space-y-4">
        <div className="grid gap-1">
          <label htmlFor="awin-source" className="text-sm font-medium">
            Source
          </label>
          <select
            id="awin-source"
            name="source"
            className="min-h-11 w-full max-w-xs rounded-md border bg-background px-3 text-sm"
          >
            {AWIN_SELECTIONS.map((source) => (
              <option key={source} value={source}>
                {AWIN_SOURCE_LABELS[source]}
              </option>
            ))}
          </select>
        </div>
        <fieldset>
          <legend className="text-sm font-medium">Run mode</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="mode" value="dry" defaultChecked required />
            Dry run (no catalogue changes)
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="mode" value="live" required />
            Live import (may publish eligible items)
          </label>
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
              href={awinRunHref(result.data.id)}
              className="inline-flex min-h-6 items-center underline"
            >
              View run status
            </Link>
          </>
        )}
      </div>
      {result?.success === false && (
        <p role="alert" className="text-sm text-destructive">
          {result.error} Retry the same source and mode without leaving this page to reuse the
          request.
        </p>
      )}
    </form>
  );
}
