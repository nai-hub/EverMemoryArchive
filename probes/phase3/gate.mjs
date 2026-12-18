import { DatabaseSync } from 'node:sqlite';

// Fixture transport only. One input unit = one UTF-8 byte on this exact wire.
// No tokenizer, pricing or retry assumption here applies to a real provider.
export const policy = Object.freeze({ route: 'fixture/text-v1', input: 1000,
  totalOutput: 200, inputPrice: 2, outputPrice: 5, fee: 40, retries: 0 });
export const ceiling = policy.input * policy.inputPrice + policy.totalOutput * policy.outputPrice + policy.fee;

export function createGate(file, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 3) throw new Error('invalid fixture limit');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS attempts (
    id TEXT PRIMARY KEY, reserved INTEGER NOT NULL, settled INTEGER
  )`);
  const stats = () => ({ ...db.prepare(`SELECT count(*) AS attempts,
    coalesce(sum(reserved),0) AS admitted, coalesce(sum(settled),0) AS charged,
    coalesce(sum(CASE WHEN settled IS NULL THEN reserved ELSE 0 END),0) AS pending FROM attempts`).get() });
  function admit(id, wire, terms) {
    if (typeof id !== 'string' || !id || typeof wire !== 'string' || !wire ||
        Buffer.byteLength(wire) > policy.input || !terms ||
        Object.keys(terms).length !== Object.keys(policy).length ||
        !Object.entries(policy).every(([k,v]) => Object.hasOwn(terms, k) && terms[k] === v)) return false;
    const result = db.prepare(`INSERT INTO attempts(id,reserved)
      SELECT ?, ? WHERE (SELECT count(*) FROM attempts) < ? ON CONFLICT(id) DO NOTHING`).run(id, ceiling, limit);
    return result.changes === 1;
  }
  // Charge the full reservation conservatively. Unknown outcomes remain reserved.
  function settle(id) {
    return db.prepare('UPDATE attempts SET settled=reserved WHERE id=? AND settled IS NULL').run(id).changes === 1;
  }
  return { admit, settle, stats, close: () => db.close() };
}
