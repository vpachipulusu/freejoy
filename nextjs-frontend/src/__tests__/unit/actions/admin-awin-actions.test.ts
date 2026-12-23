// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAdminSession: vi.fn(),
  revalidatePath: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/lib/catalogue/revalidate', () => ({ revalidateCatalogue: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'test-session' }) }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/api/admin-guard', () => ({ requireAdminSession: mocks.requireAdminSession }));

import { enqueueAwinRunAction } from '@/app/actions/admin/awin-actions';
import { fetchAdminAwinRun, fetchAdminAwinRuns } from '@/lib/api/admin-awin';

const INPUT = {
  source: 'products',
  dry_run: false,
  request_id: '9275651a-679e-43d8-9d6d-90e8a7b3b0a7',
};

function respond(data: unknown, status = 200) {
  mocks.fetch.mockImplementationOnce(async () => Response.json(data, { status }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubEnv('BACKEND_API_URL', 'https://backend.example');
  vi.stubEnv('BACKEND_INTERNAL_KEY', 'test-internal-key');
  mocks.requireAdminSession.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('admin Awin transport and queue action', () => {
  it('refuses non-admins before sending a request', async () => {
    mocks.requireAdminSession.mockResolvedValue({ ok: false, error: 'Access refused' });
    await expect(enqueueAwinRunAction(INPUT)).resolves.toEqual({
      success: false,
      error: 'Access refused',
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { ...INPUT, source: 'https://feed.example' },
    { ...INPUT, dry_run: 'false' },
    { ...INPUT, request_id: 'not-a-uuid' },
    { ...INPUT, feed: 'https://feed.example' },
  ])('does not forward invalid options or arbitrary feed config', async (input) => {
    await expect(enqueueAwinRunAction(input)).resolves.toMatchObject({ success: false });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('forwards a validated request and session, but returns no backend URL to the browser', async () => {
    respond(
      {
        success: true,
        data: { id: 'run-1', status: 'queued', status_url: '/v1/admin/awin/import-runs/run-1' },
      },
      202
    );
    await expect(enqueueAwinRunAction(INPUT)).resolves.toEqual({
      success: true,
      data: { id: 'run-1' },
    });
    const request = mocks.fetch.mock.calls[0][0] as Request;
    expect(request.url).toBe('https://backend.example/v1/admin/awin/import-runs');
    expect(request.method).toBe('POST');
    expect(request.headers.get('X-Session-Token')).toBe('test-session');
    expect(request.headers.get('X-Internal-Key')).toBe('test-internal-key');
    await expect(request.json()).resolves.toEqual(INPUT);
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/awin');
  });

  it.each([
    [true, 403, 'editing permission'],
    [false, 403, 'publishing permission'],
    [false, 409, 'run history'],
  ])('curates backend failures without refreshing history', async (dry_run, status, message) => {
    respond({ success: false, error: 'private-provider-details' }, status);
    const result = await enqueueAwinRunAction({ ...INPUT, dry_run });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining(message) });
    expect(JSON.stringify(result)).not.toContain('private-provider-details');
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each([
    [
      'Too many outstanding Awin import runs',
      'You already have too many outstanding runs. Wait for one to finish before queuing another.',
    ],
    [
      'Rate limit exceeded: private-provider-details',
      'Too many requests. Wait a minute and try again.',
    ],
  ])('curates the 429 response %s', async (error, message) => {
    respond({ success: false, error }, 429);

    await expect(enqueueAwinRunAction(INPUT)).resolves.toEqual({ success: false, error: message });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('uses the paginated list and detail paths and unwraps both responses', async () => {
    const history = { items: [], total: 0, last_successful_by_source: {} };
    const run = { id: 'run-2', status: 'queued' };
    respond({ success: true, data: history });
    respond({ success: true, data: run });
    await expect(fetchAdminAwinRuns({ limit: 20, offset: 40 })).resolves.toEqual({
      success: true,
      data: history,
    });
    await expect(fetchAdminAwinRun('run-2')).resolves.toEqual({ success: true, data: run });
    const list = new URL(mocks.fetch.mock.calls[0][0].url);
    expect(list.pathname).toBe('/v1/admin/awin/import-runs');
    expect(Object.fromEntries(list.searchParams)).toEqual({ limit: '20', offset: '40' });
    expect(mocks.fetch.mock.calls[1][0].url).toBe(
      'https://backend.example/v1/admin/awin/import-runs/run-2'
    );
  });
});
