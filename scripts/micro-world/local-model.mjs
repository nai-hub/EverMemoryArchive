import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { getLlama } from "node-llama-cpp";

export async function withModel(run) {
  const modelPath = resolve(process.argv[2] ?? "model.gguf");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(modelPath)) hash.update(chunk);
  const sha256 = hash.digest("hex");
  if (sha256 !== "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597")
    throw Error("Expected Qwen3-4B-Instruct-2507 Q4_K_M");
  const llama = await getLlama({ gpu: "cuda", build: "never" });
  try {
    const model = await llama.loadModel({ modelPath, gpuLayers: "max" });
    if (llama.gpu !== "cuda" || !(model.gpuLayers > 0)) throw Error("CUDA offload required");
    const info = {
      model: "Qwen3-4B-Instruct-2507 Q4_K_M",
      sha256,
      backend: llama.gpu,
      devices: await llama.getGpuDeviceNames(),
      gpuLayers: model.gpuLayers,
    };
    console.log(info);
    return await run({ llama, model, info });
  } finally {
    await llama.dispose();
  }
}
