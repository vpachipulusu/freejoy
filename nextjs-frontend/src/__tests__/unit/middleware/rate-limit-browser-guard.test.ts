/**
 * rate-limit.ts starts an hourly cleanup of its in-memory store only when no `window` exists (on the server).
 * This file runs in jsdom, where a window does exist, and proves no timer is started there. The proxy tests run
 * in node (FREEJ-69); before that, jsdom runs of the same module covered this branch only by accident.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const CLEANUP_INTERVAL_MS = 3_600_000;

describe('rate-limit cleanup timer in a browser-like environment', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('does not start the hourly cleanup interval when a window exists', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    vi.resetModules();

    await import('@/lib/middleware/rate-limit');

    expect(typeof window).toBe('object');
    expect(setIntervalSpy).not.toHaveBeenCalledWith(expect.any(Function), CLEANUP_INTERVAL_MS);
  });
});
