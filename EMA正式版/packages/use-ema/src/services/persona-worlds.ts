import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse } from "smol-toml";
import {
  createQQBotWorld,
  type QQBotOutboundClaimCheckRequest,
} from "@local/ema-formal-world-qqbot/world";
import {
  BilibiliWorld,
  SqliteWorldStore,
  WebWorld,
  createWorldHubInstance,
  ensureEmaGlobalConfig,
  loadEmaGlobalConfig,
  type ClaimValidationResult,
  type EmaGlobalConfig,
  type EmaInput,
  type EmaTtsSynthesizer,
  type SharedWorldHub,
} from "@prism-shadow/EverMemoryArchive";
import { SAFE_SEGMENT_RE } from "../shared.js";

export const connectors = ["qqbot", "bilibili", "web", "channel"];
type Hooks = {
  tts: () => EmaTtsSynthesizer | null;
  attachBudget: (world: BilibiliWorld, id: string) => void;
  validate: (id: string, req: QQBotOutboundClaimCheckRequest) => ClaimValidationResult | null;
  respond: (
    id: string,
    input: EmaInput,
    history: EmaInput[],
    requestId: string,
    hub: SharedWorldHub,
  ) => Promise<string>;
};
type Mounted = { hub: SharedWorldHub; installed: Set<string>; dispose(): void };

function installed(cfg: EmaGlobalConfig): Set<string> {
  const raw = parse(fs.readFileSync(cfg.configPath, "utf8")) as any;
  return new Set(Array.isArray(raw.world.installed) ? raw.world.installed : []);
}

export function inactiveLegacyQQ(cfg: EmaGlobalConfig): boolean {
  if (legacyOwner(cfg, "qqbot")) return false;
  const { world } = parse(fs.readFileSync(cfg.configPath, "utf8")) as any;
  // Per-persona flags describe the old UI. Once a global install list
  // exists, those flags cannot reactivate an explicitly removed account.
  if (Array.isArray(world.installed)) return !world.installed.includes("qqbot");
  return !Object.values(world.installed_by_persona ?? {}).some(
      (items) => Array.isArray(items) && items.includes("qqbot"),
    );
}

export function legacyOwner(cfg: EmaGlobalConfig, world: string) {
  return (world === "qqbot" && cfg.world.qqbot?.defaultPersona) || cfg.world.bindings?.[world];
}

// The original config and its files remain in place. A new owner never inherits
// another persona's credentials, QQ store, session history or browser profile.
export class PersonaWorlds {
  private readonly mounted = new Map<string, Mounted>();
  private readonly base: string;
  private stopped = false;
  private writes = Promise.resolve();
  constructor(
    private root: EmaGlobalConfig,
    private legacy: SharedWorldHub,
    private hooks: Hooks,
  ) {
    this.base = path.join(root.world.dataDir, "by-persona");
  }

  valid(id: string) {
    return (
      !this.stopped &&
      typeof id === "string" &&
      SAFE_SEGMENT_RE.test(id) &&
      fs
        .lstatSync(path.join(this.root.personasDir, id), { throwIfNoEntry: false })
        ?.isDirectory() === true
    );
  }

  private file(id: string) {
    return path.join(this.base, id, "config.toml");
  }

  config(id: string, create = false) {
    if (!this.valid(id)) return;
    const configPath = this.file(id);
    if (!create && !fs.existsSync(configPath)) return;
    return ensureEmaGlobalConfig({
      emaDataDir: path.dirname(configPath),
      configPath,
      appDataDir: this.root.appDataDir,
      personasDir: this.root.personasDir,
    });
  }

