# Passwd - 密码管理软件完整设计提案

> 日期: 2026-07-27
> 状态: 设计阶段

---

## 1. 产品概述

类似 1Password 的本地优先密码管理软件，支持桌面端、浏览器插件端、安卓端，通过坚果云 WebDAV 或 Gitee 私有仓库同步。

### 核心原则

- **本地优先**：所有加密/解密在本地完成，云端只存加密数据
- **零知识**：云存储提供商无法解密用户数据
- **多端共享**：Rust Core 库跨三端复用，UI 各自适配
- **操作可追溯**：append-only 操作日志，天然支持冲突合并

---

## 2. 安全模型

### 2.1 解锁方式

三种独立凭据，任一即可解锁数据库（多密钥槽机制）：

| 方式 | 用途 | 存储位置 |
|------|------|----------|
| 主密码 | 日常解锁 | 用户大脑 |
| 恢复密钥（12-24 词 BIP39 助记词 + 二维码） | 忘密码兜底 | 用户离线保存 |
| 手机端授权（可选高级） | 真·第二因子 | 手机本地安全存储 |

### 2.2 密钥派生与加密

```
密钥派生:
  主密码 ──Argon2id(t=3, m=64MB, p=4)──→ KEK₀
  恢复密钥(256bit 随机) ──Argon2id──→ KEK₁
  手机端密钥(256bit 随机) ──Argon2id──→ KEK₂ (可选)

  数据库主密钥 K (256bit 随机):
    E₀ = ChaCha20-Poly1305(K, KEK₀)   ← 主密码密钥槽
    E₁ = ChaCha20-Poly1305(K, KEK₁)   ← 恢复密钥密钥槽
    E₂ = ChaCha20-Poly1305(K, KEK₂)   ← 手机端密钥槽(可选)

数据加密:
  操作日志: 每条 op 独立加密, 独立 nonce
  SQLite: 字段级加密 (password/notes/totp_secret 加密, title/url/updated_at 明文)

密钥轮换:
  修改主密码只需重加密 K (几百字节), 不动数据库内容
```

### 2.3 加密算法

| 用途 | 算法 | 理由 |
|------|------|------|
| 密钥派生 | Argon2id | 抗 GPU/ASIC, 密码学竞赛 winner |
| 对称加密 | ChaCha20-Poly1305 | AEAD, 纯软件实现无硬件依赖, 跨平台一致 |
| 随机数 | OsRng | 操作系统级 CSPRNG |

### 2.4 字段级加密策略

SQLite 中字段分级：

- **加密字段**：`password`, `notes`, `totp_secret`, `custom_fields`
- **明文字段**：`id`, `title`, `url`, `username`, `icon`, `updated_at`, `created_at`

理由：明文字段支持列表展示、搜索、排序无需解密；敏感字段加密，降低崩溃时明文泄露风险。

---

## 3. 数据模型

### 3.1 本地 SQLite Schema

```sql
-- 密码条目
CREATE TABLE items (
    id          TEXT PRIMARY KEY,        -- UUID v7 (时间有序)
    title       TEXT NOT NULL,            -- 明文, 用于列表展示
    url         TEXT,                     -- 明文
    username    TEXT,                     -- 明文, 用于列表展示
    password    BLOB,                     -- 加密
    notes       BLOB,                     -- 加密
    totp_secret BLOB,                     -- 加密
    custom_fields BLOB,                   -- 加密 (JSON)
    category_id TEXT,                     -- FK -> categories
    icon        TEXT,                     -- favicon URL 或 base64
    favorite    INTEGER DEFAULT 0,
    created_at  INTEGER NOT NULL,         -- Unix timestamp (ms)
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,                  -- 软删除, 用于同步
    version     INTEGER DEFAULT 1         -- 乐观锁版本号
);

-- 分类
CREATE TABLE categories (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    icon        TEXT,
    sort_order  INTEGER DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER
);

-- 密钥槽 (存储加密后的主密钥 K)
CREATE TABLE key_slots (
    slot_id     INTEGER PRIMARY KEY,      -- 0=主密码, 1=恢复密钥, 2=手机端
    encrypted_k BLOB NOT NULL,            -- E = ChaCha20-Poly1305(K, KEK)
    salt        BLOB NOT NULL,            -- Argon2id salt
    kdf_params  TEXT NOT NULL,            -- JSON: {t, m, p}
    created_at  INTEGER NOT NULL,
    enabled     INTEGER DEFAULT 1
);

-- 同步状态
CREATE TABLE sync_state (
    provider    TEXT PRIMARY KEY,         -- 'jianguo' | 'gitee'
    last_synced_op INTEGER,               -- 最后同步的 op 序号
    last_synced_at INTEGER,
    config      TEXT                      -- JSON: 加密的连接配置
);

-- 操作日志元数据 (op 内容加密后上传云端, 本地只存元数据)
CREATE TABLE op_log (
    seq         INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id       TEXT NOT NULL UNIQUE,     -- UUID v7, 全局唯一
    op_type     TEXT NOT NULL,            -- 'create' | 'update' | 'delete' | 'config_change'
    target_type TEXT NOT NULL,            -- 'item' | 'category' | 'key_slot'
    target_id   TEXT,                     -- 目标记录 ID
    timestamp   INTEGER NOT NULL,         -- 全局时间戳 (ms)
    device_id   TEXT NOT NULL,            -- 操作发起设备
    payload_hash TEXT,                    -- 加密 payload 的 SHA256 (用于校验)
    synced      INTEGER DEFAULT 0         -- 是否已同步到云端
);
```

