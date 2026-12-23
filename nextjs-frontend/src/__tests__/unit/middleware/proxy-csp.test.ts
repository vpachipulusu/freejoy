// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

const call = (path = '/') => proxy(new NextRequest(`https://freejoy.example${path}`));

describe('proxy Content-Security-Policy', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN', 'freejoy-test.firebaseapp.com');
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://public-key@o123.ingest.sentry.io/456');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('emits a nonce-backed policy with explicit framing and form restrictions', async () => {
    const response = await call();
    const policy = response.headers.get('content-security-policy');

    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("form-action 'self'");
    expect(policy).toContain("script-src 'self' 'nonce-");
    expect(policy).toContain("'strict-dynamic'");
    expect(policy).toContain("style-src-attr 'unsafe-inline'");
    expect(policy).not.toContain('unsafe-eval');
    expect(policy).not.toMatch(/(?:^|;)\s*(?:script-src|style-src)\s[^;]*unsafe-inline/);
    expect(policy).not.toContain('*');
    expect(policy).toContain('https://apis.google.com');
    expect(policy).toContain('https://identitytoolkit.googleapis.com');
    expect(policy).toContain('https://securetoken.googleapis.com');
    expect(policy).toContain("https://freejoy-test.firebaseapp.com");
    expect(policy).toContain('https://accounts.google.com');
    expect(policy).toContain('https://o123.ingest.sentry.io');
    expect(policy).not.toContain('public-key');
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(policy);
  });

  it('generates a distinct nonce for each request and forwards it to Next rendering', async () => {
    const first = await call();
    const second = await call();
    const nonceFrom = (response: Response) =>
      response.headers
        .get('content-security-policy')
        ?.match(/script-src[^;]*'nonce-([^']+)'/)?.[1];
    const firstNonce = nonceFrom(first);
    const secondNonce = nonceFrom(second);

    expect(firstNonce).toBeTruthy();
    expect(secondNonce).toBeTruthy();
    expect(firstNonce).not.toBe(secondNonce);
    expect(first.headers.get('x-middleware-request-x-nonce')).toBe(firstNonce);
  });

  it('sets the enforced policy on authentication redirects', async () => {
    const response = await call('/dashboard');

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('/login?redirect=%2Fdashboard');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
});
