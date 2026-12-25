// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  gate: vi.fn(),
  revalidatePath: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/lib/catalogue/revalidate', () => ({ revalidateCatalogue: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'test-session' }) }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/api/admin-guard', () => ({ requireAdminSession: mocks.gate }));

import {
  enqueueRetailerRunAction,
  updateRetailerAction,
} from '@/app/actions/admin/retailer-imports-actions';
import {
  fetchAdminRetailerRun,
  fetchAdminRetailerRuns,
  fetchAdminRetailers,
} from '@/lib/api/admin-retailer-imports';

const BASE = 'https://backend.example/v1/admin/retailer-imports';

function respond(data: unknown, status = 200) {
  mocks.fetch.mockImplementationOnce(async () => Response.json(data, { status }));
}

function request(index: number): Request {
  return mocks.fetch.mock.calls[index][0] as Request;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubEnv('BACKEND_API_URL', 'https://backend.example');
  vi.stubEnv('BACKEND_INTERNAL_KEY', 'test-key');
  mocks.gate.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('retailer imports actions and transport', () => {
  it('does not touch the backend if the admin gate fails', async () => {
    mocks.gate.mockResolvedValue({ ok: false, error: 'Access denied' });
    await expect(enqueueRetailerRunAction({})).resolves.toMatchObject({ error: 'Access denied' });
    await expect(updateRetailerAction('example', {})).resolves.toMatchObject({
      error: 'Access denied',
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('validates the submitted identifiers, settings and run options', async () => {
    for (const input of [
      { mode: 'other' },
      { dry_run: 'false' },
      { request_id: 'not-uuid' },
      { retailer_ids: ['https://retailer.example'] },
      { url: 'https://retailer.example' },
    ]) {
      await expect(enqueueRetailerRunAction(input)).resolves.toMatchObject({ success: false });
    }
    await expect(
      updateRetailerAction('some/path', { enabled: true, page_ids: [] })
    ).resolves.toMatchObject({
      success: false,
    });
    await expect(
      updateRetailerAction('example', { enabled: true, page_ids: [], url: 'https://example.com' })
    ).resolves.toMatchObject({ success: false });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('passes the operator session and approved identifiers to the settings endpoint', async () => {
    const settings = { enabled: true, page_ids: ['offers'] };
    respond({ success: true, data: { id: 'example', ...settings } });
    await expect(updateRetailerAction('example', settings)).resolves.toMatchObject({
      success: true,
    });
    expect(request(0).url).toBe(`${BASE}/retailers/example`);
    expect(request(0).method).toBe('PATCH');
    expect(request(0).headers.get('X-Session-Token')).toBe('test-session');
    expect(request(0).headers.get('X-Internal-Key')).toBe('test-key');
    await expect(request(0).json()).resolves.toEqual(settings);
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/retailer-imports');
  });

  it('defaults to discovery without writes and returns only a safe run ID', async () => {
    respond(
      { success: true, data: { id: 'run-1', status: 'queued', status_url: '/private' } },
      202
    );
    await expect(enqueueRetailerRunAction({})).resolves.toEqual({
      success: true,
      data: { id: 'run-1' },
    });
    expect(request(0).url).toBe(`${BASE}/import-runs`);
    expect(request(0).method).toBe('POST');
    await expect(request(0).json()).resolves.toEqual({ mode: 'discover', dry_run: true });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/retailer-imports');
  });

  it.each([
    [true, 'editing permission'],
    [false, 'publishing permission'],
  ])('curates a permission denial for dry_run=%s', async (dry_run, expected) => {
    respond({ success: false, error: 'private detail' }, 403);
    await expect(
      enqueueRetailerRunAction({ mode: 'validate_published', dry_run })
    ).resolves.toEqual({
      success: false,
      error: expect.stringContaining(expected),
    });
    await expect(request(0).json()).resolves.toEqual({ mode: 'validate_published', dry_run });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('reads source settings, paginated history and run details from the admin endpoints', async () => {
    respond({ success: true, data: [] });
    respond({ success: true, data: { items: [], total: 0 } });
    respond({ success: true, data: { id: 'run-1' } });
    await expect(fetchAdminRetailers()).resolves.toEqual({ success: true, data: [] });
    await expect(fetchAdminRetailerRuns({ limit: 20, offset: 40 })).resolves.toEqual({
      success: true,
      data: { items: [], total: 0 },
    });
    await expect(fetchAdminRetailerRun('run-1')).resolves.toEqual({
      success: true,
      data: { id: 'run-1' },
    });
    expect(request(0).url).toBe(`${BASE}/retailers`);
    expect(new URL(request(1).url).pathname).toBe('/v1/admin/retailer-imports/import-runs');
    expect(Object.fromEntries(new URL(request(1).url).searchParams)).toEqual({
      limit: '20',
      offset: '40',
    });
    expect(request(2).url).toBe(`${BASE}/import-runs/run-1`);
  });
});