### 3.2 操作日志格式

每条 op 是一个独立加密文件，上传到云端：

```json
// 明文 (加密前)
{
  "op_id": "0192a3f4-5b6c-7d8e-9f01-234567890abc",  // UUID v7
  "op_type": "update",
  "target_type": "item",
  "target_id": "0192a3e0-1234-5678-9abc-def012345678",
  "timestamp": 1785140000000,
  "device_id": "desktop-abc123",
  "changes": {
    "password": "new_encrypted_value",
    "updated_at": 1785140000000
  }
}
```

云端存储为 `ops/0192a3f4.json.enc`（加密后的完整 op JSON）。

### 3.3 Snapshot 机制

每 100 条 op 后触发一次 compaction：

```
snapshot/
  snap_0000100.json.enc   ← 包含前 100 条 op 合并后的完整状态
  snap_0000200.json.enc   ← 第 200 条的快照
```

新设备首次同步：下载最新 snapshot + 之后增量 op → replay → 得到当前状态。

---

## 4. 同步引擎

### 4.1 同步通道

#### 坚果云 (WebDAV)

```
认证: 应用专用密码 (非账号主密码)
协议: HTTPS + WebDAV
目录结构:
  /passwd/
    ops/
      0192a3f4.json.enc
      0192a3f5.json.enc
      ...
    snapshot/
      snap_0000100.json.enc
    manifest.json.enc          ← 当前状态指针 (最新 seq, snapshot 版本)

同步操作:
  Push: PUT /passwd/ops/{op_id}.json.enc
  Pull: PROPFIND /passwd/ops/ → 列出所有 op 文件 → GET 新文件
  Manifest: GET /passwd/manifest.json.enc → 对比本地 seq → 决定拉取范围
```

#### Gitee (Open API)

```
认证: Personal Access Token (用户在 Gitee 设置中生成)
协议: HTTPS + REST API
仓库: 用户指定的私有仓库
目录结构: 同坚果云

同步操作:
  Push: PUT /api/v5/repos/{owner}/{repo}/contents/ops/{op_id}.json.enc
  Pull: GET /api/v5/repos/{owner}/{repo}/contents/ops?ref=master
  Manifest: GET /api/v5/repos/{owner}/{repo}/contents/manifest.json.enc
```

### 4.2 同步流程

```
┌──────────────────────────────────────────────────┐
│                  同步流程                          │
│                                                  │
│  1. 本地有新操作 → 写入本地 op_log                │
│  2. 触发同步 (定时/手动/启动时):                   │
│     a. 读取 manifest → 获取云端最新 seq            │
│     b. 上传本地未同步的 op 文件 (逐个 PUT)         │
│     c. 下载云端本地缺失的 op 文件 (逐个 GET)       │
│     d. 合并 op 日志 (按 timestamp 排序)           │
│     e. Replay op → 更新本地 SQLite                │
│     f. 更新 manifest 并上传                       │
│     g. 检查是否需要 compaction (每 100 条)        │
│                                                  │
│  3. 冲突处理:                                     │
│     - 同一 target 的多个 op → 按 timestamp 合并   │
│     - 最后写入的字段值胜出 (字段级)               │
│     - 删除操作优先级最低 (删除后更新 = 恢复)       │
│     - 冲突记录到 conflict_log 供用户查看          │
└──────────────────────────────────────────────────┘
```

### 4.3 同步触发时机

