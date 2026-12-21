// Capacitor `capacitor:copy:after` hook (FREEJ-71). `cap copy` and `cap sync` run it once per platform, after the
// web assets are copied, with CAPACITOR_ROOT_DIR, CAPACITOR_PLATFORM_NAME and CAPACITOR_CONFIG (the resolved config
// as JSON) in the environment. It writes server.url into the copied offline.html, so the Retry button always loads
// the site the app is configured for. The committed mobile-shell/offline.html is not modified.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Where `cap copy` puts the web assets, per platform (relative to the frontend root).
export const COPIED_OFFLINE_PAGES = {
  android: 'android/app/src/main/assets/public/offline.html',
  ios: 'ios/App/App/public/offline.html',
};

const SERVER_URL_META = /(<meta\s+name="grabyourperks-server-url"\s+content=")[^"]*(")/;

const escapeAttribute = (value) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Returns the page with the Retry URL set to serverUrl. Throws when the page has no URL meta tag. */
export function stampOfflinePage(html, serverUrl) {
  if (!SERVER_URL_META.test(html)) {
    throw new Error('offline.html has no <meta name="grabyourperks-server-url"> tag to stamp');
  }
  // A replacer function, so "$" in the URL is never read as a replacement pattern.
  return html.replace(
    SERVER_URL_META,
    (_match, open, close) => open + escapeAttribute(serverUrl) + close
  );
}

/** Stamps the copied offline page of one platform. Returns the file written, or null for other platforms (web). */
export function stampPlatform({ rootDir, platform, config }) {
  const relativePath = COPIED_OFFLINE_PAGES[platform];
  if (!relativePath) return null;
  const serverUrl = config?.server?.url;
  if (typeof serverUrl !== 'string' || !serverUrl) {
    throw new Error(
      'server.url is missing from the Capacitor config, so there is no Retry URL to stamp'
    );
  }
  const file = path.join(rootDir, relativePath);
  writeFileSync(file, stampOfflinePage(readFileSync(file, 'utf8'), serverUrl));
  return file;
}

function main() {
  const rootDir = process.env.CAPACITOR_ROOT_DIR;
  const platform = process.env.CAPACITOR_PLATFORM_NAME;
  if (!rootDir || !platform || !process.env.CAPACITOR_CONFIG) {
    throw new Error(
      'Run this through the Capacitor CLI (npx cap copy or sync): it sets the CAPACITOR_* variables'
    );
  }
  stampPlatform({ rootDir, platform, config: JSON.parse(process.env.CAPACITOR_CONFIG) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`stamp-offline-page: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
