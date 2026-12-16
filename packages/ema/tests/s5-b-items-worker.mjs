import { registerHooks } from "node:module";

// Node runs this fixture with --experimental-transform-types. Resolve the kernel's
// emitted .js specifier to the same TS source Vitest loads, without a dist build.
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier.startsWith(".") && specifier.endsWith(".js")
      ? specifier.slice(0, -3) + ".ts" : specifier, context);
  },
});
const { EmaBetaWorldKernelStore } = await import("../src/kernel/world-kernel.ts");
const store = new EmaBetaWorldKernelStore(process.argv[2]);
process.once("message", (intent) => {
  try {
    process.send(store.submitIntent(intent));
  } finally {
    store.close();
    process.disconnect();
  }
});
process.send("ready");
