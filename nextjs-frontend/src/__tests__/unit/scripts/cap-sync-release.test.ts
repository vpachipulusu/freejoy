// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  INFO_PLIST,
  assertAppBoundDomain,
  checkRelease,
  readAppBoundDomains,
  serverHost,
} from '../../../../scripts/cap-sync-release.mjs';

const FRONTEND_ROOT = path.resolve(__dirname, '../../../..');
const SCRIPT = path.join(FRONTEND_ROOT, 'scripts', 'cap-sync-release.mjs');

const plistWith = (domains: string[]) => `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <!-- <string>commented.example.com</string> -->
  <key>WKAppBoundDomains</key>
  <array>
${domains.map((domain) => `    <string>${domain}</string>`).join('\n')}
  </array>
</dict>
</plist>`;

describe('readAppBoundDomains', () => {
  it('lists the entries in order, lower-cased and trimmed', () => {
    expect(readAppBoundDomains(plistWith(['Www.Freejoy.co.uk', ' localhost ']))).toEqual([
      'www.freejoy.co.uk',
      'localhost',
    ]);
  });

  it('ignores commented-out entries', () => {
    expect(readAppBoundDomains(plistWith(['a.example.com']))).not.toContain(
      'commented.example.com'
    );
  });

  it('is empty when the key is missing', () => {
    expect(readAppBoundDomains('<plist><dict></dict></plist>')).toEqual([]);
  });

  it('reads the committed Info.plist', () => {
    const committed = readFileSync(path.join(FRONTEND_ROOT, INFO_PLIST), 'utf8');

    expect(readAppBoundDomains(committed)).toContain('localhost');
  });
});

describe('serverHost', () => {
  it('returns the lower-cased host', () => {
    expect(serverHost('https://WWW.Freejoy.co.uk')).toBe('www.freejoy.co.uk');
  });

  it.each([undefined, '', '   '])('throws when the URL is %j', (value) => {
    expect(() => serverHost(value)).toThrow(/CAP_SERVER_URL must be set/);
  });

  it('throws when the URL cannot be parsed', () => {
    expect(() => serverHost('not a url')).toThrow(/absolute https URL/);
  });
});

describe('assertAppBoundDomain', () => {
  it('passes when the host is listed', () => {
    expect(() =>
      assertAppBoundDomain({
        plist: plistWith(['www.freejoy.co.uk', 'localhost']),
        serverUrl: 'https://www.freejoy.co.uk',
      })
    ).not.toThrow();
  });

  it('matches case-insensitively and anywhere in the list', () => {
    expect(() =>
      assertAppBoundDomain({
        plist: plistWith(['localhost', 'WWW.Freejoy.co.uk']),
        serverUrl: 'https://www.freejoy.co.uk',
      })
    ).not.toThrow();
  });

  it('throws, naming the host, when the host is not listed', () => {
    expect(() =>
      assertAppBoundDomain({
        plist: plistWith(['freejoy.vercel.app', 'localhost']),
        serverUrl: 'https://www.freejoy.co.uk',
      })
    ).toThrow(/does not list "www\.freejoy\.co\.uk"/);
  });

  it('does not accept a longer host that merely starts with the server host', () => {
    expect(() =>
      assertAppBoundDomain({
        plist: plistWith(['www.freejoy.co.uk.evil.example']),
        serverUrl: 'https://www.freejoy.co.uk',
      })
    ).toThrow(/does not list/);
  });

  it('throws when the plist has no WKAppBoundDomains at all', () => {
    expect(() =>
      assertAppBoundDomain({ plist: '<plist></plist>', serverUrl: 'https://www.freejoy.co.uk' })
    ).toThrow(/does not list/);
  });

  it('throws when CAP_SERVER_URL is missing', () => {
    expect(() => assertAppBoundDomain({ plist: plistWith(['localhost']), serverUrl: '' })).toThrow(
      /CAP_SERVER_URL must be set/
    );
  });
});

describe('checkRelease and the entry point', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'cap-sync-release-'));
    mkdirSync(path.dirname(path.join(rootDir, INFO_PLIST)), { recursive: true });
    writeFileSync(path.join(rootDir, INFO_PLIST), plistWith(['www.freejoy.co.uk', 'localhost']));
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  it('reads Info.plist under the given root', () => {
    expect(() =>
      checkRelease({ rootDir, env: { CAP_SERVER_URL: 'https://www.freejoy.co.uk' } })
    ).not.toThrow();
    expect(() =>
      checkRelease({ rootDir, env: { CAP_SERVER_URL: 'https://other.example.com' } })
    ).toThrow(/does not list "other\.example\.com"/);
  });

  // The script is copied into a temporary root that has no node_modules, so if the guard ever stopped blocking,
  // the run would fail at the missing Capacitor CLI instead of starting a real `cap sync` in this checkout.
  function runCopiedScript(env: Record<string, string | undefined>) {
    const scriptDir = path.join(rootDir, 'scripts');
    mkdirSync(scriptDir, { recursive: true });
    const copy = path.join(scriptDir, 'cap-sync-release.mjs');
    copyFileSync(SCRIPT, copy);
    return spawnSync(process.execPath, [copy], {
      cwd: rootDir,
      env: { ...process.env, CAP_SERVER_URL: undefined, ...env },
      encoding: 'utf8',
    });
  }

  it('exits 1 with the guard message, before any sync, when the host is not listed', () => {
    const result = runCopiedScript({ CAP_SERVER_URL: 'https://not-listed.example.com' });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('cap-sync-release:');
    expect(result.stderr).toContain('does not list "not-listed.example.com"');
    expect(result.stderr).not.toContain('capacitor');
  });

  it('exits 1 when CAP_SERVER_URL is unset', () => {
    const result = runCopiedScript({});

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('CAP_SERVER_URL must be set');
  });

  it('tells the owner to add the host as an additional entry, not as the first', () => {
    const result = runCopiedScript({ CAP_SERVER_URL: 'https://not-listed.example.com' });

    expect(result.stderr).toContain('additional entry');
    expect(result.stderr).not.toContain('first entry,');
  });

  it('gets past the guard when the host is listed (and then stops at the missing CLI, not a real sync)', () => {
    const result = runCopiedScript({ CAP_SERVER_URL: 'https://www.freejoy.co.uk' });

    expect(result.stderr).not.toContain('does not list');
    expect(result.status).not.toBe(0);
  });
});
