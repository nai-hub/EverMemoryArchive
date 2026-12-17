import { defineConfig } from "tsup";
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node24",
  clean: true,
  removeNodeProtocol: false,
  dts: true,
  external: ["@prismshadow/penguin-core"],
  noExternal: [/^@sharpee\//, "hono", "@prism-shadow/EverMemoryArchive"],
  banner: {
    js: 'import { createRequire as requireFromStudy } from "node:module"; const require = requireFromStudy(import.meta.url);',
  },
});
