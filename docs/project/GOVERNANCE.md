# 文档登记与归档操作

唯一原则入口：[EMA 正式版设计哲学与架构原则](../../EMA正式版/设计哲学与架构原则.md)。工程安全要求见[开发守则](../../AGENTS.md)。

用 `pnpm docs:governance` 检查[登记表](document-registry.json)、入口、唯一基准与冻结归档散列。`reference` 仅为留存，`completed` 和 `superseded` 不再使用；旧路径的停用页仅供兼容链接。原测试版合同、操作记录、实验报告及授权均不能作为正式版依据。

2026-12-18：[旧设计与历史入口备份](../archive/superseded/ema-principles-20261218.zip)。含归档前工作树原件及 `SHA256SUMS`；先核对登记表内 ZIP 散列，再解到独立空目录，运行 `sha256sum -c SHA256SUMS`。不得直接覆盖工作区或将历史原件重新引为规范。
