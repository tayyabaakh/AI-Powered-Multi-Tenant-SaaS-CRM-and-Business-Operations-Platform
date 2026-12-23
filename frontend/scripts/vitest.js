import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';

// VS Code opens Windows folders as `d:\…`, while Node resolves modules as `D:\…`. Vitest then
// loads itself twice and finds no tests, so start it from the real spelling of the path.
const { status } = spawnSync(
  process.execPath,
  ['node_modules/vitest/vitest.mjs', ...process.argv.slice(2)],
  { cwd: realpathSync.native('.'), stdio: 'inherit' },
);
process.exit(status ?? 1);