  // Serialize probe, ownership check, atomic config replacement and hot reconnect.
  write<T>(f: () => Promise<T>) {
    const result = this.writes.then(f);
    this.writes = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  duplicate(appId: string, exceptPath: string) {
    const files = [this.root.configPath];
    if (fs.existsSync(this.base)) {
      for (const dir of fs.readdirSync(this.base, { withFileTypes: true })) {
        if (dir.isDirectory() && SAFE_SEGMENT_RE.test(dir.name)) files.push(this.file(dir.name));
      }
    }
    return files.some((file) => {
      if (file === exceptPath || !fs.existsSync(file)) return false;
      const cfg = loadEmaGlobalConfig(file);
      if (cfg.world.qqbot?.appId !== appId) return false;
      // Uninstall keeps the legacy record for recovery. It has no active
      // owner and may not prevent a fresh credentialed setup.
      return file !== this.root.configPath || !inactiveLegacyQQ(cfg);
    });
  }

  hubFor(id: string, world: string): SharedWorldHub | undefined {
    if (!this.valid(id) || !connectors.includes(world)) return;
    const instance = this.mounted.get(id);
    if (instance?.installed.has(world)) return instance.hub;
    if (legacyOwner(loadEmaGlobalConfig(this.root.configPath), world) === id) return this.legacy;
    return undefined;
  }

  qqRoute(id: string) {
    const hub = this.hubFor(id, "qqbot");
    if (!hub?.registry.get("qqbot")) return;
    const cfg = hub === this.legacy ? loadEmaGlobalConfig(this.root.configPath) : this.config(id);
    if (!cfg?.world.qqbot?.appId) return;
    return { hub, cfg };
  }

  async probe(
    id: string,
    raw: { appId: string; appSecret?: string; sandbox?: boolean },
    verify: boolean,
  ) {
    if (!verify) return;
    const current = this.config(id)?.world.qqbot;
    if (!current) return "QQ 配置不存在。";
    const store = SqliteWorldStore.open(":memory:", "qqbot");
    try {
      const bot = createQQBotWorld({ store, config: { ...current, transport: "passive" } });
      const result = await bot.probeConnection({
        appId: String(raw.appId).trim(),
        appSecret: raw.appSecret?.trim() || current.appSecret,
        sandbox: Boolean(raw.sandbox),
      });
      return result.ok ? undefined : "QQ 连接验证失败，请检查 AppID 和 AppSecret。";
    } finally {
      store.close();
    }
  }

  restore() {
    if (!fs.existsSync(this.base)) return;
    for (const id of fs.readdirSync(this.base)) {
      if (!this.valid(id) || !fs.existsSync(this.file(id))) continue;
      try {
        this.refresh(id);
      } catch {
        console.warn("[EMA] 角色渠道未能加载", id);
      }
    }
  }

  reconcile() {
    for (const id of this.mounted.keys()) if (!this.valid(id)) this.stop(id);
  }

  private stop(id: string) {
    const prev = this.mounted.get(id);
    this.mounted.delete(id);
    prev?.dispose();
  }

  dispose() {
    this.stopped = true;
    for (const id of this.mounted.keys()) this.stop(id);
  }

  refresh(id: string) {
    const cfg = this.config(id);
    if (!cfg) return;
    const active = installed(cfg);
    this.stop(id);
    if (!active.size) return;
    const { world } = cfg;
    const qq = world.qqbot;
    let store: SqliteWorldStore | undefined;
    let hub: SharedWorldHub | undefined;
    const dispose = () => {
      try {
        hub?.dispose();
      } finally {
        store?.close();
      }
    };
    try {
      const extraWorlds = [];
      if (qq && active.has("qqbot")) {
        if (qq.appId && this.duplicate(qq.appId, cfg.configPath))
          throw new Error("QQ AppID 已绑定其他渠道。");
        store = SqliteWorldStore.open(qq.dbPath, "qqbot");
        const live = () => !!hub && this.valid(id) && this.mounted.get(id)?.hub === hub;
        const bot = createQQBotWorld({
          config: { ...qq, personaByOpenId: undefined, defaultPersona: id },
          store,
          getTtsSynthesizer: this.hooks.tts,
          outboundClaimValidator: (req) => this.hooks.validate(id, req),
          onInbound: async (input) => {
            if (!live() || !input.content.trim() || !qq.appId || !hub) return;
            const requestId = createHash("sha256")
              .update(JSON.stringify([id, qq.appId, input.partId, input.id]))
              .digest("hex");
            const history = store!.readRecent(input.partId, 8).filter((m) => m.id !== input.id);
            const reply = await this.hooks.respond(id, input, history, requestId, hub);
            // A connection replaced while the model was running cannot send its stale reply.
            if (live() && reply.trim())
              await bot.replyToChannel(input.partId, reply, { replyToMsgId: input.id });
          },
        });
        extraWorlds.push({ worldId: "qqbot", world: bot });
      }
      const bili = world.bilibili;
      const enabled = active.has("bilibili");
      const biliWorld = new BilibiliWorld({
        rooms: enabled ? bili.rooms : [],
        videoTargets: enabled ? bili.videoTargets : [],
        dmTargets: enabled ? bili.dmTargets : [],
        dbPath: bili.dbPath,
        userDataDir: path.join(world.dataDir, "bilibili-profile"),
        cookiePath: path.join(world.dataDir, "bilibili-cookies.json"),
        storageStatePath: path.join(world.dataDir, "bilibili-storage-state.json"),
        passive:
          !enabled || !(bili.rooms.length || bili.videoTargets.length || bili.dmTargets.length),
      });
      this.hooks.attachBudget(biliWorld, id);
      extraWorlds.push({ worldId: "bilibili", world: biliWorld });
      const web = new WebWorld({
        initialSessions: world.web.initialSessions,
        companionId: id,
        companionName: id,
        dbPath: world.web.dbPath,
        heartbeatIntervalMs: 0,
      });
      extraWorlds.push({ worldId: "web", world: web });
      hub = createWorldHubInstance({ configPath: cfg.configPath, extraWorlds });
      this.mounted.set(id, { hub, installed: active, dispose });
      return hub;
    } catch (err) {
      dispose();
      throw err;
    }
  }
}
