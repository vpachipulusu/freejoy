import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  review: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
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

beforeEach(() => {
  vi.resetAllMocks();
});

describe('retailer discovery panel', () => {
  it('searches automatically and reports a safe bounded summary', async () => {
    mocks.search.mockResolvedValue({
      success: true,
      data: { results_seen: 60, unique_candidates: 20, new_candidates: 18 },
    });
    render(<RetailerDiscoveryPanel candidates={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Search for UK retailers' }));

    expect(
      await screen.findByText(
        'Search checked 60 results and found 20 unique retailer candidates (18 new).'
      )
    ).toBeVisible();
    expect(mocks.search).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('lets an admin approve a candidate for onboarding or skip it', async () => {
    mocks.review.mockResolvedValue({ success: true });
    render(<RetailerDiscoveryPanel candidates={[candidate]} />);

    expect(screen.getByText('Search result excerpt')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Example offers' })).toHaveAttribute(
      'href',
      candidate.source_url
    );
    fireEvent.click(screen.getByRole('button', { name: 'Approve for onboarding' }));
    expect(
      await screen.findByText(
        'Candidate approved for onboarding. It now appears in the setup list below; the site has not been fetched.'
      )
    ).toBeVisible();
    expect(mocks.review).toHaveBeenCalledWith(candidate.id, 'approved');

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    await vi.waitFor(() => expect(mocks.review).toHaveBeenCalledTimes(2));
    expect(mocks.review).toHaveBeenLastCalledWith(candidate.id, 'skipped');
  });

  it('does not expose provider errors from the server action', async () => {
    mocks.search.mockResolvedValue({
      success: false,
      error:
        'Retailer search could not run. Check the backend discovery configuration and try again.',
    });
    render(<RetailerDiscoveryPanel candidates={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Search for UK retailers' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Retailer search could not run. Check the backend discovery configuration and try again.'
    );
    expect(screen.queryByText('provider secret response')).not.toBeInTheDocument();
  });
});
