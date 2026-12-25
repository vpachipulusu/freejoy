import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupUser } from '@/__tests__/unit/helpers/user';

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  review: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));
vi.mock('@/app/actions/admin/retailer-imports-actions', () => ({
  searchRetailerCandidatesAction: mocks.search,
  reviewRetailerCandidateAction: mocks.review,
}));

import { RetailerDiscoveryPanel } from '@/app/(admin)/admin/retailer-imports/discovery-panel';

const candidate = {
  id: 'candidate-1',
  domain: 'example.co.uk',
  source_url: 'https://example.co.uk/offers',
  title: 'Example offers',
  snippet: 'Search result excerpt',
  query: 'UK retailer free samples official brand offers',
  status: 'pending' as const,
  first_seen_at: '2026-12-25T12:00:00Z',
  last_seen_at: '2026-12-25T12:00:00Z',
  reviewed_at: null,
};

const approvedCandidate = {
  ...candidate,
  status: 'approved' as const,
  reviewed_at: '2026-12-25T12:01:00Z',
};

beforeEach(() => {
  vi.resetAllMocks();
});

describe('retailer discovery panel', () => {
  it('searches automatically and reports a safe bounded summary', async () => {
    const user = setupUser();
    mocks.search.mockResolvedValue({
      success: true,
      data: { results_seen: 60, unique_candidates: 20, new_candidates: 18 },
    });
    render(<RetailerDiscoveryPanel candidates={[]} />);

    await user.click(screen.getByRole('button', { name: 'Search for UK retailers' }));

    expect(
      await screen.findByText(
        'Search checked 60 results and found 20 unique retailer candidates (18 new).'
      )
    ).toBeVisible();
    expect(mocks.search).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('moves an approved candidate into the visible onboarding list immediately', async () => {
    const user = setupUser();
    mocks.review.mockResolvedValue({ success: true, data: approvedCandidate });
    render(<RetailerDiscoveryPanel candidates={[candidate]} />);

    expect(screen.getByText('Search result excerpt')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Example offers' })).toHaveAttribute(
      'href',
      candidate.source_url
    );
    await user.click(screen.getByRole('button', { name: 'Approve for onboarding' }));
    expect(
      await screen.findByText(
        'Approved Example offers for onboarding. It appears in Approved retailers; the site has not been fetched.'
      )
    ).toBeVisible();
    expect(
      screen.getByRole('heading', { name: 'Approved retailers awaiting setup' })
    ).toBeVisible();
    expect(screen.getByRole('link', { name: 'Create or confirm merchant record' })).toHaveAttribute(
      'href',
      '/admin/merchants/new?name=Example+offers&website=https%3A%2F%2Fexample.co.uk%2F'
    );
    expect(
      screen.queryByRole('button', { name: 'Approve for onboarding' })
    ).not.toBeInTheDocument();
    expect(mocks.review).toHaveBeenCalledWith(candidate.id, 'approved');
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('lets an admin skip a candidate', async () => {
    const user = setupUser();
    mocks.review.mockResolvedValue({ success: true, data: { ...candidate, status: 'skipped' } });
    render(<RetailerDiscoveryPanel candidates={[candidate]} />);
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await vi.waitFor(() => expect(mocks.review).toHaveBeenCalledOnce());
    expect(mocks.review).toHaveBeenCalledWith(candidate.id, 'skipped');
  });

  it('returns to the previous page when reviewing the last item removes the current page', async () => {
    const user = setupUser();
    mocks.review.mockResolvedValue({ success: true, data: approvedCandidate });
    render(
      <RetailerDiscoveryPanel
        candidates={[candidate]}
        total={11}
        page={2}
        pageSize={10}
        previousHref="/admin/retailer-imports?candidate_page=1"
      />
    );

    await user.click(screen.getByRole('button', { name: 'Approve for onboarding' }));

    await vi.waitFor(() =>
      expect(mocks.replace).toHaveBeenCalledWith('/admin/retailer-imports?candidate_page=1')
    );
  });

  it('does not expose provider errors from the server action', async () => {
    const user = setupUser();
    mocks.search.mockResolvedValue({
      success: false,
      error:
        'Retailer search could not run. Check the backend discovery configuration and try again.',
    });
    render(<RetailerDiscoveryPanel candidates={[]} />);

    await user.click(screen.getByRole('button', { name: 'Search for UK retailers' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Retailer search could not run. Check the backend discovery configuration and try again.'
    );
    expect(screen.queryByText('provider secret response')).not.toBeInTheDocument();
  });
});
