import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  retailers: vi.fn(),
  candidates: vi.fn(),
  history: vi.fn(),
  detail: vi.fn(),
  update: vi.fn(),
  enqueue: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(admin)/admin/_lib/require-admin-page', () => ({ requireAdminPage: mocks.gate }));
vi.mock('@/lib/api/admin-retailer-imports', () => ({
  fetchAdminRetailers: mocks.retailers,
  fetchAdminRetailerCandidates: mocks.candidates,
  fetchAdminRetailerRuns: mocks.history,
  fetchAdminRetailerRun: mocks.detail,
}));
vi.mock('@/app/actions/admin/retailer-imports-actions', () => ({
  updateRetailerAction: mocks.update,
  enqueueRetailerRunAction: mocks.enqueue,
}));

import AdminRetailerImportsPage from '@/app/(admin)/admin/retailer-imports/page';
import AdminRetailerRunPage from '@/app/(admin)/admin/retailer-imports/[id]/page';
import { RetailerQueueForm } from '@/app/(admin)/admin/retailer-imports/queue-form';
import { RetailerSettingsForm } from '@/app/(admin)/admin/retailer-imports/settings-form';
import { activeAdminHref } from '@/components/admin/admin-nav-items';

const retailer = {
  id: 'retailer-one',
  name: 'Retailer One',
  enabled: true,
  page_ids: ['offers'],
  approved_pages: [
    { id: 'offers', label: 'Current offers' },
    { id: 'launches', label: 'Upcoming launches' },
  ],
  last_success: null,
};

const run = {
  id: 'run-1',
  mode: 'validate_published',
  dry_run: false,
  retailer_ids: [retailer.id, 'retailer-two'],
  status: 'partial',
  created_at: '2026-01-10T09:00:00Z',
  started_at: null,
  finished_at: null,
  results: {
    [retailer.id]: {
      status: 'partial',
      reason: 'private-provider-details',
      counts: { expired: 2, not_checked: 3, 'private-provider-field': 6 },
    },
  },
};

const approvedCandidate = {
  id: 'candidate-1',
  domain: 'example.co.uk',
  source_url: 'https://example.co.uk/offers',
  title: 'Example offers',
  snippet: 'Search result excerpt',
  query: 'UK retailer free samples official brand offers',
  status: 'approved' as const,
  first_seen_at: '2026-12-25T12:00:00Z',
  last_seen_at: '2026-12-25T12:00:00Z',
  reviewed_at: '2026-12-25T12:00:00Z',
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.gate.mockResolvedValue(undefined);
  mocks.retailers.mockResolvedValue({ success: true, data: [] });
  mocks.candidates.mockResolvedValue({ success: true, data: { items: [], total: 0 } });
  mocks.history.mockResolvedValue({ success: true, data: { items: [], total: 0 } });
});