| 事件 | 行为 |
|------|------|
| 应用启动 | 拉取云端增量 |
| 手动同步 | 全量推送 + 拉取 |
| 操作后 | 延迟 5s 自动推送 (debounce) |
| 应用退出 | 推送未同步操作 |
| 定时 | 每 5 分钟自动同步 (可配置) |

### 4.4 首次绑定新设备

```
1. 用户在新设备输入主密码 (或恢复密钥)
2. 连接同步通道 (输入 WebDAV 凭据 / Gitee Token)
3. 下载 manifest → 确定最新 snapshot
4. 下载 snapshot + 增量 op → 解密 → replay → 写入本地 SQLite
5. 绑定完成, 进入正常同步流程
```

---

## 5. 三端交互

### 5.1 桌面端 (Tauri v2)

```
┌─────────────────────────────────────┐
│           前端 (React)               │
│  ┌───────┐ ┌───────┐ ┌───────────┐ │
│  │密码列表│ │编辑器  │ │设置/同步   │ │
│  └───┬───┘ └───┬───┘ └─────┬─────┘ │
│      │         │           │       │
├──────┼─────────┼───────────┼───────┤
│      └─────────┴───────────┘       │
│           Tauri IPC                 │
│      ┌─────────────────────┐       │
│      │   Rust Core (共享)    │       │
│      │   crypto/storage/sync│       │
│      └─────────────────────┘       │
└─────────────────────────────────────┘
```

- 完整功能：密码 CRUD、分类、搜索、TOTP、自动填充、同步、设置
- 自动填充：通过系统快捷键唤起，匹配当前活动窗口的 URL
- 系统托盘：常驻后台，快速搜索密码

### 5.2 浏览器插件端 (MV3)

```
┌──────────────────────────────────────────┐
│              浏览器插件 (MV3)              │
│                                          │
│  ┌─────────────┐    ┌─────────────────┐ │
│  │  Popup UI   │    │ Content Script  │ │
│  │  (React)    │    │ (自动检测表单)   │ │
│  └──────┬──────┘    └────────┬────────┘ │
│         │                     │          │
│         └──────────┬──────────┘          │
│                    │                     │
│         ┌──────────▼──────────┐         │
│         │  Background SW      │         │
│         │  (Service Worker)   │         │
│         └──────────┬──────────┘         │
│                    │                     │
│         ┌──────────▼──────────┐         │
│         │  Native Messaging   │         │
│         │  → 桌面端 Rust Core  │         │
│         └─────────────────────┘         │
└──────────────────────────────────────────┘
```

**关键约束：插件本身不存储密码。**

交互流程：

1. **自动检测表单**：Content Script 检测页面中的 `<input type="password">`，在旁边显示 Passwd 图标
2. **用户点击填充**：Popup → Background SW → Native Messaging → 桌面端 Rust Core 解密单条密码 → 返回插件 → Content Script 填入表单
3. **密码生成**：插件可独立生成密码（不需要桌面端），但保存时需通过 Native Messaging 写入桌面端
4. **桌面端未运行**：插件提示用户启动桌面端，不缓存密码

**Native Messaging 协议**：

```json
// 插件 → 桌面端
{
  "action": "get_password",
  "url": "https://github.com",
  "auth": "session_token_or_pin"
}

// 桌面端 → 插件
{
  "status": "ok",
  "data": {
    "username": "user@example.com",
    "password": "decrypted_password"
  }
}
```

### 5.3 安卓端 (Tauri v2)

```
┌─────────────────────────────────────┐
│           前端 (React)               │
│  ┌───────┐ ┌───────┐ ┌───────────┐ │
│  │密码列表│ │编辑器  │ │设置/同步   │ │
│  └───┬───┘ └───┬───┘ └─────┬─────┘ │
│      │         │           │       │
├──────┼─────────┼───────────┼───────┤
│           Tauri IPC                 │
│      ┌─────────────────────┐       │
│      │   Rust Core (共享)    │       │
│      └─────────────────────┘       │
│           Android Autofill          │
│      (AutofillService API)          │
└─────────────────────────────────────┘
```

- **自动填充**：通过 Android AutofillService API，在系统输入法弹窗中显示密码选项
- **生物识别**：解锁时可选指纹/Face ID 作为主密码的缓存解锁（主密码解密后 K 存入 Android Keystore，生物识别解锁 Keystore）
- **第二因子**：可选作为桌面端的解锁授权设备（蓝牙/局域网握手）

### 5.4 三端功能矩阵

