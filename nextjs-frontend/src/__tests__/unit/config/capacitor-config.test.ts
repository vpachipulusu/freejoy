// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const FRONTEND_ROOT = path.resolve(__dirname, '../../../..');

const readFrontendFile = (...parts: string[]) =>
  readFileSync(path.join(FRONTEND_ROOT, ...parts), 'utf8');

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
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(config.appId).toBe('uk.co.grabyourperks.app');
      expect(config.appName).toBe('GrabYourPerks');
      expect(config.server?.url).toBe('https://grabyourperks.vercel.app');
    });

    it('ignores APP_ID and APP_NAME, which are fixed in the committed native projects', async () => {
      vi.stubEnv('APP_ID', 'uk.co.example.other');
      vi.stubEnv('APP_NAME', 'Other');
      const config = await loadConfig();

      expect(config.appId).toBe('uk.co.grabyourperks.app');
      expect(config.appName).toBe('GrabYourPerks');
    });

    it('is a remote shell: bundled webDir, user agent marker, https scheme, no cleartext', async () => {
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(config.webDir).toBe('mobile-shell');
      expect(config.appendUserAgent).toBe('GrabYourPerksApp');
      expect(config.server?.androidScheme).toBe('https');
      expect(config.server).not.toHaveProperty('cleartext');
    });

    it('limits iOS navigation to the app-bound domains', async () => {
      const config = await loadConfig();

      expect(config.ios?.limitsNavigationsToAppBoundDomains).toBe(true);
    });

    it('sets no options that do nothing at target SDK 36', async () => {
      const config = await loadConfig();

      expect(config.plugins?.StatusBar).not.toHaveProperty('backgroundColor');
      expect(config.plugins?.SplashScreen).not.toHaveProperty('androidScaleType');
      expect(config.plugins?.SplashScreen).not.toHaveProperty('showSpinner');
    });
  });

  describe('env overrides', () => {
    it('reads the keystore settings from env', async () => {
      vi.stubEnv('ANDROID_KEYSTORE_PATH', 'release.keystore');
      vi.stubEnv('ANDROID_KEYSTORE_ALIAS', 'upload');
      const config = await loadConfig();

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

    it('accepts a trailing slash but never produces one', async () => {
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

  describe('release builds (CAP_RELEASE=1)', () => {
    it('refuses the development default when CAP_SERVER_URL is not set', async () => {
      vi.stubEnv('CAP_RELEASE', '1');
      vi.stubEnv('CAP_SERVER_URL', '');

      await expect(loadConfig()).rejects.toThrow(/needs CAP_SERVER_URL/);
    });

    it('refuses a *.vercel.app host, even when set explicitly', async () => {
      vi.stubEnv('CAP_RELEASE', '1');
      vi.stubEnv('CAP_SERVER_URL', 'https://grabyourperks.vercel.app');

      await expect(loadConfig()).rejects.toThrow(/vercel\.app/);
    });

    it('accepts an explicit custom domain', async () => {
      vi.stubEnv('CAP_RELEASE', '1');
      vi.stubEnv('CAP_SERVER_URL', 'https://www.grabyourperks.co.uk');
      const config = await loadConfig();

      expect(config.server?.url).toBe('https://www.grabyourperks.co.uk');
    });

    it('still allows the default for development when CAP_RELEASE is not 1', async () => {
      vi.stubEnv('CAP_RELEASE', '');
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(config.server?.url).toBe('https://grabyourperks.vercel.app');
    });
  });

  describe('server', () => {
    it('allows navigation to the server host and nothing else', async () => {
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(config.server?.allowNavigation).toEqual(['grabyourperks.vercel.app']);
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

  describe('iOS app-bound domains', () => {
    function appBoundDomains(): string[] {
      const plist = readFrontendFile('ios', 'App', 'App', 'Info.plist');
      const array = plist.match(/<key>WKAppBoundDomains<\/key>\s*<array>([\s\S]*?)<\/array>/);
      return [...(array?.[1] ?? '').matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]);
    }

    it('lists the server host in Info.plist, so a domain change cannot drift silently', async () => {
      vi.stubEnv('CAP_SERVER_URL', '');
      const config = await loadConfig();

      expect(appBoundDomains()[0]).toBe(config.server?.allowNavigation?.[0]);
    });

    it('also lists localhost, which serves the bundled offline page', () => {
      expect(appBoundDomains()).toContain('localhost');
    });
  });

  describe('Android manifest', () => {
    const manifest = () => readFrontendFile('android', 'app', 'src', 'main', 'AndroidManifest.xml');

    it('does not back up app data (the WebView cookie store holds the session)', () => {
      expect(manifest()).toContain('android:allowBackup="false"');
    });

    it('refuses cleartext traffic explicitly', () => {
      expect(manifest()).toContain('android:usesCleartextTraffic="false"');
    });

    it('does not expose all of external storage through the FileProvider', () => {
      const paths = readFrontendFile(
        'android',
        'app',
        'src',
        'main',
        'res',
        'xml',
        'file_paths.xml'
      );

      expect(paths).not.toMatch(/<external-path\b/);
    });
  });

  describe('package scripts', () => {
    const scripts = (): Record<string, string> =>
      JSON.parse(readFrontendFile('package.json')).scripts;

    it('stamps the offline page after every copy and has a release sync', () => {
      expect(scripts()['capacitor:copy:after']).toBe('node scripts/stamp-offline-page.mjs');
      expect(scripts()['cap:sync:release']).toBe('node scripts/cap-sync-release.mjs');
    });

    it('has dropped the static-export and one-off scripts', () => {
      const names = Object.keys(scripts());

      for (const gone of [
        'build:mobile',
        'ios:build',
        'android:build',
        'cap:init',
        'cap:add:ios',
        'cap:add:android',
      ]) {
        expect(names).not.toContain(gone);
      }
      expect(names).toContain('cap:update');
    });
  });

  describe('bundled pages', () => {
    const read = (name: string) => readFrontendFile('mobile-shell', name);

    it('has an index.html so that cap sync has something to copy', () => {
      expect(existsSync(path.join(FRONTEND_ROOT, 'mobile-shell', 'index.html'))).toBe(true);
    });

    it('offline.html is valid on its own: it carries an https fallback Retry URL', () => {
      const match = read('offline.html').match(
        /<meta name="grabyourperks-server-url" content="([^"]+)"/
      );

      expect(match?.[1]).toMatch(/^https:\/\/[^/]+$/);
    });

    it('offline.html is self-contained: no external requests, inline CSS, light and dark', () => {
      const html = read('offline.html');

      expect(html).not.toMatch(/<link\b/i);
      expect(html).not.toMatch(/<script[^>]*\ssrc=/i);
      expect(html).not.toMatch(/<img\b/i);
      expect(html).not.toMatch(/<iframe\b/i);
      expect(html).not.toMatch(/\bfetch\(/);
      expect(html).not.toMatch(/XMLHttpRequest/);
      expect(html).not.toMatch(/@import/i);
      expect(html).not.toMatch(/url\(\s*['"]?https?:/i);
      expect(html).toContain('<style>');
      expect(html).toContain('prefers-color-scheme: dark');
      expect(html).toMatch(/<button[^>]*id="retry"/);
      expect(html).toMatch(/<html lang="[a-z-]+"/i);
    });

    it('offline.html is neutral (Android shows it for HTTP errors too) and makes no false claims', () => {
      const html = read('offline.html');

      expect(html).toContain("GrabYourPerks couldn't load this page");
      expect(html).not.toMatch(/saved offers/i);
      // The connection hint is hidden unless the device reports it is offline.
      expect(html).toMatch(/<p id="offline-hint" hidden>/);
      expect(html).toContain('navigator.onLine');
    });
  });
});
