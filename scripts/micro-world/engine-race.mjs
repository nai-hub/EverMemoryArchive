import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import assert from "node:assert/strict";
import { fixture } from "./engine-bench.mjs";
import { join } from "node:path";

if (!isMainThread) {
  const { file, actors, start } = workerData;
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout=10000");
  const update = db.prepare("UPDATE item SET owner=?, rev=rev+1 WHERE owner='room' AND rev=0");
  const old = db.prepare("SELECT owner,rev FROM item").get();
  const barrier = new Int32Array(start);
  parentPort.postMessage(old);
  Atomics.wait(barrier, 0, 0, 15000);
  const winners = actors.filter((id) => update.run(id).changes === 1);
  db.close();
  parentPort.postMessage(winners);
}

export async function race(dir) {
  const { w, people, items, places } = fixture(102, 100, 1);
  const [book] = items;
  const raw = people.filter((id) => w.moveEntity(book, id)).length;
  assert.equal(raw, 100);
  assert.equal(w.getLocation(book), people[99]);
  assert.ok(w.moveEntity(book, places[0]));
  const file = join(dir, "claim.sqlite");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE item(owner TEXT,rev INTEGER); INSERT INTO item VALUES ('room',0)");
  const start = new SharedArrayBuffer(4);
  const group = Array.from({ length: 8 }, (_, j) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { file, actors: people.filter((_, i) => i % 8 === j), start },
    });
    const ready = once(worker, "message");
    const exit = once(worker, "exit");
    return { worker, ready, exit };
  });
  const ready = await Promise.all(group.map((g) => g.ready));
  for (const [old] of ready) {
    assert.equal(old.owner, "room");
    assert.equal(old.rev, 0);
  }
  const results = group.map((g) => once(g.worker, "message"));
  Atomics.store(new Int32Array(start), 0, 1);
  Atomics.notify(new Int32Array(start), 0);
  const winners = (await Promise.all(results)).flat(2);
  for (const [code] of await Promise.all(group.map((g) => g.exit))) assert.equal(code, 0);
  assert.equal(winners.length, 1);
  assert.equal(db.prepare("SELECT owner FROM item").get().owner, winners[0]);
  assert.equal(db.prepare("UPDATE item SET owner='room',rev=rev+1 WHERE rev=0").run().changes, 0);
  db.close();
  assert.ok(w.moveEntity(book, winners[0]));
  assert.deepEqual(
    people.filter((id) => w.getContents(id).some((e) => e.id === book)),
    winners,
  );
  return { raw, threads: group.length, attempts: 100, winners, staleWrites: 0 };
}