| 功能 | 桌面端 | 插件端 | 安卓端 |
|------|--------|--------|--------|
| 密码 CRUD | ✓ | 受限(通过桌面端) | ✓ |
| 自动填充 | 系统快捷键 | 页面表单 | AutofillService |
| TOTP 生成 | ✓ | ✗ | ✓ |
| 密码生成 | ✓ | ✓(独立) | ✓ |
| 同步 | ✓ | ✗ | ✓ |
| 桌面端第二因子 | - | - | ✓(可选) |
| 生物识别解锁 | Windows Hello(可选) | - | 指纹/Face ID(可选) |
| 系统托盘 | ✓ | - | - |

---

## 6. 技术栈

### 6.1 Rust Core (共享库)

| 模块 | Crate | 用途 |
|------|-------|------|
| 加密 | `argon2`, `chacha20poly1305`, `rand` | 密钥派生, 对称加密, CSPRNG |
| 助记词 | `bip39` | 恢复密钥生成与验证 |
| 数据库 | `rusqlite` (bundled) | SQLite, 编译内置不依赖系统 |
| 序列化 | `serde`, `serde_json` | JSON 序列化 |
| UUID | `uuid` | UUID v7 (时间有序) |
| WebDAV | `reqwest` | 坚果云同步 |
| Gitee API | `reqwest` | Gitee Open API |
| 错误处理 | `thiserror` | 类型化错误 |
| 日志 | `tracing` | 结构化日志 |

### 6.2 桌面端 / 安卓端

| 层 | 技术 |
|----|------|
| 框架 | Tauri v2 |
| 前端 | React 18 + TypeScript |
| 构建 | Vite |
| UI 组件 | Shadcn/UI + Tailwind CSS |
| 状态管理 | Zustand |
| 路由 | React Router |
| 表单 | React Hook Form + Zod |

### 6.3 浏览器插件端

| 层 | 技术 |
|----|------|
| 框架 | WXT (Vite-based WebExtension 框架) |
| 前端 | React 18 + TypeScript |
| 通信 | chrome.runtime + Native Messaging |
| UI | 同桌面端 (Shadcn/UI + Tailwind) |

### 6.4 构建工具

| 端 | 工具 |
|----|------|
| 桌面端 | `npx tauri build --bundles msi` (Windows) |
| 安卓端 | `npx tauri android build` |
| 插件端 | `wxt build` (Chrome MV3) |

---

## 7. 项目目录结构

```
passwd/
├── Cargo.toml                    # Workspace 根
├── package.json                  # 前端 monorepo
├── docs/
│   └── plans/
│       └── 2026-07-27-password-manager-design.md
│
├── crates/                       # Rust 共享库
│   ├── passwd-core/              # 核心库 (crypto, storage, sync)
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs
│   │       ├── crypto/           # 加密模块
│   │       │   ├── mod.rs
│   │       │   ├── kdf.rs        # Argon2id 密钥派生
│   │       │   ├── cipher.rs     # ChaCha20-Poly1305
│   │       │   └── keyslot.rs    # 多密钥槽
│   │       ├── storage/          # 本地存储
│   │       │   ├── mod.rs
│   │       │   ├── db.rs         # SQLite 操作
│   │       │   ├── schema.rs     # 表结构定义
│   │       │   └── op_log.rs     # 操作日志
│   │       ├── sync/             # 同步引擎
│   │       │   ├── mod.rs
│   │       │   ├── engine.rs     # 同步主逻辑
│   │       │   ├── webdav.rs     # 坚果云 WebDAV
│   │       │   ├── gitee.rs      # Gitee Open API
│   │       │   └── merge.rs      # op 合并/冲突处理
│   │       └── vault/            # 密码库业务逻辑
│   │           ├── mod.rs
│   │           ├── item.rs       # 密码条目 CRUD
│   │           ├── category.rs   # 分类管理
│   │           └── totp.rs       # TOTP 生成
│   │
│   └── passwd-cli/               # CLI 工具 (调试/导入导出)
│       ├── Cargo.toml
│       └── src/main.rs
│
├── apps/                         # 应用前端
│   ├── desktop/                  # 桌面端 (Tauri v2)
│   │   ├── src-tauri/
│   │   │   ├── Cargo.toml
│   │   │   ├── tauri.conf.json
│   │   │   └── src/main.rs       # Tauri 入口, 调用 passwd-core
│   │   ├── src/                  # React 前端
│   │   │   ├── main.tsx
│   │   │   ├── App.tsx
│   │   │   ├── pages/
│   │   │   ├── components/
│   │   │   ├── hooks/
│   │   │   └── stores/
│   │   ├── package.json
│   │   └── vite.config.ts
│   │
│   ├── android/                  # 安卓端 (Tauri v2)
│   │   ├── src-tauri/
│   │   │   ├── Cargo.toml
│   │   │   ├── tauri.conf.json
│   │   │   ├── gen/              # Android 工程 (tauri android init)
│   │   │   └── src/main.rs
│   │   ├── src/                  # React 前端 (复用桌面端组件)
│   │   │   ├── main.tsx
│   │   │   ├── App.tsx
│   │   │   └── ...
│   │   └── package.json
│   │
│   └── extension/                # 浏览器插件 (WXT + MV3)
│       ├── src/
│       │   ├── entrypoints/
│       │   │   ├── popup/        # 弹窗 UI
│       │   │   ├── background/   # Service Worker
│       │   │   └── content/      # Content Script
│       │   ├── components/       # 复用桌面端 UI 组件
│       │   ├── lib/
│       │   │   ├── native.ts     # Native Messaging 封装
│       │   │   └── password-gen.ts
│       │   └── public/
│       │       └── manifest.json
│       ├── wxt.config.ts
│       └── package.json
│
├── packages/                     # 共享前端代码
│   └── ui/                       # 共享 UI 组件库
│       ├── src/
│       │   ├── components/
│       │   ├── hooks/
│       │   └── utils/
│       └── package.json
│
└── scripts/                      # 构建脚本
    ├── build-desktop.ps1
    ├── build-android.ps1
    └── build-extension.ps1
```

