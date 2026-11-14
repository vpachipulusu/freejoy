import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor config for the mobile shell (ADR-014, FREEJ-71).
 *
 * The app is a remote shell: the WebView loads the live site at `server.url`, so the `session` cookie stays
 * first-party and server actions keep working. `webDir` holds only the bundled offline page (`mobile-shell/`).
 * Anything under `server` that is not `url`, `errorPath`, `allowNavigation` or `androidScheme` is deliberately
 * left unset, in particular `cleartext`: the shell never talks plain http.
 */

const DEFAULT_APP_ID = 'uk.co.freejoy.app';
const DEFAULT_APP_NAME = 'Freejoy';
// Before store release the owner's custom domain replaces this (ADR-014 section 7); until then the Vercel host
// is used for development builds only. Keep the Retry URL in mobile-shell/offline.html equal to it.
const DEFAULT_SERVER_URL = 'https://freejoy.vercel.app';

// Brand tokens from src/app/globals.css (deep navy ink, ivory paper).
const BRAND_NAVY = '#0f1729';
const BRAND_IVORY = '#fcfaf8';

/** The site the shell loads: an https origin with no path, query or credentials. */
function resolveServerUrl(raw: string | undefined): URL {
  const value = raw?.trim() || DEFAULT_SERVER_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('CAP_SERVER_URL must be an absolute https URL such as https://example.com');
  }
  if (url.protocol !== 'https:') {
    throw new Error('CAP_SERVER_URL must use https');
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error(
      'CAP_SERVER_URL must be a bare origin with no path, query, fragment or credentials'
    );
  }
  return url;
}

const serverUrl = resolveServerUrl(process.env.CAP_SERVER_URL);

const config: CapacitorConfig = {
  appId: process.env.APP_ID || DEFAULT_APP_ID,
  appName: process.env.APP_NAME || DEFAULT_APP_NAME,
  webDir: 'mobile-shell',
  appendUserAgent: 'FreejoyApp',
  server: {
    url: serverUrl.origin,
    // Bundled page shown when the site cannot be reached (relative to webDir).
    errorPath: 'offline.html',
    // Every other origin opens in the system browser, not the WebView.
    allowNavigation: [serverUrl.hostname],
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      launchAutoHide: true,
      backgroundColor: BRAND_NAVY,
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
    StatusBar: {
      // Follow the system light or dark mode, which is also what the site does (prefers-color-scheme).
      style: 'DEFAULT',
      backgroundColor: BRAND_IVORY,
    },
    Keyboard: {
      resize: 'body',
      style: 'default',
      resizeOnFullScreen: true,
    },
  },
  ios: {
    contentInset: 'always',
  },
  android: {
    buildOptions: {
      keystorePath: process.env.ANDROID_KEYSTORE_PATH,
      keystoreAlias: process.env.ANDROID_KEYSTORE_ALIAS,
    },
  },
};

export default config;
