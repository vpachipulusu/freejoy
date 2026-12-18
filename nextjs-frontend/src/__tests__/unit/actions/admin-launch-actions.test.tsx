import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { emptyLaunchFormValues, type LaunchFormValues } from '@/lib/admin-catalogue/launch-schema';

const mocks = vi.hoisted(() => ({
  requireAdminSession: vi.fn(),
  createAdminLaunch: vi.fn(),
  patchAdminLaunch: vi.fn(),
  publishAdminLaunch: vi.fn(),
  unpublishAdminLaunch: vi.fn(),
  archiveAdminLaunch: vi.fn(),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  routerPush: vi.fn(),
  routerRefresh: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: mocks.revalidatePath,
  revalidateTag: mocks.revalidateTag,
  unstable_cache: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.routerPush, refresh: mocks.routerRefresh }),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mocks.toast }),
}));

vi.mock('@/lib/api/admin-guard', () => ({
  requireAdminSession: mocks.requireAdminSession,
}));

vi.mock('@/lib/api/admin-launches', () => ({
  createAdminLaunch: mocks.createAdminLaunch,
  patchAdminLaunch: mocks.patchAdminLaunch,
  publishAdminLaunch: mocks.publishAdminLaunch,
  unpublishAdminLaunch: mocks.unpublishAdminLaunch,
  archiveAdminLaunch: mocks.archiveAdminLaunch,
}));

import {
  archiveLaunchAction,
  createLaunchAction,
  publishLaunchAction,
  unpublishLaunchAction,
} from '@/app/actions/admin/launch-actions';
import { LaunchForm } from '@/app/(admin)/admin/launches/_components/launch-form';

const validValues: LaunchFormValues = {
  ...emptyLaunchFormValues(),
  title: 'AeroBrew Kettle',
  slug: 'aerobrew-kettle',
  tagline: 'Precision gooseneck kettle.',
  descriptionText: 'First paragraph.\n\nSecond paragraph.',
  merchantId: 'merchant-1',
  ctaUrl: 'https://merchant.example.com/kettle',
  ctaLabel: 'Explore launch',
  priceAmount: '89.00',
  currency: 'GBP',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAdminSession.mockResolvedValue({
    ok: true,
    user: { uid: 'admin-1', email: 'admin@example.com', role: 'admin' },
  });
});

describe('admin launch actions', () => {
  it('validates and creates a draft launch and revalidates launch paths', async () => {
    mocks.createAdminLaunch.mockResolvedValue({
      success: true,
      data: { id: 'launch-1', slug: 'aerobrew-kettle', status: 'DRAFT' },
    });

    const result = await createLaunchAction(validValues);

    expect(result).toEqual({
      success: true,
      data: { id: 'launch-1', slug: 'aerobrew-kettle', status: 'DRAFT' },
    });
    expect(mocks.createAdminLaunch).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'AeroBrew Kettle',
        price_minor: 8900,
        currency: 'GBP',
        description: ['First paragraph.', 'Second paragraph.'],
      })
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/launches');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/launches/launch-1');
  });

  it('rejects incomplete price/currency pairs before calling backend', async () => {
    const result = await createLaunchAction({
      ...validValues,
      priceAmount: '45.00',
      currency: '',
    });

    expect(result.success).toBe(false);
    expect(mocks.createAdminLaunch).not.toHaveBeenCalled();
  });

  it('publishes, unpublishes, and archives launches with path revalidation', async () => {
    mocks.publishAdminLaunch.mockResolvedValue({
      success: true,
      data: { id: 'launch-1', slug: 'aerobrew-kettle', status: 'PUBLISHED' },
    });
    mocks.unpublishAdminLaunch.mockResolvedValue({
      success: true,
      data: { id: 'launch-1', slug: 'aerobrew-kettle', status: 'DRAFT' },
    });
    mocks.archiveAdminLaunch.mockResolvedValue({
      success: true,
      data: { id: 'launch-1', slug: 'aerobrew-kettle', status: 'ARCHIVED' },
    });

    const pub = await publishLaunchAction('launch-1');
    const unpub = await unpublishLaunchAction('launch-1');
    const arch = await archiveLaunchAction('launch-1');

    expect(pub.success).toBe(true);
    expect(unpub.success).toBe(true);
    expect(arch.success).toBe(true);
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/launches');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/launches/aerobrew-kettle');
  });
});

describe('LaunchForm', () => {
  it('renders merchant/category selectors, promotion toggles, and submit button', () => {
    render(
      <LaunchForm
        mode="create"
        initialValues={emptyLaunchFormValues()}
        merchants={[{ id: 'm-1', name: 'AeroBrew' }]}
        categories={[{ id: 'c-1', name: 'Kitchen' }]}
      />
    );

    expect(screen.getByLabelText(/Product title/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Merchant/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Commercial basis/i)).toBeInTheDocument();
    expect(screen.getByText(/Feature on homepage/i)).toBeInTheDocument();
    expect(screen.getByText(/Promote in site announcement bar/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create draft launch' })).toBeInTheDocument();
  });
});
