import { StudyWorld } from "../src/m1/index.ts";
const [path, actor] = process.argv.slice(2);
const world = new StudyWorld(path);
const expected = world.observe(actor).seq;
process.once("message", () => {
  const receipt = world.submit({
    actor,
    actionId: "brew/" + actor,
    tool: "start",
    target: "tea",
    expected,
  });
  world.close();
  process.send({ receipt, actor });
  process.disconnect();
});
process.send({ expected });
