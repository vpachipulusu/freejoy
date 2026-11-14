// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Guards for the mobile release pipeline (FREEJ-77). The pipeline itself cannot run here (it needs the stores,
// macOS and secrets), so these tests pin the properties that a careless edit would break silently: the app id in
// three places, "not in the CI gate", no secret outside an env mapping, and docs that name every secret.
const FRONTEND_ROOT = path.resolve(__dirname, '../../../..');
const REPO_ROOT = path.resolve(FRONTEND_ROOT, '..');

const read = (...segments: string[]) => readFileSync(path.join(REPO_ROOT, ...segments), 'utf8');
const workflow = read('.github', 'workflows', 'mobile.yml');
const lines = workflow.split(/\r?\n/);

describe('app id', () => {
  const appId = read('nextjs-frontend', 'capacitor.config.ts').match(
    /const APP_ID = '([^']+)'/
  )?.[1];
  const appfile = read('nextjs-frontend', 'fastlane', 'Appfile');

  it('is the one capacitor.config.ts declares', () => {
    expect(appId).toBe('uk.co.freejoy.app');
  });

  it('is the app_identifier and package_name in fastlane/Appfile', () => {
    expect(appfile).toContain(`app_identifier("${appId}")`);
    expect(appfile).toContain(`package_name("${appId}")`);
  });

  it('is the Android applicationId', () => {
    expect(read('nextjs-frontend', 'android', 'app', 'build.gradle')).toContain(
      `applicationId "${appId}"`
    );
  });
});

describe('mobile.yml triggers', () => {
  it('starts only by hand or by a mobile-v* tag', () => {
    expect(workflow).toMatch(/^on:\r?\n {2}workflow_dispatch:/m);
    expect(workflow).toMatch(/tags: \['mobile-v\*'\]/);
    expect(workflow).not.toMatch(/^\s+(pull_request|pull_request_target|schedule|workflow_call):/m);
  });

  it('is not called from, or needed by, the CI gate', () => {
    const ci = read('.github', 'workflows', 'ci.yml');

    expect(ci).not.toMatch(/mobile/i);
  });

  it('has read-only repository permissions and a concurrency group per ref', () => {
    expect(workflow).toMatch(/^permissions:\r?\n {2}contents: read\r?\n/m);
    expect(workflow).toMatch(/group: mobile-release-\$\{\{ github\.ref \}\}/);
  });

  it('runs both store jobs in the mobile-release environment', () => {
    expect(workflow.match(/^ {4}environment: mobile-release$/gm)).toHaveLength(2);
  });
});

describe('mobile.yml secrets', () => {
  it('references a secret only as an environment variable of a step', () => {
    const uses = lines.filter((line) => line.includes('secrets.'));

    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) {
      if (line.trimStart().startsWith('#')) continue;
      expect(line).toMatch(/^ {10}[A-Z][A-Z0-9_]+: \$\{\{ secrets\.[A-Z][A-Z0-9_]+ \}\}$/);
    }
  });

  it('never decodes a secret into the workspace', () => {
    expect(workflow).not.toMatch(/>\s*(\.\/)?(nextjs-frontend|android|ios|fastlane)\//);
    expect(workflow).toContain('$RUNNER_TEMP/upload-keystore.jks');
    expect(workflow).toContain('$RUNNER_TEMP/play-service-account.json');
  });

  it('deletes the decoded files even when the job fails', () => {
    expect(workflow).toMatch(
      /if: always\(\)\r?\n\s+run: rm -f "\$RUNNER_TEMP\/upload-keystore\.jks" "\$RUNNER_TEMP\/play-service-account\.json"/
    );
  });

  it('is described, name by name, in docs/developer/mobile-release.md', () => {
    const doc = read('docs', 'developer', 'mobile-release.md');
    const names = new Set(
      [...workflow.matchAll(/\b(?:secrets|vars)\.([A-Z][A-Z0-9_]+)/g)].map((match) => match[1])
    );

    expect(names.size).toBeGreaterThanOrEqual(12);
    for (const name of names) {
      expect(doc, `${name} is missing from mobile-release.md`).toContain(name);
    }
  });
});

describe('mobile.yml action pinning', () => {
  const uses = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^\s*(- )?uses: /.test(line));

  it('pins every action to a commit SHA, except the ones marked TODO(FREEJ-77)', () => {
    expect(uses.length).toBeGreaterThan(0);
    const unpinned = uses
      .filter(({ line }) => !/uses: [\w./-]+@[0-9a-f]{40}\b/.test(line))
      .map(({ line }) => line.trim());

    expect(unpinned).toEqual([
      'uses: gradle/actions/wrapper-validation@v4',
      '- uses: actions/setup-java@v4',
    ]);
    for (const { index } of uses.filter(({ line }) => unpinned.includes(line.trim()))) {
      expect(lines.slice(Math.max(0, index - 4), index).join('\n')).toContain('TODO(FREEJ-77)');
    }
  });
});

describe('Android release signing in Gradle', () => {
  const gradle = read('nextjs-frontend', 'android', 'app', 'build.gradle');

  it('reads the four ANDROID_* variables and applies only when the keystore path is set', () => {
    for (const name of [
      'ANDROID_KEYSTORE_PATH',
      'ANDROID_KEYSTORE_PASSWORD',
      'ANDROID_KEY_ALIAS',
      'ANDROID_KEY_PASSWORD',
    ]) {
      expect(gradle).toContain(name);
    }
    expect(gradle).toMatch(/if \(keystorePath\) \{\s+signingConfig signingConfigs\.release/);
  });

  it('has no password or alias literal', () => {
    expect(gradle).not.toMatch(/(storePassword|keyPassword|keyAlias)\s+['"]/);
  });

  it('no longer carries the template test dependencies', () => {
    expect(gradle).not.toMatch(/junit|espresso|androidx\.test/i);
  });
});

describe('fastlane', () => {
  const fastfile = read('nextjs-frontend', 'fastlane', 'Fastfile');

  it('defines the three lanes the workflow calls', () => {
    expect(workflow).toContain('bundle exec fastlane android internal');
    expect(workflow).toContain('bundle exec fastlane ios beta');
    expect(workflow).toContain('bundle exec fastlane ios bootstrap_signing');
    expect(fastfile).toMatch(/lane :internal do/);
    expect(fastfile).toMatch(/lane :beta do/);
    expect(fastfile).toMatch(/lane :bootstrap_signing do/);
  });

  it('uploads to the internal track as a draft and to TestFlight without waiting', () => {
    expect(fastfile).toContain('track: "internal"');
    expect(fastfile).toContain('release_status: "draft"');
    expect(fastfile).toContain('skip_waiting_for_build_processing: true');
  });

  it('never creates certificates in CI: match runs read-only in the beta lane', () => {
    const beta = fastfile.slice(fastfile.indexOf('lane :beta do'));

    expect(beta).toMatch(/readonly: true/);
  });

  it('pins fastlane to major version 2', () => {
    expect(read('nextjs-frontend', 'Gemfile')).toMatch(/gem "fastlane", ">= 2\.\d+", "< 3"/);
  });
});
