# apps/desktop-rune

用 [Rune](https://github.com/anomalyco/rune)（GPU 渲染的 Rust UI 框架，预发布）实现的
Passwd 桌面端 **最小脚手架**。当前目标只有一个：验证 Rune 能否与 `crates/passwd-core`
一起在本仓库编译通过。

- 独立 workspace（不是 paswd 根 workspace 的 member），避免 Rune 的
  `[patch.crates-io]` 影响现有 Tauri 桌面端 `apps/desktop`。
- 复用 `passwd-core`（纯 Rust，不依赖 Tauri）。
- 保留 `--native-messaging` stdio 模式，浏览器扩展仍可连接。
- `rust-toolchain.toml` 钉 Rune 要求的 `1.99.1`。

## 验证方式

**不在本地构建**，用 GitHub Actions：

```sh
gh workflow run "Rune Desktop Check" --ref feat/rune-desktop
gh run watch
```

工作流：`.github/workflows/rune-desktop-check.yml`（ubuntu-latest + windows-latest，
各自 `cargo check`）。

## 现状 / 未做

- 只读展示 vault 路径与初始化状态；未迁移 `commands.rs` 的命令，未实现任何 UI 页面。
- 未接入系统托盘、窗口关闭行为、vault.db 监视、NM host 注册。
- `Cargo.lock` 已入库（由 CI 生成，559 个 package），CI 一律用 `--locked` 校验。
