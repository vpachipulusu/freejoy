import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AwinRun } from '@/lib/api/generated';

const mocks = vi.hoisted(() => ({
  requireAdminPage: vi.fn(),
  fetchAdminAwinRuns: vi.fn(),
  fetchAdminAwinRun: vi.fn(),
  enqueueAwinRunAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(admin)/admin/_lib/require-admin-page', () => ({
  requireAdminPage: mocks.requireAdminPage,
}));
vi.mock('@/lib/api/admin-awin', () => ({
  fetchAdminAwinRuns: mocks.fetchAdminAwinRuns,
  fetchAdminAwinRun: mocks.fetchAdminAwinRun,
}));
vi.mock('@/app/actions/admin/awin-actions', () => ({
  enqueueAwinRunAction: mocks.enqueueAwinRunAction,
}));

import AdminAwinPage from '@/app/(admin)/admin/awin/page';
import AdminAwinRunPage from '@/app/(admin)/admin/awin/[id]/page';
import { QueueForm } from '@/app/(admin)/admin/awin/queue-form';

const run: AwinRun = {
  id: 'run-1',
  source: 'all',
  dry_run: true,
  status: 'queued',
  created_at: '2026-01-10T09:00:00Z',
  started_at: null,
  finished_at: null,
  results: {},
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireAdminPage.mockResolvedValue(undefined);
});

