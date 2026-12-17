import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { defineConfig } from "tsup";

const require = createRequire(import.meta.url);

function copySilkWasmToDist(): void {
  try {
    const wasmSrc = require.resolve("silk-wasm/lib/silk.wasm");
    const wasmDest = path.resolve(process.cwd(), "dist", "silk.wasm");
    fs.mkdirSync(path.dirname(wasmDest), { recursive: true });
    fs.copyFileSync(wasmSrc, wasmDest);
  } catch (err) {
    console.warn("[use-ema tsup] Warning: could not copy silk.wasm into dist/:", err);
  }
}

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      module: "src/module.ts",
      "persona-contract": "src/persona-contract.ts",
      "world-contract": "src/world-contract.ts",
    },
    format: ["esm"],
    platform: "node",
    target: "node24",
    dts: true,
    clean: true,
    removeNodeProtocol: false,
    noExternal: [
      "@prism-shadow/EverMemoryArchive",
      "@local/ema-formal-world-qqbot",
      "@prismshadow/penguin-core",
      "hono",
      "smol-toml",
      "fast-xml-parser",
    ],
    external: ["playwright", "qrcode-terminal"],
    onSuccess: async () => {
      copySilkWasmToDist();
      // Penguin reloads in-process. A distinct ESM URL prevents an earlier
      // server module from surviving an upgrade in Node's import cache.
      const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
      if (pkg.main !== "./dist/server-" + pkg.version + ".js" || pkg.exports["."].default !== pkg.main)
        throw Error("Update the Penguin server entry to match the release version");
      fs.copyFileSync("dist/index.js", pkg.main);
      fs.copyFileSync("local-chat.mjs", "dist/local-chat.mjs");
      for (const [src, id] of [
        ["aoi-rei", "aoi_rei"],
        ["sakana", "sakana-kawaii"],
      ]) {
        fs.cpSync("../ema-persona-" + src + "/persona", "builtin-personas/" + id, {
          recursive: true,
        });
      }
    },
  },
  {
    entry: {
      app: "workbenches/ema-formal/ui/src/main.ts",
    },
    outDir: "workbenches/ema-formal/ui/dist",
    format: ["iife"],
    platform: "browser",
    target: "es2022",
    dts: false,
    clean: true,
    sourcemap: false,
    outExtension() {
      return { js: ".js" };
    },
  },
]);
