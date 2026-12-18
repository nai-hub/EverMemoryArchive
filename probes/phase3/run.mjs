import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const lib = resolve(process.env.PENGUIN_LIB || join(homedir(), '.penguin/lib'));
const sdk = join(lib, 'node_modules/@prismshadow/penguin-core/dist/index.js');
if (!existsSync(sdk)) {
  console.error('BLOCKED: Penguin SDK missing; set PENGUIN_LIB to the trusted release lib directory');
  process.exitCode = 2;
} else {
  const tmp = mkdtempSync(join(tmpdir(), 'ema-probe-'));
  try {
    const result = spawnSync(process.execPath, ['--permission', `--allow-fs-read=${lib}`,
      `--allow-fs-read=${import.meta.dirname}`, `--allow-fs-read=${tmp}`, `--allow-fs-write=${tmp}`,
      join(import.meta.dirname, 'host.mjs'), sdk], {
      env: { HOME: tmp, TMPDIR: tmp, PENGUIN_HOME: join(tmp, 'isolated') },
      cwd: tmp, stdio: ['ignore','inherit','inherit'], timeout: 30000,
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally {
    rmSync(tmp, { recursive: true });
  }
}
