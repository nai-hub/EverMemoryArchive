# 新版 EMA

[设计哲学与架构原则](EMA正式版/设计哲学与架构原则.md) · [详细设计与验收](EMA正式版/README.md) · [开发计划](docs/project/rebuild/开发计划.md) · [项目状态](docs/project/STATUS.md)

`ema/next` 独立开发新版。旧版实现与完整审计存放在 `penguin_ema` 的 `469688e8`。本分支保留设计、阶段记录与新版验证程序。开发前阅读 [AGENTS.md](AGENTS.md)。

使用 Node.js 24 和 pnpm 12。在根目录执行 `pnpm docs:governance` 检查文档，`pnpm test` 运行合成测试，`pnpm probe:host` 运行 [Penguin 隔离探针](docs/project/rebuild/03-Penguin原生能力验证.md)。探针需要本地 Penguin SDK，不连接生产服务。
