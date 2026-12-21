import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor config for the mobile shell (ADR-014, FREEJ-71).
 *
 * The app is a remote shell: the WebView loads the live site at `server.url`, so the `session` cookie stays
 * first-party and server actions keep working. `webDir` holds only the bundled offline page (`mobile-shell/`).
 * Anything under `server` that is not `url`, `errorPath`, `allowNavigation` or `androidScheme` is deliberately
 * left unset, in particular `cleartext`: the shell never talks plain http.
 *
 * The Capacitor CLI does not load `.env` files. `CAP_SERVER_URL` and `CAP_RELEASE` must be exported in the shell
 * that runs `cap sync`; `npm run cap:sync:release` sets `CAP_RELEASE` for you.
 *
 * The app ID and name are not overridable here: they are written into the committed native projects
 * (`android/app/build.gradle`, `ios/App/App.xcodeproj`, `strings.xml`, `Info.plist`), so an override would only
 * change the copied config and leave the app inconsistent.
 */

const APP_ID = 'uk.co.grabyourperks.app';
const APP_NAME = 'GrabYourPerks';
// Development default. Release builds refuse it (see resolveServerUrl): the owner's custom domain replaces it
// before store release (ADR-014 section 7).
const DEFAULT_SERVER_URL = 'https://grabyourperks.vercel.app';

// Brand token from src/app/globals.css (deep navy ink).
const BRAND_NAVY = '#0f1729';

/** The site the shell loads: an https origin with no path, query or credentials. */
function resolveServerUrl(raw: string | undefined, release: boolean): URL {
  const explicit = raw?.trim();
  if (release && !explicit) {
    throw new Error(
      'CAP_RELEASE=1 needs CAP_SERVER_URL set to the production domain, not the default'
    );
  }
  const value = explicit || DEFAULT_SERVER_URL;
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
  if (release && url.hostname.endsWith('.vercel.app')) {
    throw new Error(
      'CAP_RELEASE=1 does not allow a *.vercel.app host: use the production custom domain'
    );
  }
  return url;
}

const serverUrl = resolveServerUrl(process.env.CAP_SERVER_URL, process.env.CAP_RELEASE === '1');

const config: CapacitorConfig = {
  appId: APP_ID,
  appName: APP_NAME,
  webDir: 'mobile-shell',
  appendUserAgent: 'GrabYourPerksApp',
  server: {
    // An origin without a trailing slash: Android compares origins and a slash breaks the match.
    url: serverUrl.origin,
    // Bundled page shown when the site cannot be reached (relative to webDir). Android also shows it for
    // HTTP errors (404, 429, 500) on the main frame; iOS only for load failures.
    errorPath: 'offline.html',
    // Every other origin opens in the system browser, not the WebView.
    allowNavigation: [serverUrl.hostname],
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 2000,
      launchAutoHide: true,
      // The Android launch splash comes from Theme.SplashScreen (android/app/src/main/res/values/styles.xml),
      // not from this config, so only the show duration and auto hide apply there. Icons and splash artwork are
      // still the stock ones: FREEJ-76.
      backgroundColor: BRAND_NAVY,
    },
    StatusBar: {
      // Follow the system light or dark mode, which is also what the site does (prefers-color-scheme). The
      // background colour option is not offered here: it has no effect on Android 15 and later.
      style: 'DEFAULT',
    },
    Keyboard: {
      resize: 'body',
      style: 'default',
      resizeOnFullScreen: true,
    },
  },
  ios: {
    contentInset: 'always',
    // Pairs with WKAppBoundDomains in ios/App/App/Info.plist. Capacitor iOS treats any URL that starts with
    // the server.url string as in-app, so https://grabyourperks.vercel.app.evil.example would otherwise load with
    // the bridge. App-bound domains make WebKit refuse hosts that are not listed.
    limitsNavigationsToAppBoundDomains: true,
  },
  android: {
    buildOptions: {
      keystorePath: process.env.ANDROID_KEYSTORE_PATH,
      keystoreAlias: process.env.ANDROID_KEYSTORE_ALIAS,
    },
  },
};

export default config;
