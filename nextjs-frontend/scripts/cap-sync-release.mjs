// `npm run cap:sync:release` (FREEJ-71): runs `cap sync` with CAP_RELEASE=1, so capacitor.config.ts refuses the
// development default server URL. CAP_SERVER_URL must be exported in the shell (the CLI does not read .env files).
// A script rather than `CAP_RELEASE=1 cap sync` so that it works in cmd.exe and PowerShell as well.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'node_modules/@capacitor/cli/bin/capacitor');

const result = spawnSync(process.execPath, [cli, 'sync', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, CAP_RELEASE: '1' },
});
process.exit(result.status ?? 1);