---

## 8. 实施路线

### Phase 1: 核心库 + 桌面端 MVP

- Rust Core: crypto 模块 (密钥派生、加密、密钥槽)
- Rust Core: storage 模块 (SQLite schema、CRUD)
- Rust Core: vault 模块 (密码条目业务逻辑)
- 桌面端: 解锁页、密码列表、编辑器、设置页
- 桌面端: 主密码设置 + 恢复密钥生成
- 交付物: 可独立使用的本地密码管理器

### Phase 2: 同步引擎

- Rust Core: sync 模块 (op log、WebDAV、Gitee API)
- Rust Core: 合并/冲突处理
- 桌面端: 同步设置 UI、同步状态展示
- 交付物: 多设备同步可用

### Phase 3: 浏览器插件

- 插件骨架 (WXT + MV3)
- Content Script: 表单检测
- Native Messaging: 与桌面端通信
- Popup UI: 密码选择、自动填充
- 交付物: 浏览器自动填充可用

### Phase 4: 安卓端

- Tauri Android 初始化
- React 前端适配 (移动端布局)
- Android AutofillService 集成
- 生物识别解锁
- 交付物: 安卓端可用

### Phase 5: 高级功能

- TOTP 生成与展示
- 密码强度分析
- 密码泄露检测 (HIBP API, 可选)
- 手机端作为桌面端第二因子
- 密码导入 (从 1Password / Bitwarden / CSV)
- Snapshot compaction 自动维护

---

## 9. 设计决策记录

| 决策 | 选择 | 理由 |
|------|------|------|
| MFA 作为加密因子 | 否 | TOTP 6 位码空间太小, 不能当加密因子; 本地存储的 secret 对离线攻击者无效 |
| 解锁方案 | B+D (主密码 + 恢复密钥 + 可选手机端) | 恢复密钥高熵可兜底; 手机端是真·第二因子 |
| 恢复密钥形式 | BIP39 助记词 + 二维码 | 可抄写可拍照, 保存体验接近 TOTP 扫码 |
| 同步冲突 | append-only op log + 时间戳合并 | 幂等合并不丢操作, 字段级 last-write-wins |
| 云端存储格式 | 每条 op 一个加密文件 | 天然 append-only, WebDAV/Git 友好 |
| Gitee 接入 | Open API (非 Git 协议) | 低频操作, 不依赖本地 git, 实现简单 |
| 加密算法 | Argon2id + ChaCha20-Poly1305 | 纯 Rust, 跨平台, 无硬件依赖 |
| 字段级加密 | 敏感字段加密, 元数据明文 | 支持无解密搜索/排序, 降低崩溃泄露风险 |
| 插件密码存储 | 不存储, 通过 Native Messaging 实时获取 | 安全优先, 插件被攻破不泄露密码 |
| 安卓构建 | Tauri v2 | 与桌面端共享 Core, 不单独维护原生 App |
