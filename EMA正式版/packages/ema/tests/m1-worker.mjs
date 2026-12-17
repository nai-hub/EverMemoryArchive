import { DatabaseSync } from "node:sqlite";
import { StudyWorld } from "../src/m1/index.ts";
const [path, actor, mode] = process.argv.slice(2);
const world = new StudyWorld(path);
const local = world.observe(actor);
const book = local.entities.find((e) => e.id === "book");
const action = { actor, actionId: "take/" + actor, expected: 0, tool: "take", target: "book" };
process.once("message", () => {
  // Interrupt the *real* transaction at its COMMIT statement. Keep all
  // instrumentation local to this process, including the prototype patch.
  if (mode === "before" || mode === "after") {
    const original = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.exec = function (sql) {
      if (sql === "COMMIT") {
        if (mode === "after") original.call(this, sql);
        process.exit(45);
      }
      return original.call(this, sql);
    };
  }
  const receipt = world.submit(action);
  let owner = null;
  if (mode === "restore")
    world.drain("study", (state) => {
      owner = state.entities.find((e) => e.id === "book").parentId;
    });
  process.send({ action, receipt, owner, events: world.events().length });
  world.close();
  process.disconnect();
});
process.send({ seq: local.seq, revision: book?.revision, owner: book?.parentId });