describe('Awin admin pages', () => {
  it('does not load runs if the server gate denies access', async () => {
    mocks.requireAdminPage.mockRejectedValue(new Error('redirect'));
    await expect(AdminAwinPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('redirect');
    await expect(AdminAwinRunPage({ params: Promise.resolve({ id: run.id }) })).rejects.toThrow(
      'redirect'
    );
    expect(mocks.fetchAdminAwinRuns).not.toHaveBeenCalled();
    expect(mocks.fetchAdminAwinRun).not.toHaveBeenCalled();
  });

  it('shows queue age, source freshness and correctly paginated links', async () => {
    mocks.fetchAdminAwinRuns.mockResolvedValue({
      success: true,
      data: { items: [run], total: 65, last_successful_by_source: { offers: run.created_at } },
    });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-10T09:25:00Z'));
    try {
      render(await AdminAwinPage({ searchParams: Promise.resolve({ page: '2' }) }));
    } finally {
      clock.mockRestore();
    }
    expect(mocks.fetchAdminAwinRuns).toHaveBeenCalledWith({ limit: 20, offset: 20 });
    expect(screen.getByText('Queued')).toBeVisible();
    expect(screen.getByText('Queue age: 25 min')).toBeVisible();
    expect(screen.getByText('No successful run recorded')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Run run-1' })).toHaveAttribute(
      'href',
      '/admin/awin/run-1'
    );
    expect(screen.getByRole('link', { name: 'Previous' })).toHaveAttribute('href', '/admin/awin');
    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/admin/awin?page=3'
    );
  });

  it('keeps queue permissions separate from a denied history read', async () => {
    mocks.fetchAdminAwinRuns.mockResolvedValue({
      success: false,
      status: 403,
      error: 'private provider error',
    });
    render(await AdminAwinPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('button', { name: 'Queue run' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('You do not have permission');
    expect(screen.queryByText('private provider error')).not.toBeInTheDocument();
  });

  it('shows mixed source outcomes with allowlisted reasons and counts only', async () => {
    mocks.fetchAdminAwinRun.mockResolvedValue({
      success: true,
      data: {
        ...run,
        status: 'partial',
        started_at: run.created_at,
        finished_at: run.created_at,
        results: {
          offers: {
            status: 'partial',
            reason: 'rate_limited',
            counts: { received: 10, skipped_not_joined: 2, 'private-provider-field': 5 },
          },
          products: { status: 'failed', reason: 'checkpoint_write_failed' },
        },
      },
    });
    render(await AdminAwinRunPage({ params: Promise.resolve({ id: run.id }) }));
    expect(screen.getAllByText('Partial')).toHaveLength(2);
    expect(screen.getByText(/Awin rate limited the worker/)).toBeVisible();
    expect(screen.getByText('Skipped: advertiser programme not joined')).toBeVisible();
    expect(screen.getByText(/worker could not save feed progress/)).toBeVisible();
    expect(screen.queryByText(/private-provider-/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review imported offers' })).toHaveAttribute(
      'href',
      '/admin/offers?review=needed'
    );
    expect(screen.getByRole('link', { name: 'Review imported products' })).toHaveAttribute(
      'href',
      '/admin/products'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ['private-provider-message', 'No recognised reason was reported. Check the worker logs.'],
    [
      'authorization_revoked',
      'The operator no longer has the permissions required to start this run.',
    ],
  ])('curates the failure reason %s', async (reason, message) => {
    mocks.fetchAdminAwinRun.mockResolvedValue({
      success: true,
      data: {
        ...run,
        status: 'failed',
        source: 'products',
        results: { products: { status: 'failed', reason } },
      },
    });
    render(await AdminAwinRunPage({ params: Promise.resolve({ id: run.id }) }));
    expect(screen.getByText(message, { exact: false })).toBeVisible();
    expect(screen.queryByText(reason)).not.toBeInTheDocument();
  });
});

describe('Awin queue form', () => {
  it('uses a fresh request ID for changed options but preserves it for a retry', async () => {
    mocks.enqueueAwinRunAction
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce({ success: false, error: 'Please retry' })
      .mockResolvedValueOnce({ success: true, data: { id: run.id } });
    render(<QueueForm />);

    expect(screen.getByRole('radio', { name: /Dry run/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    await screen.findByRole('alert');
    fireEvent.click(await screen.findByRole('button', { name: 'Queue run' }));
    await screen.findByText(/^Please retry/);

    const readyButton = await screen.findByRole('button', { name: 'Queue run' });
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'products' } });
    fireEvent.click(screen.getByRole('radio', { name: /Live import/ }));
    fireEvent.click(readyButton);
    await waitFor(() => expect(mocks.enqueueAwinRunAction).toHaveBeenCalledTimes(3));
    const [first, retry, changed] = mocks.enqueueAwinRunAction.mock.calls.map(([input]) => input);
    expect(first).toMatchObject({ dry_run: true, source: 'all', request_id: expect.any(String) });
    expect(retry).toEqual(first);
    expect(changed).toMatchObject({
      dry_run: false,
      source: 'products',
      request_id: expect.any(String),
    });
    expect(changed.request_id).not.toBe(first.request_id);
    expect(await screen.findByRole('link', { name: 'View run status' })).toHaveAttribute(
      'href',
      '/admin/awin/run-1'
    );
  });

  it('keeps keyboard focus and retries an unconfirmed live request after another run', async () => {
    let reject!: (reason: Error) => void;
    mocks.enqueueAwinRunAction
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, fail) => {
            reject = fail;
          })
      )
      .mockResolvedValue({ success: true, data: { id: run.id } });
    render(<QueueForm />);
    fireEvent.click(screen.getByRole('radio', { name: /Live import/ }));
    const button = screen.getByRole('button', { name: 'Queue run' });
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(mocks.enqueueAwinRunAction).toHaveBeenCalledOnce();
    reject(new Error('response lost'));
    await screen.findByRole('alert');
    await screen.findByRole('button', { name: 'Queue run' });
    expect(button).toHaveFocus();
    fireEvent.click(screen.getByRole('radio', { name: /Dry run/ }));
    fireEvent.click(button);
    await screen.findByRole('link', { name: 'View run status' });
    await screen.findByRole('button', { name: 'Queue run' });
    fireEvent.click(screen.getByRole('radio', { name: /Live import/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    await screen.findByRole('link', { name: 'View run status' });

    const [first, different, retried] = mocks.enqueueAwinRunAction.mock.calls.map(
      ([input]) => input
    );
    expect(different.dry_run).toBe(true);
    expect(different.request_id).not.toBe(first.request_id);
    expect(retried).toEqual(first);
  });
});
