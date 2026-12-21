// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  COPIED_OFFLINE_PAGES,
  stampOfflinePage,
  stampPlatform,
} from '../../../../scripts/stamp-offline-page.mjs';

const FRONTEND_ROOT = path.resolve(__dirname, '../../../..');
const SCRIPT = path.join(FRONTEND_ROOT, 'scripts', 'stamp-offline-page.mjs');
const SOURCE_PAGE = readFileSync(path.join(FRONTEND_ROOT, 'mobile-shell', 'offline.html'), 'utf8');
const URL_META = /<meta name="grabyourperks-server-url" content="([^"]*)"/;

const retryUrlOf = (html: string) => html.match(URL_META)?.[1];

describe('stampOfflinePage', () => {
  it('writes the server URL into the Retry meta tag and changes nothing else', () => {
    const stamped = stampOfflinePage(SOURCE_PAGE, 'https://www.freejoy.co.uk');

    expect(retryUrlOf(stamped)).toBe('https://www.freejoy.co.uk');
    expect(stamped.replace(URL_META, '')).toBe(SOURCE_PAGE.replace(URL_META, ''));
  });

  it('is idempotent', () => {
    const once = stampOfflinePage(SOURCE_PAGE, 'https://a.example.com');

    expect(stampOfflinePage(once, 'https://a.example.com')).toBe(once);
  });

  it('escapes the URL so it cannot break out of the attribute', () => {
    const stamped = stampOfflinePage(SOURCE_PAGE, 'https://a.example.com/"><script>x</script>&$&');

    expect(retryUrlOf(stamped)).toBe(
      'https://a.example.com/&quot;&gt;&lt;script&gt;x&lt;/script&gt;&amp;$&amp;'
    );
  });

  it('throws when the page has no URL meta tag', () => {
    expect(() => stampOfflinePage('<html></html>', 'https://a.example.com')).toThrow(/no <meta/);
  });
});

describe('stampPlatform', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'stamp-offline-'));
    for (const relativePath of Object.values(COPIED_OFFLINE_PAGES)) {
      mkdirSync(path.dirname(path.join(rootDir, relativePath)), { recursive: true });
      writeFileSync(path.join(rootDir, relativePath), SOURCE_PAGE);
    }
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  const config = { server: { url: 'https://www.freejoy.co.uk' } };
  const copiedPage = (platform: 'android' | 'ios') =>
    readFileSync(path.join(rootDir, COPIED_OFFLINE_PAGES[platform]), 'utf8');

  it.each(['android', 'ios'] as const)('stamps the %s copy', (platform) => {
    const written = stampPlatform({ rootDir, platform, config });

    expect(written).toBe(path.join(rootDir, COPIED_OFFLINE_PAGES[platform]));
    expect(retryUrlOf(copiedPage(platform))).toBe('https://www.freejoy.co.uk');
  });

  it('leaves the other platform alone', () => {
    stampPlatform({ rootDir, platform: 'android', config });

    expect(copiedPage('ios')).toBe(SOURCE_PAGE);
  });

  it('does nothing for the web platform', () => {
    expect(stampPlatform({ rootDir, platform: 'web', config })).toBeNull();
  });

  it('throws when the config has no server.url', () => {
    expect(() => stampPlatform({ rootDir, platform: 'ios', config: {} })).toThrow(/server\.url/);
  });
});

describe('hook entry point', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'stamp-offline-cli-'));
    const target = path.join(rootDir, COPIED_OFFLINE_PAGES.android);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, SOURCE_PAGE);
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  const run = (overrides: Record<string, string>) => {
    const env = { ...process.env };
    delete env.CAPACITOR_ROOT_DIR;
    delete env.CAPACITOR_PLATFORM_NAME;
    delete env.CAPACITOR_CONFIG;
    return spawnSync(process.execPath, [SCRIPT], {
      env: { ...env, ...overrides },
      encoding: 'utf8',
    });
  };

  it('reads the CAPACITOR_* variables the CLI passes and stamps the copied page', () => {
    const result = run({
      CAPACITOR_ROOT_DIR: rootDir,
      CAPACITOR_PLATFORM_NAME: 'android',
      CAPACITOR_CONFIG: JSON.stringify({ server: { url: 'https://hook.example.com' } }),
    });

    expect(result.status).toBe(0);
    const copied = readFileSync(path.join(rootDir, COPIED_OFFLINE_PAGES.android), 'utf8');
    expect(retryUrlOf(copied)).toBe('https://hook.example.com');
  });

  it('fails with a clear message when run outside the Capacitor CLI', () => {
    const result = run({});

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Run this through the Capacitor CLI');
  });
});
