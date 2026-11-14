// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const FRONTEND_ROOT = path.resolve(__dirname, '../../../..');

async function loadConfig() {
  vi.resetModules();
  const mod = await import('../../../../capacitor.config');
  return mod.default;
}

describe('capacitor.config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('defaults', () => {
    it('uses the chosen bundle id, app name and server URL', async () => {
      vi.stubEnv('APP_ID', '');
      vi.stubEnv('APP_NAME', '');
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(config.appId).toBe('uk.co.freejoy.app');
      expect(config.appName).toBe('Freejoy');
      expect(config.server?.url).toBe('https://freejoy.vercel.app');
    });

    it('is a remote shell: bundled webDir, user agent marker, https scheme, no cleartext', async () => {
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(config.webDir).toBe('mobile-shell');
      expect(config.appendUserAgent).toBe('FreejoyApp');
      expect(config.server?.androidScheme).toBe('https');
      expect(config.server).not.toHaveProperty('cleartext');
    });
  });

  describe('env overrides', () => {
    it('reads the app id, app name and keystore settings from env', async () => {
      vi.stubEnv('APP_ID', 'uk.co.example.test');
      vi.stubEnv('APP_NAME', 'Example');
      vi.stubEnv('ANDROID_KEYSTORE_PATH', 'release.keystore');
      vi.stubEnv('ANDROID_KEYSTORE_ALIAS', 'upload');
      const config = await loadConfig();

      expect(config.appId).toBe('uk.co.example.test');
      expect(config.appName).toBe('Example');
      expect(config.android?.buildOptions).toEqual({
        keystorePath: 'release.keystore',
        keystoreAlias: 'upload',
      });
    });

    it('takes the server URL from CAP_SERVER_URL and allows only its host', async () => {
      vi.stubEnv('CAP_SERVER_URL', 'https://www.example.co.uk');
      const config = await loadConfig();

      expect(config.server?.url).toBe('https://www.example.co.uk');
      expect(config.server?.allowNavigation).toEqual(['www.example.co.uk']);
    });

    it('accepts a trailing slash and normalises it away', async () => {
      vi.stubEnv('CAP_SERVER_URL', 'https://example.co.uk/');
      const config = await loadConfig();

      expect(config.server?.url).toBe('https://example.co.uk');
    });
  });

  describe('CAP_SERVER_URL validation', () => {
    it.each([
      ['plain http', 'http://example.com', /https/],
      ['a path', 'https://example.com/app', /bare origin/],
      ['a query string', 'https://example.com/?a=1', /bare origin/],
      ['a fragment', 'https://example.com/#top', /bare origin/],
      ['credentials', 'https://user:pass@example.com', /bare origin/],
      ['a non-URL', 'not a url', /absolute https URL/],
    ])('rejects %s', async (_label, value, message) => {
      vi.stubEnv('CAP_SERVER_URL', value);
      await expect(loadConfig()).rejects.toThrow(message);
    });
  });

  describe('server', () => {
    it('allows navigation to the server host and nothing else', async () => {
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(config.server?.allowNavigation).toEqual(['freejoy.vercel.app']);
    });

    it('points errorPath at a file that exists in webDir', async () => {
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();
      const errorFile = path.join(
        FRONTEND_ROOT,
        config.webDir ?? '',
        config.server?.errorPath ?? ''
      );

      expect(config.server?.errorPath).toBe('offline.html');
      expect(existsSync(errorFile)).toBe(true);
    });
  });

  describe('bundled pages', () => {
    const read = (name: string) =>
      readFileSync(path.join(FRONTEND_ROOT, 'mobile-shell', name), 'utf8');

    it('has an index.html so that cap sync has something to copy', () => {
      expect(existsSync(path.join(FRONTEND_ROOT, 'mobile-shell', 'index.html'))).toBe(true);
    });

    it('offline.html retries the same URL as the default server.url', async () => {
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();
      const match = read('offline.html').match(/<meta name="freejoy-server-url" content="([^"]+)"/);

      expect(match?.[1]).toBe(config.server?.url);
    });

    it('offline.html is self-contained: no external requests, inline CSS, light and dark', () => {
      const html = read('offline.html');

      expect(html).not.toMatch(/<link\b/i);
      expect(html).not.toMatch(/<script[^>]*\ssrc=/i);
      expect(html).not.toMatch(/<img\b/i);
      expect(html).not.toMatch(/url\(\s*['"]?https?:/i);
      expect(html).toContain('<style>');
      expect(html).toContain('prefers-color-scheme: dark');
      expect(html).toMatch(/<button[^>]*id="retry"/);
      expect(html).toMatch(/<html lang="[a-z-]+"/i);
    });
  });
});
