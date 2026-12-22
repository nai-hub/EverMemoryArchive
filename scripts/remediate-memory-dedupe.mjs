// Standalone memory deduplication remediation CLI.
// Defaults to read-only --dry-run. --apply requires exclusive writer maintenance + verified backup.
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { folder as defaultFolder, projectId } from '../plugin/workbenches/ema-friends/lib/local.mjs';
import { remediateMemoryDuplicates } from '../src/cognition.mjs';
import { privateFile, withMaintenance } from '../src/town-maintenance.mjs';
import { protectTown, recoverTown } from '../src/town-archive.mjs';

function parseArgs(argv) {
  let apply = false;
  let dbPath = null;
  let folder = defaultFolder;
  let worldInstanceId = 'seaside-town-1';
  let json = true;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') apply = true;
    else if (a === '--dry-run') apply = false;
    else if (a === '--db' && argv[i + 1]) dbPath = resolve(argv[++i]);
    else if (a === '--folder' && argv[i + 1]) folder = resolve(argv[++i]);
    else if (a === '--world' && argv[i + 1]) worldInstanceId = argv[++i];
    else if (a === '--json') json = true;
    else throw Error(`Usage: node scripts/remediate-memory-dedupe.mjs [--dry-run|--apply] [--db <sqlite>] [--folder <dir>] [--world <id>]`);
  }
  const file = dbPath ?? resolve(folder, 'town.sqlite');
  return { apply, file, folder, worldInstanceId, customDb: Boolean(dbPath), json };
}

const opts = parseArgs(process.argv.slice(2));
if (!existsSync(opts.file)) throw Error(`MISSING_DATABASE: ${opts.file}`);
privateFile(opts.file);

if (!opts.apply) {
  const db = new DatabaseSync(opts.file, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
    const report = remediateMemoryDuplicates(db, { worldInstanceId: opts.worldInstanceId, apply: false });
    console.log(JSON.stringify({
      mode: 'dry-run',
      file: opts.file,
      personaCognitions: {
        clusterCount: report.personaCognitions.clusterCount,
        supersededCount: report.personaCognitions.supersededCount,
        clusters: report.personaCognitions.clusters,
      },
      cognitionHistory: {
        clusterCount: report.cognitionHistory.clusterCount,
        removedCount: report.cognitionHistory.removedCount,
        speakerUpdatedCount: report.cognitionHistory.speakerUpdatedCount,
      },
      summaryRemapsCount: report.summaryRemaps.length,
      associationRemaps: report.associationRemaps,
      totalChanges: report.totalChanges,
    }, null, 2));
  } finally {
    if (db.isOpen) {
      if (db.isTransaction) try { db.exec('ROLLBACK'); } catch {}
      db.close();
    }
  }
} else if (opts.customDb) {
  // Isolated fixture DB apply
  const db = new DatabaseSync(opts.file);
  try {
    db.exec('PRAGMA trusted_schema=OFF');
    const report = remediateMemoryDuplicates(db, { worldInstanceId: opts.worldInstanceId, apply: true });
    const integrity = db.prepare('PRAGMA integrity_check').get()?.integrity_check;
    const fk = db.prepare('PRAGMA foreign_key_check').all();
    console.log(JSON.stringify({
      mode: 'apply',
      file: opts.file,
      personaSuperseded: report.personaCognitions.supersededCount,
      historyRemoved: report.cognitionHistory.removedCount,
      summaryRemapsCount: report.summaryRemaps.length,
      associationRemaps: report.associationRemaps,
      totalChanges: report.totalChanges,
      integrity,
      foreignKeyErrors: fk.length,
    }, null, 2));
  } finally {
    if (db.isOpen) db.close();
  }
} else {
  const result = await withMaintenance(opts.folder, async () => {
    const scope = { folder: opts.folder, projectId, worldInstanceId: opts.worldInstanceId };
    const backup = await protectTown(scope);
    const verified = recoverTown({ ...scope, name: backup.name });
    if (verified.status !== 'verified') throw Error('BACKUP_VERIFY_FAILED');
    const db = new DatabaseSync(opts.file);
    try {
      db.exec('PRAGMA trusted_schema=OFF');
      const report = remediateMemoryDuplicates(db, { worldInstanceId: opts.worldInstanceId, apply: true });
      const integrity = db.prepare('PRAGMA integrity_check').get()?.integrity_check;
      const fk = db.prepare('PRAGMA foreign_key_check').all();
      return {
        mode: 'apply',
        file: opts.file,
        backup: backup.name,
        personaSuperseded: report.personaCognitions.supersededCount,
        historyRemoved: report.cognitionHistory.removedCount,
        summaryRemapsCount: report.summaryRemaps.length,
        associationRemaps: report.associationRemaps,
        totalChanges: report.totalChanges,
        integrity,
        foreignKeyErrors: fk.length,
      };
    } finally {
      if (db.isOpen) db.close();
    }
  });
  console.log(JSON.stringify(result, null, 2));
}
