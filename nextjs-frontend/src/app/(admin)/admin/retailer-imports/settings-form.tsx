'use client';

import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import { updateRetailerAction } from '@/app/actions/admin/retailer-imports-actions';
import { Button } from '@/components/ui/button';
import { settleAction } from '@/lib/admin-catalogue/settle-action';

type RetailerSettings = {
  id: string;
  name: string;
  enabled: boolean;
  page_ids: readonly string[];
  approved_pages: readonly { id: string; label: string }[];
};

export function RetailerSettingsForm({ retailer }: { retailer: RetailerSettings }) {
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Awaited<ReturnType<typeof updateRetailerAction>> | null>(
    null
  );
  const inFlight = useRef(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const form = new FormData(event.currentTarget);
    const selected = new Set(form.getAll('page_ids'));
    const settings = {
      enabled: form.has('enabled'),
      page_ids: retailer.approved_pages
        .filter((page) => selected.has(page.id))
        .map((page) => page.id),
    };
    inFlight.current = true;
    setResult(null);
    startTransition(async () => {
      const response = await settleAction(() => updateRetailerAction(retailer.id, settings));
      inFlight.current = false;
      setResult(response);
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <fieldset
        disabled={pending}
        key={JSON.stringify([retailer.enabled, retailer.page_ids])}
        className="space-y-2"
      >
        <legend className="sr-only">Settings for {retailer.name}</legend>
        <label className="inline-flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={retailer.enabled} />
          Include this retailer in imports
        </label>
        <fieldset>
          <legend className="text-sm font-medium">Approved pages</legend>
          {retailer.approved_pages.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No pages are approved for this retailer.
            </p>
          )}
          {retailer.approved_pages.map((page) => (
            <label key={page.id} className="flex min-h-11 w-fit items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="page_ids"
                value={page.id}
                defaultChecked={retailer.page_ids.includes(page.id)}
              />
              {page.label}
            </label>
          ))}
        </fieldset>
      </fieldset>
      <Button type="submit" aria-disabled={pending} aria-describedby={id}>
        {pending ? 'Saving settings…' : 'Save settings'}
      </Button>
      <p id={id} role="status" className="text-sm">
        {pending ? 'Saving settings.' : result?.success ? 'Settings saved.' : null}
      </p>
      {result?.success === false && (
        <p role="alert" className="text-sm text-destructive">
          {result.error}
        </p>
      )}
    </form>
  );
}
