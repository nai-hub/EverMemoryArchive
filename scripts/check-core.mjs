import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
for (const dir of ['src','test']) {
  for (const name of readdirSync(dir).filter(n => n.endsWith('.mjs'))) {
    execFileSync(process.execPath,['--check',`${dir}/${name}`],{stdio:'inherit'});
  }
}
await import('../src/core.mjs');
