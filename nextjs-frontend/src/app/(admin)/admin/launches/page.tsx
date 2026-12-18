import Link from 'next/link';
import { Megaphone, Plus, Rocket, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  isLaunchStatus,
  LAUNCH_STAGE_LABELS,
  LAUNCH_STATUSES,
  LAUNCH_STATUS_LABELS,
} from '@/lib/admin-catalogue/launch-schema';
import { ADMIN_LAUNCHES_PAGE_SIZE, fetchAdminLaunches } from '@/lib/api/admin-launches';
import { InlineError } from '../_components/inline-error';
import { NativeSelect } from '../_components/native-select';
import { requireAdminPage } from '../_lib/require-admin-page';

export const metadata = { title: 'Product launches' };

interface PageProps {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}

export default async function AdminLaunchesPage({ searchParams }: PageProps) {
  await requireAdminPage();
  const params = await searchParams;
  const search = params.q?.trim() || undefined;
  const status = isLaunchStatus(params.status) ? params.status : undefined;
  const page = Math.max(1, Number.parseInt(params.page ?? '1', 10) || 1);
  const offset = (page - 1) * ADMIN_LAUNCHES_PAGE_SIZE;

  const result = await fetchAdminLaunches({
    search,
    status,
    limit: ADMIN_LAUNCHES_PAGE_SIZE,
    offset,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Product launches</h1>
          <p className="text-muted-foreground">
            Publish merchant product launches and promote them on the homepage and announcement bar.
          </p>
        </div>
        <Button asChild>
          <Link href="/admin/launches/new">
            <Plus aria-hidden="true" className="me-2 size-4" />
            New launch
          </Link>
        </Button>
      </div>

      <form method="GET" className="flex flex-wrap items-end gap-3 rounded-card border p-4">
        <div className="min-w-[200px] flex-1">
          <label
            htmlFor="launches-search"
            className="mb-1 block text-xs font-medium text-muted-foreground"
          >
            Search
          </label>
          <Input
            id="launches-search"
            name="q"
            defaultValue={search ?? ''}
            placeholder="Title, tagline or merchant…"
          />
        </div>
        <div className="w-44">
          <label
            htmlFor="launches-status"
            className="mb-1 block text-xs font-medium text-muted-foreground"
          >
            Status
          </label>
          <NativeSelect id="launches-status" name="status" defaultValue={status ?? ''}>
            <option value="">All statuses</option>
            {LAUNCH_STATUSES.map((s) => (
              <option key={s} value={s}>
                {LAUNCH_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
        {search || status ? (
          <Button asChild variant="ghost">
            <Link href="/admin/launches">Reset</Link>
          </Button>
        ) : null}
      </form>

      {!result.success ? (
        <InlineError message={result.error} retryHref="/admin/launches" />
      ) : result.data.launches.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-card border border-dashed p-12 text-center">
          <Rocket aria-hidden="true" className="mb-3 size-8 text-muted-foreground" />
          <p className="font-semibold">No product launches found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {search || status
              ? 'Try clearing your search or status filter.'
              : 'Create your first merchant product launch to showcase it on /launches.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-card border">
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-muted/40 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Launch</th>
                <th className="px-4 py-3">Merchant</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Promotion</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {result.data.launches.map((item) => (
                <tr key={item.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3">
                    <Link
                      href={`/admin/launches/${item.id}`}
                      className="font-semibold hover:underline"
                    >
                      {item.title}
                    </Link>
                    <p className="line-clamp-1 text-xs text-muted-foreground">{item.tagline}</p>
                  </td>
                  <td className="px-4 py-3">{item.merchant_name}</td>
                  <td className="px-4 py-3">
                    <Badge variant="outline">{LAUNCH_STAGE_LABELS[item.launch_stage]}</Badge>
                  </td>
                  <td className="px-4 py-3">
                    <Badge
                      variant={
                        item.status === 'PUBLISHED'
                          ? 'default'
                          : item.status === 'DRAFT'
                            ? 'secondary'
                            : 'outline'
                      }
                    >
                      {LAUNCH_STATUS_LABELS[item.status]}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {item.featured ? (
                        <Badge variant="secondary" className="gap-1">
                          <Sparkles aria-hidden="true" className="size-3" />
                          Featured
                        </Badge>
                      ) : null}
                      {item.promote_in_banner ? (
                        <Badge variant="secondary" className="gap-1">
                          <Megaphone aria-hidden="true" className="size-3" />
                          Banner
                        </Badge>
                      ) : null}
                      {!item.featured && !item.promote_in_banner ? (
                        <span className="text-xs text-muted-foreground">—</span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/admin/launches/${item.id}`}>Edit</Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