describe('retailer imports pages', () => {
  it('does not fetch if the admin gate denies access', async () => {
    mocks.gate.mockRejectedValue(new Error('redirect'));
    await expect(AdminRetailerImportsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'redirect'
    );
    await expect(AdminRetailerRunPage({ params: Promise.resolve({ id: run.id }) })).rejects.toThrow(
      'redirect'
    );
    expect(mocks.retailers).not.toHaveBeenCalled();
    expect(mocks.history).not.toHaveBeenCalled();
    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it('offers automatic candidate discovery when no safe sources are configured', async () => {
    render(await AdminRetailerImportsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByText(/No safe retailer source adapters are configured/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Search for UK retailers' })).toBeVisible();
    expect(
      screen.getByText(/does not fetch the retailer site or create catalogue drafts/)
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Queue run' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Run history' })).toBeVisible();
    expect(screen.getByRole('link', { name: /offers/i })).toHaveAttribute('href', '/admin/offers');
    expect(screen.getByRole('link', { name: /launches/i })).toHaveAttribute(
      'href',
      '/admin/launches'
    );
    expect(activeAdminHref('/admin/retailer-imports/run-1')).toBe('/admin/retailer-imports');
  });

  it('keeps approved candidates visible with their status and next setup steps', async () => {
    mocks.candidates.mockImplementation(({ status }: { status: string }) =>
      Promise.resolve({
        success: true,
        data: {
          items: status === 'approved' ? [approvedCandidate] : [],
          total: status === 'approved' ? 1 : 0,
        },
      })
    );

    render(await AdminRetailerImportsPage({ searchParams: Promise.resolve({}) }));

    expect(mocks.candidates).toHaveBeenCalledWith({ status: 'pending', limit: 10, offset: 0 });
    expect(mocks.candidates).toHaveBeenCalledWith({ status: 'approved', limit: 20, offset: 0 });
    expect(
      screen.getByRole('heading', { name: 'Approved retailers awaiting setup' })
    ).toBeVisible();
    expect(screen.getByText(/Approved for onboarding/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Create or confirm merchant record' })).toHaveAttribute(
      'href',
      '/admin/merchants/new?name=Example+offers&website=https%3A%2F%2Fexample.co.uk%2F'
    );
    expect(
      screen.getByRole('link', { name: 'Review offers and configure affiliate links' })
    ).toHaveAttribute('href', '/admin/offers');
    expect(screen.getByRole('link', { name: 'Retailer source settings' })).toHaveAttribute(
      'href',
      '/admin/retailer-imports#retailer-sources'
    );
    expect(
      screen.getByText(/Approval does not fetch the site or make imports available/)
    ).toBeVisible();
    expect(screen.getByText(/real affiliate tracking link before publication/)).toBeVisible();
  });

  it('shows the approved retailer section even before the first approval', async () => {
    render(await AdminRetailerImportsPage({ searchParams: Promise.resolve({}) }));

    expect(
      screen.getByRole('heading', { name: 'Approved retailers awaiting setup' })
    ).toBeVisible();
    expect(screen.getByText('No retailers approved for onboarding yet.')).toBeVisible();
  });

  it('shows candidate-list pagination for a full search result set', async () => {
    mocks.candidates.mockImplementation(({ status }: { status: string }) =>
      Promise.resolve({
        success: true,
        data: { items: [], total: status === 'pending' ? 21 : 0 },
      })
    );

    render(await AdminRetailerImportsPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole('navigation', { name: 'Retailer candidate pages' })).toHaveTextContent(
      'Page 1 of 3'
    );
    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/admin/retailer-imports?candidate_page=2'
    );
  });

  it('shows an error instead of silently hiding approved retailers when their list fails', async () => {
    mocks.candidates.mockImplementation(({ status }: { status: string }) =>
      Promise.resolve(
        status === 'approved'
          ? { success: false, status: 503, error: 'private backend detail' }
          : { success: true, data: { items: [], total: 0 } }
      )
    );

    render(await AdminRetailerImportsPage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Approved retailers could not be loaded. Refresh the page and try again.'
    );
    expect(screen.queryByText('private backend detail')).not.toBeInTheDocument();
  });

  it('paginates approved onboarding candidates independently from pending review', async () => {
    mocks.candidates.mockImplementation(({ status }: { status: string }) =>
      Promise.resolve({
        success: true,
        data: {
          items: [],
          total: status === 'approved' ? 21 : 0,
        },
      })
    );
    render(
      await AdminRetailerImportsPage({
        searchParams: Promise.resolve({ approved_page: '2' }),
      })
    );

    expect(mocks.candidates).toHaveBeenCalledWith({ status: 'approved', limit: 20, offset: 20 });
    expect(
      screen.getByRole('navigation', { name: 'Approved retailer onboarding pages' })
    ).toHaveTextContent('Page 2 of 2');
  });

  it('links to run details and paginates the read', async () => {
    mocks.retailers.mockResolvedValue({ success: true, data: [retailer] });
    mocks.history.mockResolvedValue({ success: true, data: { items: [run], total: 65 } });
    render(await AdminRetailerImportsPage({ searchParams: Promise.resolve({ page: '2' }) }));
    expect(mocks.history).toHaveBeenCalledWith({ limit: 20, offset: 20 });
    expect(screen.getByRole('link', { name: 'Run run-1' })).toHaveAttribute(
      'href',
      '/admin/retailer-imports/run-1'
    );
    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/admin/retailer-imports?page=3'
    );
  });

  it('shows a curated history error without hiding settings or the queue form', async () => {
    mocks.retailers.mockResolvedValue({ success: true, data: [retailer] });
    mocks.history.mockResolvedValue({ success: false, status: 403, error: 'private detail' });
    render(await AdminRetailerImportsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('button', { name: 'Queue run' })).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('You do not have permission');
    expect(screen.queryByText('private detail')).not.toBeInTheDocument();
  });

  it('shows per-retailer outcomes without exposing unknown provider details', async () => {
    mocks.retailers.mockResolvedValue({ success: true, data: [retailer] });
    mocks.detail.mockResolvedValue({ success: true, data: run });
    render(await AdminRetailerRunPage({ params: Promise.resolve({ id: run.id }) }));
    expect(screen.getByRole('heading', { name: retailer.name })).toBeVisible();
    expect(screen.getAllByText('Partial')).toHaveLength(2);
    expect(screen.getByText('No result recorded')).toBeVisible();
    expect(screen.getByText('Expired')).toBeVisible();
    expect(screen.getByText('2')).toBeVisible();
    expect(screen.getByText('Not checked')).toBeVisible();
    expect(screen.getByText('3')).toBeVisible();
    expect(screen.queryByText(/private-provider/)).not.toBeInTheDocument();
  });

  it('explains worker authorization failures even if no counts were reported', async () => {
    mocks.detail.mockResolvedValue({
      success: true,
      data: {
        ...run,
        status: 'failed',
        reason: 'authorization_revoked',
        results: { [retailer.id]: { status: 'skipped', reason: 'retailer_setting_changed' } },
      },
    });
    render(await AdminRetailerRunPage({ params: Promise.resolve({ id: run.id }) }));
    expect(screen.getByText(/operator no longer has permission/)).toBeVisible();
    expect(screen.getByText(/settings changed after this run/)).toBeVisible();
  });
});

describe('retailer import forms', () => {
  it('saves only selected approved page IDs', async () => {
    mocks.update.mockResolvedValue({ success: true });
    render(<RetailerSettingsForm retailer={retailer} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Current offers' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Upcoming launches' }));
    fireEvent.click(screen.getByRole('button', { name: /save settings/i }));
    expect(mocks.update).toHaveBeenCalledWith(retailer.id, {
      enabled: true,
      page_ids: ['launches'],
    });
    expect(await screen.findByText('Settings saved.')).toBeVisible();
  });

  it('defaults to discover dry run, then allows explicit live validation for a subset', async () => {
    mocks.enqueue.mockResolvedValue({ success: true, data: { id: run.id } });
    render(<RetailerQueueForm retailers={[retailer]} />);
    const dryRun = screen.getByRole('checkbox', { name: /dry run/i });
    expect(dryRun).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    await screen.findByRole('link', { name: 'View run status' });
    expect(mocks.enqueue).toHaveBeenNthCalledWith(1, {
      mode: 'discover',
      dry_run: true,
      retailer_ids: null,
      request_id: expect.any(String),
    });

    fireEvent.change(screen.getByLabelText('Run mode'), {
      target: { value: 'validate_published' },
    });
    expect(screen.getByRole('option', { name: 'Validate published offers' })).toHaveProperty(
      'selected',
      true
    );
    expect(dryRun).toHaveAccessibleDescription(/not launches/i);
    fireEvent.click(dryRun);
    fireEvent.click(screen.getByRole('radio', { name: 'Select retailers' }));
    fireEvent.click(screen.getByRole('checkbox', { name: retailer.name }));
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    expect(mocks.enqueue).toHaveBeenNthCalledWith(2, {
      mode: 'validate_published',
      dry_run: false,
      retailer_ids: [retailer.id],
      request_id: expect.any(String),
    });
    await screen.findByRole('link', { name: 'View run status' });
  });

  it('sends only the retailers shown when applying a live run to all enabled retailers', async () => {
    mocks.enqueue.mockResolvedValue({ success: true, data: { id: run.id } });
    render(<RetailerQueueForm retailers={[retailer]} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /dry run/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    await screen.findByRole('link', { name: 'View run status' });
    expect(mocks.enqueue).toHaveBeenCalledWith({
      mode: 'discover',
      dry_run: false,
      retailer_ids: [retailer.id],
      request_id: expect.any(String),
    });
  });

  it('does not widen the run when the only selected retailer is removed', async () => {
    const other = { id: 'retailer-two', name: 'Retailer Two' };
    const { rerender } = render(<RetailerQueueForm retailers={[retailer, other]} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Select retailers' }));
    fireEvent.click(screen.getByRole('checkbox', { name: retailer.name }));
    rerender(<RetailerQueueForm retailers={[other]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Select at least one retailer');
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('retries an unconfirmed run with the same request ID', async () => {
    mocks.enqueue
      .mockRejectedValueOnce(new Error('connection lost'))
      .mockResolvedValueOnce({ success: true, data: { id: run.id } });
    render(<RetailerQueueForm retailers={[retailer]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Queue run' }));
    await screen.findByRole('link', { name: 'View run status' });
    expect(mocks.enqueue.mock.calls[1]).toEqual(mocks.enqueue.mock.calls[0]);
  });
});
