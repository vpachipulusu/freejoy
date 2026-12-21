// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Guards for the mobile release pipeline (FREEJ-77). The pipeline itself cannot run here (it needs the stores,
// macOS and secrets), so these tests pin the properties that a careless edit would break silently: the app id in
// several places, no secret outside an env mapping, the checkout order, the separate bootstrap, the action pins,
// and docs that name every secret. They avoid pinning wording or tool options.
const FRONTEND_ROOT = path.resolve(__dirname, '../../../..');
const REPO_ROOT = path.resolve(FRONTEND_ROOT, '..');

const read = (...segments: string[]) => readFileSync(path.join(REPO_ROOT, ...segments), 'utf8');
const workflow = read('.github', 'workflows', 'mobile.yml');
const lines = workflow.split(/\r?\n/);

/** The workflow's jobs as { name -> lines of the job }. */
function jobsOf(source: string[]): Map<string, string[]> {
  const jobs = new Map<string, string[]>();
  const start = source.findIndex((line) => /^jobs:\s*$/.test(line));
  let current: string[] | null = null;
  for (const line of source.slice(start + 1)) {
    const header = line.match(/^ {2}([a-z][a-z0-9-]*):\s*$/);
    if (header) {
      current = [];
      jobs.set(header[1], current);
    } else if (current) {
      current.push(line);
    }
  }
  return jobs;
}

/** A job's steps, each as its lines (a step starts at a line indented six spaces with "- "). */
function stepsOf(jobLines: string[]): string[][] {
  const steps: string[][] = [];
  for (const line of jobLines) {
    if (/^ {6}- /.test(line)) steps.push([line]);
    else if (steps.length > 0) steps[steps.length - 1].push(line);
  }
  return steps;
}

const jobs = jobsOf(lines);

describe('app id', () => {
  const appId = read('nextjs-frontend', 'capacitor.config.ts').match(
    /const APP_ID = '([^']+)'/
  )?.[1];
  const appfile = read('nextjs-frontend', 'fastlane', 'Appfile');

  it('is the one capacitor.config.ts declares', () => {
    expect(appId).toBe('uk.co.grabyourperks.app');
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

describe('mobile.yml triggers and jobs', () => {
  it('starts only by hand or by a mobile-v* tag', () => {
    expect(workflow).toMatch(/^on:\r?\n {2}workflow_dispatch:/m);
    expect(workflow).toMatch(/tags: \['mobile-v\*'\]/);
    expect(workflow).not.toMatch(/^\s+(pull_request|pull_request_target|schedule|workflow_call):/m);
  });

  it('has the plan job and the three jobs that do the work', () => {
    expect([...jobs.keys()]).toEqual(['plan', 'android', 'ios', 'bootstrap-signing']);
  });

  it('runs the store jobs in mobile-release and the bootstrap in its own environment', () => {
    const environmentOf = (name: string) =>
      jobs.get(name)?.find((line) => /^ {4}environment:/.test(line));

    expect(environmentOf('android')).toMatch(/environment: mobile-release$/);
    expect(environmentOf('ios')).toMatch(/environment: mobile-release$/);
    expect(environmentOf('bootstrap-signing')).toMatch(/environment: mobile-signing-bootstrap$/);
  });
});

describe('checkout order', () => {
  it.each([...jobs.keys()])(
    'in %s, no run step before checkout relies on the default working directory',
    (name) => {
      const jobLines = jobs.get(name) ?? [];
      const steps = stepsOf(jobLines);
      const checkoutAt = steps.findIndex((step) =>
        step.some((line) => /uses: actions\/checkout@/.test(line))
      );
      const hasDefaultDirectory = jobLines.some((line) => /^ {4}defaults:/.test(line));

      expect(checkoutAt).toBeGreaterThanOrEqual(0);
      if (!hasDefaultDirectory) return;
      for (const step of steps.slice(0, checkoutAt)) {
        const runsAScript = step.some((line) => /^ {8}run:/.test(line));
        const hasOwnDirectory = step.some((line) => /^ {8}working-directory:/.test(line));
        expect(runsAScript && !hasOwnDirectory, step.join('\n')).toBe(false);
      }
    }
  );
});

describe('bootstrap separation', () => {
  it('does not install npm packages or sync Capacitor in the bootstrap job', () => {
    const bootstrap = (jobs.get('bootstrap-signing') ?? []).join('\n');

    expect(bootstrap).not.toMatch(/npm (ci|install|run)/);
    expect(bootstrap).not.toMatch(/cap:sync|setup-node/);
  });

  it('keeps the bootstrap-only secrets out of the other jobs', () => {
    for (const name of ['plan', 'android', 'ios']) {
      expect((jobs.get(name) ?? []).join('\n'), name).not.toMatch(/(ASC|MATCH)_BOOTSTRAP/);
    }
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
  });

  it('deletes the decoded keystore even when the job fails', () => {
    expect(workflow).toMatch(
      /if: always\(\)\r?\n\s+run: rm -f "\$RUNNER_TEMP\/upload-keystore\.jks"/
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
});

describe('iOS shared scheme', () => {
  it('builds the App target of the committed project', () => {
    const iosProject = ['nextjs-frontend', 'ios', 'App', 'App.xcodeproj'];
    const scheme = read(...iosProject, 'xcshareddata', 'xcschemes', 'App.xcscheme');
    const project = read(...iosProject, 'project.pbxproj');
    const targetId = project.match(
      /([0-9A-F]{24}) \/\* App \*\/ = \{\s+isa = PBXNativeTarget;/
    )?.[1];

    expect(targetId).toBeDefined();
    expect(scheme).toContain(`BlueprintIdentifier = "${targetId}"`);
    expect(scheme).toMatch(/<ArchiveAction\s+buildConfiguration = "Release"/);
  });
});
