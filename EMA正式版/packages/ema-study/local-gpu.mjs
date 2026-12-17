import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { resolve } from "node:path";

const sha256 = "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597";
const schema = {
  type: "object",
  properties: {
    reply: { type: "string", maxLength: 96 },
    intent: { type: "string", maxLength: 40 },
    action: {
      enum: [
        "none",
        "拿书",
        "放回桌上",
        "打开抽屉",
        "关闭抽屉",
        "放进抽屉",
        "去门厅",
        "去书房",
        "去咖啡馆",
        "开门",
        "解锁",
        "读书",
        "泡茶",
        "吃饭",
        "睡觉",
        "暂停",
        "继续",
        "取消活动",
        "邀请听曲",
        "确认邀请",
        "改期",
        "婉拒",
        "播放八音盒",
        "调低音量",
        "停止播放",
      ],
    },
    recall: { type: "string", maxLength: 24 },
  },
  additionalProperties: false,
};

/** Host-only adapter. Invoke generate exclusively inside the persistent execution fence. */
export async function loadGPU(modelPath) {
  const path = resolve(modelPath);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest("hex") !== sha256) throw Error("Unexpected Qwen3-4B-Instruct-2507 Q4_K_M hash");

  const { getLlama, LlamaCompletion } = await import("node-llama-cpp");
  const llama = await getLlama({
    gpu: "cuda",
    build: "never",
    ...(process.env.EMA_STUDY_GPU_LAYERS === "1" ? { vramPadding: 256 * 1024 * 1024 } : {}),
  });
  try {
    const model = await llama.loadModel({
      modelPath: path,
      gpuLayers: process.env.EMA_STUDY_GPU_LAYERS
        ? Number(process.env.EMA_STUDY_GPU_LAYERS)
        : "max",
    });
    if (llama.gpu !== "cuda" || !(model.gpuLayers > 0)) throw Error("CUDA offload required");
    const grammar = await llama.createGrammarForJsonSchema(schema);
    // Workshop actions vary by scene. The caller checks the exact current allowlist.
    const worldGrammar = await llama.createGrammarForJsonSchema({
      ...schema,
      properties: { ...schema.properties, action: { type: "string", maxLength: 128 } },
    });
    const context = await model.createContext({
      contextSize: 4096,
      sequences: 1,
      threads: 6,
      batchSize: 128,
    });
    const sequence = context.getSequence();
    const completion = new LlamaCompletion({ contextSequence: sequence });
    let running;
    let closing;
    let dirty = false;

    function encode(prompt) {
      if (dirty || closing) throw Error("GPU unavailable");
      if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 32768) {
        throw Error("Invalid GPU input");
      }
      // Control tokens are trusted framing only. Encode untrusted content as ordinary text.
      const tokens = [
        ...model.tokenize("<|im_start|>user\n", true),
        ...model.tokenize(prompt, false),
        ...model.tokenize("<|im_end|>\n<|im_start|>assistant\n", true),
      ];
      if (tokens.length > 3072) throw Error("GPU input limit");
      return tokens;
    }

    return {
      name: "Qwen3-4B-Instruct-2507 Q4_K_M · CUDA",
      count: (prompt) => encode(prompt).length,
      async generate(prompt, signal, { worldActions = false } = {}) {
        if (running) throw Error("GPU busy");
        const outputGrammar = worldActions ? worldGrammar : grammar;
        const tokens = encode(prompt);
        signal.throwIfAborted();
        // Start synchronously while the caller holds the dispatch fence. No queue or retry.
        running = (async () => {
          try {
            const raw = await completion.generateCompletion(tokens, {
              grammar: outputGrammar,
              maxTokens: 256,
              temperature: 0.55,
              topP: 0.9,
              topK: 20,
              disableContextShift: true,
              signal,
            });
            signal.throwIfAborted();
            outputGrammar.parse(raw);
            return raw;
          } finally {
            try {
              await sequence.clearHistory();
            } catch {
              dirty = true;
              throw Error("GPU context reset failed");
            }
          }
        })();
        try {
          return await running;
        } finally {
          running = undefined;
        }
      },
      close() {
        return (closing ??= (async () => {
          await running?.catch(() => {});
          await llama.dispose();
        })());
      },
    };
  } catch (error) {
    await llama.dispose();
    throw error;
  }
}
