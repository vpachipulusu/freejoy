// `npm run cap:sync:release` (FREEJ-71, FREEJ-77): runs `cap sync` with CAP_RELEASE=1, so capacitor.config.ts refuses
// the development default server URL. CAP_SERVER_URL must be exported in the shell (the CLI does not read .env files).
// A script rather than `CAP_RELEASE=1 cap sync` so that it works in cmd.exe and PowerShell as well.
//
// Before syncing it checks that WKAppBoundDomains in ios/App/App/Info.plist lists the host of CAP_SERVER_URL.
// The plist is not generated, and iOS refuses to load a host that is not listed (limitsNavigationsToAppBoundDomains),
// so a store build for a new domain would otherwise ship an app that cannot open the site.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const INFO_PLIST = 'ios/App/App/Info.plist';

const APP_BOUND_DOMAINS = /<key>WKAppBoundDomains<\/key>\s*<array>([\s\S]*?)<\/array>/;

/** The hosts listed under WKAppBoundDomains, lower-cased, in file order. Empty when the key is missing. */
export function readAppBoundDomains(plist) {
  const withoutComments = plist.replace(/<!--[\s\S]*?-->/g, '');
  const array = withoutComments.match(APP_BOUND_DOMAINS);
  return [...(array?.[1] ?? '').matchAll(/<string>([^<]*)<\/string>/g)].map((match) =>
    match[1].trim().toLowerCase()
  );
}

/** The host of CAP_SERVER_URL. Throws when it is unset or not a URL (capacitor.config.ts checks the rest). */
export function serverHost(rawUrl) {
  const value = rawUrl?.trim();
  if (!value) {
    throw new Error('CAP_SERVER_URL must be set to the production domain for a release sync');
  }
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    throw new Error('CAP_SERVER_URL must be an absolute https URL such as https://example.com');
  }
}

/** Throws unless the plist's WKAppBoundDomains contains the host of the server URL. */
export function assertAppBoundDomain({ plist, serverUrl }) {
  const host = serverHost(serverUrl);
  if (!readAppBoundDomains(plist).includes(host)) {
    throw new Error(
      `${INFO_PLIST} WKAppBoundDomains does not list "${host}" (the host of CAP_SERVER_URL). ` +
        'Add it as an additional entry (keep the first entry and localhost), then run the sync again: without it iOS refuses to load the site.'
    );
  }
}

/** Runs the release checks against the files under rootDir. */
export function checkRelease({ rootDir, env }) {
  const plist = readFileSync(path.join(rootDir, INFO_PLIST), 'utf8');
  assertAppBoundDomain({ plist, serverUrl: env.CAP_SERVER_URL });
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  checkRelease({ rootDir: root, env: process.env });

  const cli = path.join(root, 'node_modules/@capacitor/cli/bin/capacitor');
  const result = spawnSync(process.execPath, [cli, 'sync', ...process.argv.slice(2)], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CAP_RELEASE: '1' },
  });
  process.exit(result.status ?? 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`cap-sync-release: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
