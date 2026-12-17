import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Keep opt-in provider tests and local Penguin settings out of the unit suite.
const home = mkdtempSync(join(tmpdir(), "ema-tests-"));
try {
  const result = spawnSync(
    process.env.npm_execpath ?? "pnpm",
    ["-r", "--workspace-concurrency=2", "--no-bail", "run", "test"],
    {
      stdio: "inherit",
      env: {
        PATH: process.env.PATH,
        HOME: home,
        USERPROFILE: home,
        CI: "true",
        EMA_LIVE_TEST: "0",
        TMPDIR: home,
      },
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(home, { recursive: true, force: true });
}
