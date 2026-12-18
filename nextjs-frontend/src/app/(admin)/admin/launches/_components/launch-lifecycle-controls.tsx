'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Archive, EyeOff, Globe } from 'lucide-react';
import {
  archiveLaunchAction,
  publishLaunchAction,
  unpublishLaunchAction,
} from '@/app/actions/admin/launch-actions';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import type { LaunchStatusValue } from '@/lib/admin-catalogue/launch-schema';

interface LaunchLifecycleControlsProps {
  launchId: string;
  status: LaunchStatusValue;
}

export function LaunchLifecycleControls({ launchId, status }: LaunchLifecycleControlsProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [busyAction, setBusyAction] = useState<'publish' | 'unpublish' | 'archive' | null>(null);
  const [isPending, startTransition] = useTransition();

  async function runAction(action: 'publish' | 'unpublish' | 'archive') {
    setBusyAction(action);
    try {
      const result =
        action === 'publish'
          ? await publishLaunchAction(launchId)
          : action === 'unpublish'
            ? await unpublishLaunchAction(launchId)
            : await archiveLaunchAction(launchId);

      if (!result.success) {
        toast({
          title: 'Action failed',
          description: result.error,
          variant: 'destructive',
        });
        return;
      }

      const labels = {
        publish: 'Launch published',
        unpublish: 'Launch moved to draft',
        archive: 'Launch archived',
      };
      toast({ title: labels[action] });
      startTransition(() => {
        router.refresh();
      });
    } finally {
      setBusyAction(null);
    }
  }

  const disabled = busyAction !== null || isPending;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === 'DRAFT' ? (
        <Button type="button" onClick={() => runAction('publish')} disabled={disabled}>
          <Globe aria-hidden="true" className="me-2 size-4" />
          {busyAction === 'publish' ? 'Publishing…' : 'Publish launch'}
        </Button>
      ) : null}

      {status === 'PUBLISHED' ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => runAction('unpublish')}
          disabled={disabled}
        >
          <EyeOff aria-hidden="true" className="me-2 size-4" />
          {busyAction === 'unpublish' ? 'Unpublishing…' : 'Unpublish'}
        </Button>
      ) : null}

      {status !== 'ARCHIVED' ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => runAction('archive')}
          disabled={disabled}
        >
          <Archive aria-hidden="true" className="me-2 size-4" />
          {busyAction === 'archive' ? 'Archiving…' : 'Archive'}
        </Button>
      ) : null}
    </div>
  );
}
