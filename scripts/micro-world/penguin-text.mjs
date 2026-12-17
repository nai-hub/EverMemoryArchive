import { execFileSync, execFile } from "node:child_process";
export function penguin(root) {
  const options = { cwd: root, encoding: "utf8", timeout: 80000, maxBuffer: 1024 * 1024 };
  function generate(input) {
    return new Promise((resolve, reject) => {
      execFile("penguin", ["exec", "tools.t2t", "--json", input], options, (err, data) => {
        if (err) return reject(Error("Penguin failed or timed out"));
        resolve(data);
      });
    });
  }
  return {
    check() {
      if (
        !/^t2t\s+.*penguin-go \/ gemini-4-hydrogen\s*$/m.test(
          execFileSync("penguin", ["exec", "tools.list"], options),
        )
      )
        throw Error("wrong model");
    },
    generate,
    parse(data) {
      const { model, usage, text, status, operation } = JSON.parse(data);
      if (
        status !== "completed" ||
        model.provider !== "penguin-go" ||
        model.modelId !== "gemini-4-hydrogen" ||
        operation !== "t2t"
      )
        throw Error("wrong receipt");
      const tokens = Object.fromEntries(Object.entries(usage).map(([k, v]) => [k, v.text]));
      const raw = text
        .trim()
        .replace(/^\x60{3}(?:json)?\s*/i, "")
        .replace(/\s*\x60{3}$/, "");
      const result = JSON.parse(raw);

      return { model, tokens, raw, result };
    },
  };
}
