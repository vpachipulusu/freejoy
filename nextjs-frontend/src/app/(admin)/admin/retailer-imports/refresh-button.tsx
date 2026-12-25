'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Button } from '@/components/ui/button';

export function RefreshRetailerStatus() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      type="button"
      aria-disabled={pending}
      onClick={() => {
        if (!pending) startTransition(() => router.refresh());
      }}
    >
      {pending ? 'Refreshing…' : 'Refresh status'}
    </Button>
  );
}
