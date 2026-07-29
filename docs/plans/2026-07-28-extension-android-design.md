# 浏览器插件 + 安卓端 详细设计提案

> 日期: 2026-07-28
> 状态: 设计阶段
> 关联: [password-manager-design.md](./2026-07-27-password-manager-design.md) 第 5.2/5.3 节的细化

---

## 一、浏览器插件设计（Chrome + Edge, MV3）

### 1.1 目标浏览器与平台

| 浏览器 | 内核 | MV3 支持 | 目标 |
|--------|------|----------|------|
| Chrome | Chromium ≥88 | ✓ | 主要目标 |
| Edge | Chromium ≥88 | ✓ | 主要目标 |
| Brave | Chromium | ✓ | 兼容（同 Chrome 包） |

**发布渠道**：
- Chrome Web Store
- Microsoft Edge Add-ons
- 开发者模式加载未打包扩展（开发期）

**一套代码两个商店**：Chrome 和 Edge 都是 Chromium 内核，使用 WXT 框架统一构建，仅在 `manifest.json` 中通过 `wxt.config.ts` 的 `browser` 字段切换 `chrome` / `edge` 元数据（如 `update_url`、`minimum_chrome_version`）。

### 1.2 架构总览

```
┌──────────────────────────────────────────────────────┐
│                  浏览器插件 (MV3)                      │
│                                                      │
│  ┌─────────────┐   ┌─────────────┐   ┌──────────┐  │
│  │  Popup UI   │   │ Content     │   │ Options  │  │
│  │  (React)    │   │ Script      │   │ Page     │  │
│  │  500x600    │   │ (注入页面)   │   │ (设置)   │  │
│  └──────┬──────┘   └──────┬──────┘   └────┬─────┘  │
│         │                 │                │        │
│         │ chrome.runtime  │ chrome.runtime │        │
│         │ .sendMessage    │ .sendMessage   │        │
│         └────────┬────────┴────────┬───────┘        │
│                  │                 │                │
│         ┌────────▼─────────────────▼───────┐        │
│         │   Background Service Worker       │        │
│         │   (长期逻辑, 不存密码)             │        │
│         │                                   │        │
│         │  ┌─────────────────────────┐     │        │
│         │  │  Native Messaging Port  │     │        │
│         │  │  → 桌面端 Rust Core      │     │        │
│         │  └─────────────────────────┘     │        │
│         │                                   │        │
│         │  ┌─────────────────────────┐     │        │
│         │  │  Session State          │     │        │
│         │  │  (会话令牌 + 过期时间)    │     │        │
│         │  └─────────────────────────┘     │        │
│         └───────────────────────────────────┘        │
└──────────────────────────────────────────────────────┘
                          │
                          │ stdio (Native Messaging)
                          ▼
              ┌───────────────────────┐
              │  桌面端 passwd-desktop │
              │  (Rust Core 解密)      │
              └───────────────────────┘
```

### 1.3 关键约束（安全优先）

1. **插件不存储任何密码**：所有解密在桌面端 Rust Core 完成，插件只接收临时返回值
2. **会话令牌机制**：用户在桌面端解锁后，插件通过 Native Messaging 获取会话令牌，令牌有 5 分钟 TTL，失效后需重新握手
3. **不缓存到磁盘**：所有数据仅存内存，Service Worker 被销毁时数据丢失
4. **不发送明文密码到 Content Script 之外**：密码通过 `chrome.tabs.sendMessage` 直接传给目标 tab 的 Content Script，不广播

### 1.4 Native Messaging 协议

#### 1.4.1 Native Messaging Host 注册

桌面端安装时自动写入注册表：

```
HKEY_CURRENT_USER\Software\Google\Chrome\NativeMessagingHosts\com.passwd.app
  (默认值) = "E:\...\native_host_manifest.json"
```

`native_host_manifest.json`:
```json
{
  "name": "com.passwd.app",
  "description": "Passwd Password Manager",
  "path": "E:\\Program Files\\Passwd\\passwd-desktop.exe",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://<EXTENSION_ID>/",
    "chrome-extension://<EDGE_EXTENSION_ID>/"
  ]
}
```

> 关键：`allowed_origins` 同时包含 Chrome 和 Edge 的扩展 ID，使两个浏览器的插件都能连接同一个桌面端。

#### 1.4.2 桌面端启动模式

桌面端 EXE 检测启动参数：
- 无参数 → 正常窗口模式
- `--native-messaging` → Native Messaging 模式（stdin/stdout 二进制协议，不显示窗口）

```rust
// apps/desktop/src-tauri/src/main.rs
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--native-messaging") {
        // 启动 Native Messaging 服务循环
        passwd_core::native_messaging::run_loop();
    } else {
        // 正常 Tauri 窗口模式
        tauri::Builder::default()...
    }
}
```

#### 1.4.3 消息格式

Native Messaging 使用长度前缀的 JSON（Chrome 标准）：
- 前 4 字节：消息长度（小端 uint32）
- 后续：UTF-8 JSON 内容

**消息类型**：

| action | 方向 | 说明 |
|--------|------|------|
| `handshake` | 插件→桌面 | 启动握手，桌面端返回是否已解锁 |
| `unlock` | 插件→桌面 | 提交主密码，桌面端验证后返回会话令牌 |
| `get_password` | 插件→桌面 | 按 URL 查询密码 |
| `list_passwords` | 插件→桌面 | 按 URL 模糊查询（最多 10 条） |
| `save_password` | 插件→桌面 | 保存新条目 |
| `generate_password` | 插件→桌面 | 生成密码（桌面端不存储） |
| `lock` | 插件→桌面 | 主动锁定桌面端 |
| `status` | 插件→桌面 | 查询当前状态 |

**示例握手流程**：

```json
// 插件 → 桌面端
{
  "action": "handshake",
  "msg_id": "uuid-v7",
  "origin": "chrome-extension://abc..."
}

// 桌面端 → 插件
{
  "msg_id": "uuid-v7",
  "status": "ok",
  "data": {
    "unlocked": false,
    "desktop_version": "0.1.0",
    "capabilities": ["biometric", "totp"]
  }
}
```

```json
// 插件 → 桌面端
{
  "action": "get_password",
  "msg_id": "uuid-v7",
  "session_token": "abc123...",
  "data": {
    "url": "https://github.com/login"
  }
}

// 桌面端 → 插件
{
  "msg_id": "uuid-v7",
  "status": "ok",
  "data": {
    "matches": [
      {
        "id": "0192a3e0-...",
        "title": "GitHub",
        "username": "user@example.com",
        "password": "<decrypted_password>",
        "totp_available": true
      }
    ]
  }
}
```

### 1.5 目录结构

```
apps/extension/
├── package.json
├── wxt.config.ts              # WXT 配置（目标浏览器切换）
├── tailwind.config.js
├── tsconfig.json
├── src/
│   ├── entrypoints/
│   │   ├── popup/             # 弹窗 UI
│   │   │   ├── App.tsx
│   │   │   ├── index.html
│   │   │   └── main.tsx
│   │   ├── options/           # 设置页
│   │   │   ├── App.tsx
│   │   │   ├── index.html
│   │   │   └── main.tsx
│   │   ├── background.ts      # Service Worker
│   │   └── content.ts         # Content Script
│   │
│   ├── components/            # UI 组件（与桌面端共享部分）
│   │   ├── PasswordList.tsx
│   │   ├── PasswordItem.tsx
│   │   └── UnlockPrompt.tsx
│   │
│   ├── lib/
│   │   ├── native.ts          # Native Messaging 封装
│   │   ├── session.ts         # 会话令牌管理
│   │   ├── url-match.ts       # URL 匹配算法
│   │   └── password-gen.ts    # 本地密码生成（不依赖桌面端）
│   │
│   ├── content/
│   │   ├── detector.ts        # 表单检测
│   │   ├── filler.ts          # 表单填充
│   │   ├── icon.tsx           # 输入框旁的 Passwd 图标
│   │   └── overlay.tsx        # 内联提示 UI
│   │
│   ├── stores/
│   │   └── session.ts         # Zustand 会话状态
│   │
│   └── types/
│       └── messages.ts        # 消息类型定义
│
└── public/
    ├── icons/
    │   ├── icon-16.png
    │   ├── icon-48.png
    │   └── icon-128.png
    └── manifest.json          # 由 WXT 生成
```

### 1.6 manifest.json 关键字段

由 `wxt.config.ts` 自动生成：

```ts
// wxt.config.ts
import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'Passwd',
    description: '本地优先的密码管理器（需要桌面端）',
    version: '0.1.0',
    // Chrome 和 Edge 共用 chrome.* API
    minimum_chrome_version: '88',
    permissions: [
      'nativeMessaging',      // Native Messaging
      'activeTab',            // 获取当前 tab
      'storage',              // 仅存会话配置（不存密码）
      'contextMenus',         // 右键菜单
      'clipboardWrite',       // 复制密码到剪贴板
    ],
    host_permissions: [
      '<all_urls>'            // Content Script 注入所有页面
    ],
    content_scripts: [{
      matches: ['<all_urls>'],
      js: ['content-scripts/content.js'],
      run_at: 'document_idle',
      all_frames: false       // 只注入主框架
    }],
    // Native Messaging 主机名
    // 注：Chrome 和 Edge 共用同一个 host
  },
});
```

### 1.7 Content Script 表单检测

```ts
// src/content/detector.ts
interface DetectedForm {
  form: HTMLFormElement;
  passwordField: HTMLInputElement;
  usernameField?: HTMLInputElement;
  submitButton?: HTMLElement;
}

// 检测页面上的登录表单
function detectLoginForms(): DetectedForm[] {
  const passwordFields = document.querySelectorAll<HTMLInputElement>(
    'input[type="password"]'
  );
  const forms: DetectedForm[] = [];

  for (const passwordField of passwordFields) {
    const form = passwordField.closest('form');
    if (!form) continue;

    // 找用户名字段：type=text/email 且在 password 之前
    const usernameField = Array.from(
      form.querySelectorAll<HTMLInputElement>('input[type="text"], input[type="email"]')
    ).find(input => input.compareDocumentPosition(passwordField) & Node.DOCUMENT_POSITION_FOLLOWING);

    // 找提交按钮
    const submitButton = form.querySelector<HTMLButtonElement>('button[type="submit"]')
      ?? form.querySelector<HTMLInputElement>('input[type="submit"]');

    forms.push({ form, passwordField, usernameField, submitButton });
  }
  return forms;
}

// 在 password 字段旁显示 Passwd 图标
function injectIcon(field: HTMLInputElement) {
  const wrapper = document.createElement('div');
  wrapper.className = 'passwd-icon-wrapper';
  wrapper.style.cssText = 'position:absolute;right:8px;top:50%;transform:translateY(-50%);';
  // ... 渲染图标按钮，点击触发 chrome.runtime.sendMessage
  field.parentElement?.appendChild(wrapper);
}
```

### 1.8 Popup UI 流程

```
┌─────────────────────────────┐
│   Passwd 弹窗 (500x600)      │
├─────────────────────────────┤
│                             │
│  状态: 桌面端未运行          │
│  [启动桌面端]                │
│                             │
└─────────────────────────────┘

  ↓ 桌面端运行但未解锁

┌─────────────────────────────┐
│   请输入主密码解锁           │
│   ┌─────────────────────┐   │
│   │ ••••••••••          │   │
│   └─────────────────────┘   │
│   [解锁] [使用生物识别]      │
└─────────────────────────────┘

  ↓ 已解锁，当前 tab 有匹配

┌─────────────────────────────┐
│   GitHub (github.com)       │
│   ┌─────────────────────┐   │
│   │ 👤 user@example.com │   │
│   │ 🔑 ••••••••  [复制] │   │
│   └─────────────────────┘   │
│   [自动填充] [查看详情]      │
└─────────────────────────────┘
```

### 1.9 安全策略

| 场景 | 策略 |
|------|------|
| 桌面端未运行 | Popup 显示"请启动桌面端"，不缓存任何密码 |
| 桌面端未解锁 | Popup 提示输入主密码（通过 Native Messaging 转发到桌面端验证） |
| 会话令牌过期 | 5 分钟无操作自动失效，需重新解锁 |
| 复制到剪贴板 | 30 秒后自动清空剪贴板 |
| 页面跳转 | 密码不写入浏览器历史、不记录到 `console.log` |
| CSP | Popup/Options 页面严格 CSP，禁止外部资源 |

### 1.10 插件构建流程

```bash
# Chrome 版本
cd apps/extension
wxt build --browser chrome
# 产物: .output/chrome-mv3/ (未打包目录)

# Edge 版本
wxt build --browser edge
# 产物: .output/edge-mv3/

# 打包为 zip
cd .output/chrome-mv3 && zip -r ../passwd-chrome-v0.1.0.zip .
```

**发布到 Chrome Web Store**：
```bash
# 使用 web-store-upload-cli
npx web-store-upload --extId <chrome_ext_id> --zip passwd-chrome-v0.1.0.zip
```

**发布到 Edge Add-ons**：
- 通过 Microsoft Partner Center 上传 zip

---

## 二、安卓端设计（Tauri v2 + Android）

### 2.1 架构总览

```
┌──────────────────────────────────────────────────┐
│                 安卓端 (Tauri v2)                  │
│                                                  │
│  ┌─────────────────────────────────────────┐    │
│  │           前端 (React)                   │    │
│  │  ┌───────┐ ┌───────┐ ┌───────────────┐ │    │
│  │  │密码列表│ │编辑器  │ │设置/同步       │ │    │
│  │  │(移动) │ │(移动) │ │               │ │    │
│  │  └───┬───┘ └───┬───┘ └───────┬───────┘ │    │
│  └──────┼─────────┼─────────────┼─────────┘    │
│         └─────────┼─────────────┘              │
│              Tauri IPC                          │
│  ┌─────────────────────────────────────────┐    │
│  │   Rust Core (passwd-core, 共享)          │    │
│  │   crypto / storage / sync                │    │
│  └────────────────────┬────────────────────┘    │
│                       │                          │
│  ┌────────────────────▼────────────────────┐    │
│  │   Tauri Android 插件层 (Kotlin/Java)     │    │
│  │   ┌──────────────────────────────────┐  │    │
│  │   │  AutofillService                 │  │    │
│  │   │  (系统级自动填充)                  │  │    │
│  │   └──────────────────────────────────┘  │    │
│  │   ┌──────────────────────────────────┐  │    │
│  │   │  BiometricPrompt                 │  │    │
│  │   │  (指纹/Face ID 解锁)              │  │    │
│  │   └──────────────────────────────────┘  │    │
│  │   ┌──────────────────────────────────┐  │    │
│  │   │  Android Keystore                │  │    │
│  │   │  (主密钥 K 的安全缓存)             │  │    │
│  │   └──────────────────────────────────┘  │    │
│  └────────────────────────────────────────┘    │
└──────────────────────────────────────────────────┘
```

### 2.2 关键技术决策

| 决策 | 选择 | 理由 |
|------|------|------|
| 框架 | Tauri v2 Android | 与桌面端共享 Rust Core，不重复实现加密/同步逻辑 |
| 前端复用 | 共享桌面端 React 组件 80% | 仅布局适配移动端 |
| 自动填充 | Android AutofillService API | 系统级集成，支持所有 App |
| 生物识别 | BiometricPrompt + Android Keystore | 主密码解密 K 后，K 存入 Keystore，用生物识别解锁 Keystore |
| 数据存储 | 应用私有目录 SQLite | 不使用外部存储，应用卸载即清理 |
| 通信 | Tauri IPC (与桌面端一致) | 前端调 Rust Core 命令 |

### 2.3 目录结构

```
apps/android/
├── package.json
├── src-tauri/
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── build.gradle.kts            # Android 构建配置
│   ├── gen/                        # tauri android init 生成
│   │   └── android/
│   │       ├── app/
│   │       │   ├── src/main/
│   │       │   │   ├── java/com/passwd/app/
│   │       │   │   │   ├── MainActivity.kt
│   │       │   │   │   ├── PasswdAutofillService.kt
│   │       │   │   │   ├── BiometricHelper.kt
│   │       │   │   │   └── KeystoreHelper.kt
│   │       │   │   ├── AndroidManifest.xml
│   │       │   │   └── res/
│   │       │   │       ├── xml/
│   │       │   │       │   └── autofillservice.xml
│   │       │   │       └── layout/
│   │       │   └── build.gradle.kts
│   │       └── ...
│   └── src/
│       ├── main.rs                 # Tauri Android 入口
│       └── commands.rs              # Android 专用命令
│
├── src/                            # React 前端
│   ├── main.tsx
│   ├── App.tsx
│   ├── pages/
│   │   ├── Setup.tsx               # 创建密码库
│   │   ├── Unlock.tsx              # 解锁（含生物识别）
│   │   ├── Main.tsx                # 主界面
│   │   └── Settings.tsx
│   ├── components/
│   │   ├── MobileItemList.tsx      # 移动端列表项
│   │   ├── BottomSheet.tsx         # 底部弹出层
│   │   └── BiometricPrompt.tsx
│   └── stores/
│       └── vault.ts
│
└── vite.config.ts
```

### 2.4 AndroidManifest.xml 关键配置

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <!-- 权限 -->
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.USE_BIOMETRIC" />
    <uses-permission android:name="android.permission.USE_FINGERPRINT" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

    <!-- AutofillService 声明 -->
    <service
        android:name=".PasswdAutofillService"
        android:label="Passwd"
        android:permission="android.permission.BIND_AUTOFILL_SERVICE">
        <intent-filter>
            <action android:name="android.service.autofill.AutofillService" />
        </intent-filter>
        <meta-data
            android:name="android.autofill"
            android:resource="@xml/autofillservice" />
    </service>

    <application
        android:label="Passwd"
        android:icon="@mipmap/ic_launcher"
        android:theme="@style/Theme.Passwd">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:configChanges="orientation|keyboardHidden|screenSize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

    </application>
</manifest>
```

### 2.5 AutofillService 实现

```kotlin
// PasswdAutofillService.kt
class PasswdAutofillService : AutofillService() {

    override fun onFillRequest(
        request: FillRequest,
        cancellationSignal: CancellationSignal,
        callback: FillCallback
    ) {
        val structure = request.fillContexts.last().structure

        // 1. 扫描页面上的输入框
        val fields = scanFields(structure)

        // 2. 匹配密码条目（通过包名/域名）
        val matches = queryMatchingItems(fields.packageName, fields.webDomain)

        // 3. 构建填充响应
        if (matches.isEmpty()) {
            callback.onSuccess(null)
            return
        }

        val response = FillResponse.Builder().apply {
            matches.forEach { item ->
                val dataset = Dataset.Builder().apply {
                    fields.usernameField?.viewId?.let {
                        setValue(it, AutofillValue.forText(item.username))
                    }
                    fields.passwordField?.viewId?.let {
                        setValue(it, AutofillValue.forText(item.password))
                    }
                    setDisplayValue("Passwd · ${item.title}")
                }.build()
                addDataset(dataset)
            }
        }.build()

        callback.onSuccess(response)
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        // 用户在浏览器/App 中保存密码时触发
        // 通过 Tauri IPC 转发到 Rust Core 保存
        val structure = request.fillContexts.last().structure
        val fields = scanFields(structure)
        saveNewItem(fields)
        callback.onSuccess()
    }

    private fun queryMatchingItems(pkg: String?, domain: String?): List<Item> {
        // 通过 Tauri 命令调用 Rust Core 查询
        // 需要数据库已解锁
        if (!isUnlocked()) return emptyList()
        return tauriApi.queryItems(pkg ?: domain ?: "")
    }
}
```

### 2.6 生物识别解锁流程

```
┌──────────────────────────────────────────────────┐
│              生物识别解锁流程                       │
│                                                  │
│  1. 用户首次设置主密码                             │
│     ↓                                            │
│  2. 主密码 → Argon2id → KEK₀                     │
│     ↓                                            │
│  3. KEK₀ 解密主密钥 K                            │
│     ↓                                            │
│  4. K 存入 Android Keystore                      │
│     - 用 AndroidKeyStore 加密 K                  │
│     - 密钥需要用户生物识别才能使用                  │
│     ↓                                            │
│  5. 后续解锁:                                     │
│     - 用户按指纹 → 解锁 Keystore 密钥             │
│     - 取出 K → 解密数据库                         │
│     - 无需再次输入主密码                           │
│                                                  │
│  安全保证:                                        │
│  - Keystore 密钥受 TEE/StrongBox 保护             │
│  - 主密码本身从未存入 Keystore                     │
│  - 生物识别失败次数过多 → 回退到主密码             │
└──────────────────────────────────────────────────┘
```

```kotlin
// KeystoreHelper.kt
class KeystoreHelper(private val context: Context) {

    companion object {
        private const val KEYSTORE_ALIAS = "passwd_master_key"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    }

    fun storeMasterKey(masterKey: ByteArray) {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

        val keyGenerator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE
        )

        val spec = KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setUserAuthenticationRequired(true)  // 需要生物识别
            .setUserAuthenticationParameters(
                30,  // 30 秒内无需再次认证
                KeyProperties.AUTH_BIOMETRIC_STRONG
            )
            .build()

        keyGenerator.init(spec)
        val secretKey = keyGenerator.generateKey()

        // 用 secretKey 加密 masterKey 后存储
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secretKey)
        val encrypted = cipher.doFinal(masterKey)
        val iv = cipher.iv

        // 保存加密后的 masterKey 和 iv 到 SharedPreferences
        context.getSharedPreferences("passwd", MODE_PRIVATE).edit().apply {
            putString("enc_master_key", Base64.encodeToString(encrypted, 0))
            putString("enc_iv", Base64.encodeToString(iv, 0))
            putBoolean("biometric_enabled", true)
        }.apply()
    }

    fun getMasterKeyWithBiometric(activity: FragmentActivity, callback: (ByteArray?) -> Unit) {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val secretKey = keyStore.getKey(KEYSTORE_ALIAS, null) as SecretKey

        val iv = Base64.decode(
            context.getSharedPreferences("passwd", MODE_PRIVATE)
                .getString("enc_iv", ""), 0
        )

        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))

        val promptInfo = BiometricPrompt.PromptInfo.Builder()
            .setTitle("解锁 Passwd")
            .setSubtitle("使用指纹验证")
            .setNegativeButtonText("使用主密码")
            .setAllowedAuthenticators(KeyProperties.AUTH_BIOMETRIC_STRONG)
            .build()

        val biometricPrompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(context),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    val cryptoObject = BiometricPrompt.CryptoObject(cipher)
                    val encrypted = Base64.decode(
                        context.getSharedPreferences("passwd", MODE_PRIVATE)
                            .getString("enc_master_key", ""), 0
                    )
                    val masterKey = cipher.doFinal(encrypted)
                    callback(masterKey)
                }
                override fun onAuthenticationFailed() {
                    callback(null)
                }
            })

        biometricPrompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
    }
}
```

### 2.7 Rust Core 与 Android 的桥接

```rust
// apps/android/src-tauri/src/commands.rs
use passwd_core::vault::Vault;
use tauri::State;
use std::sync::Mutex;

pub struct AppState {
    pub vault: Mutex<Option<Vault>>,
}

/// Android 专用: 用生物识别获取的主密钥直接解锁
#[tauri::command]
pub async fn unlock_with_biometric(
    master_key: Vec<u8>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    // Android 端 Keystore 返回的 K 直接用于解锁
    let vault = Vault::open_with_master_key(&master_key)
        .map_err(|e| e.to_string())?;
    *state.vault.lock().unwrap() = Some(vault);
    Ok(())
}

/// Android AutofillService 查询接口（简化，供 Kotlin 调用）
#[tauri::command]
pub async fn query_for_autofill(
    package_name: Option<String>,
    web_domain: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<AutofillItem>, String> {
    let vault = state.vault.lock().unwrap();
    let vault = vault.as_ref().ok_or("vault locked")?;

    let mut items = Vec::new();
    if let Some(domain) = web_domain {
        items = vault.search_items_by_url(&domain)
            .map_err(|e| e.to_string())?;
    } else if let Some(pkg) = package_name {
        // App 密码：用包名作为标识
        items = vault.search_items_by_app_package(&pkg)
            .map_err(|e| e.to_string())?;
    }
    Ok(items.into_iter().map(AutofillItem::from).collect())
}
```

### 2.8 tauri.conf.json (Android)

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "Passwd",
  "version": "0.1.0",
  "identifier": "com.passwd.app",
  "build": {
    "frontendDist": "../dist",
    "devUrl": "http://localhost:1420",
    "beforeDevCommand": "",
    "beforeBuildCommand": ""
  },
  "app": {
    "windows": [{
      "title": "Passwd",
      "width": 400,
      "height": 800,
      "resizable": true,
      "maximized": false
    }],
    "security": {
      "csp": null
    }
  },
  "bundle": {
    "active": true,
    "targets": ["apk", "aab"],
    "icon": [
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/128x128@2x.png",
      "icons/icon.ico"
    ]
  }
}
```

### 2.9 移动端 UI 适配

| 桌面端 | 安卓端 | 改动 |
|--------|--------|------|
| 双栏布局（列表+编辑器） | 单栏 + 底部弹出编辑器 | `BottomSheet` 组件 |
| 鼠标 hover 交互 | 长按手势 | `onContextMenu` → 长按 |
| 900x600 窗口 | 全屏 + 400 宽 | `h-screen w-full` |
| 系统托盘 | 通知栏常驻 | Android foreground service |
| Ctrl+F 搜索 | 顶部搜索框 | 固定吸顶 |

### 2.10 构建流程

```bash
# 1. 前端构建
cd apps/android
npm run build

# 2. 复制产物到 dist/
# (vite.config.ts 已配置 outDir: ../dist)

# 3. Tauri Android 构建
$env:Path = "E:\mingw64\bin;...;C:\Users\admin\AppData\Local\Android\Sdk\platform-tools;" + $env:Path
$env:ANDROID_HOME = "E:\AndroidSDK"
$env:NDK_HOME = "E:\AndroidSDK\ndk\27.0.12077973"
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"

cd src-tauri
npx tauri android build
# 产物:
#   APK: src-tauri/gen/android/app/build/outputs/apk/release/app-release.apk
#   AAB: src-tauri/gen/android/app/build/outputs/bundle/release/app-release.aab
```

**发布渠道**：
- AAB → Google Play Store
- APK → 直接安装 / F-Droid / 国内应用商店

---

## 三、三端协同与冲突处理

### 3.1 桌面端 ↔ 插件 协同

```
场景: 用户在 Chrome 登录 github.com

1. Content Script 检测到 password 字段
   → 显示 Passwd 图标
2. 用户点击图标
   → Popup 显示，查询当前 URL 匹配的密码
3. Popup → Background SW → Native Messaging → 桌面端
   → 桌面端 Rust Core 解密返回
4. Popup 显示匹配列表
5. 用户选择 → Background SW → Content Script 填充表单
```

**桌面端未运行时**：
- Popup 显示"请启动桌面端 Passwd"
- 提供按钮直接启动桌面端（通过 `chrome.runtime.sendNativeMessage` 触发）

### 3.2 桌面端 ↔ 安卓端 协同

两端通过同步引擎（坚果云/Gitee）保持数据一致：

```
桌面端修改密码
  → 写入本地 op_log
  → 上传到云端
  → 安卓端定时拉取
  → Replay op → 更新本地 SQLite
  → 用户在安卓端看到最新密码
```

### 3.3 插件 ↔ 桌面端 安全握手流程

```
┌────────┐                    ┌──────────┐
│ Plugin │                    │ Desktop  │
└───┬────┘                    └────┬─────┘
    │                              │
    │ ① handshake                  │
    │─────────────────────────────>│
    │                              │
    │       ② {unlocked: false}    │
    │<─────────────────────────────│
    │                              │
    │ ③ unlock(password)           │
    │─────────────────────────────>│
    │                              │
    │   ④ 验证主密码 → 生成会话令牌  │
    │                              │
    │       ⑤ {session_token}      │
    │<─────────────────────────────│
    │                              │
    │ ⑥ get_password(url, token)   │
    │─────────────────────────────>│
    │                              │
    │       ⑦ {password}           │
    │<─────────────────────────────│
    │                              │
    │ ⑧ 填充表单                    │
    │                              │
    │ ⑨ 5分钟无操作，token 失效     │
    │                              │
```

---

## 四、实施路线（更新）

### Phase 3: 浏览器插件（预计工作量：2-3 周）

#### 3.1 阶段一：插件骨架
- 初始化 WXT 项目
- 实现 Popup UI（解锁状态、密码列表）
- Native Messaging 基础通信
- 桌面端 `--native-messaging` 启动模式

#### 3.2 阶段二：表单自动填充
- Content Script 表单检测
- 输入框旁 Passwd 图标注入
- 表单填充逻辑
- URL 匹配算法

#### 3.3 阶段三：安全与体验
- 会话令牌机制
- 剪贴板自动清空
- 密码生成器
- 右键菜单"填充密码"
- Chrome Web Store + Edge Add-ons 发布

### Phase 4: 安卓端（预计工作量：3-4 周）

#### 4.1 阶段一：基础应用
- `tauri android init` 初始化
- 移动端 UI 适配
- 基础 CRUD 功能验证

#### 4.2 阶段二：AutofillService
- 注册 AutofillService
- 表单扫描与填充
- 保存密码触发

#### 4.3 阶段三：生物识别
- Android Keystore 集成
- BiometricPrompt 解锁流程
- 主密码回退机制

#### 4.4 阶段四：发布
- APK 签名
- AAB 构建
- Google Play 上架（可选）
- 国内应用商店上架（可选）

---

## 五、设计决策记录（补充）

| 决策 | 选择 | 理由 |
|------|------|------|
| 插件框架 | WXT | Vite-based，支持 MV3，一套代码出 Chrome+Edge 包 |
| 插件密码存储 | 不存储，Native Messaging 实时获取 | 插件被攻破不泄露密码库 |
| 会话令牌 TTL | 5 分钟 | 平衡安全与体验 |
| 插件构建产物 | 两份 zip（chrome/edge） | 仅 manifest 元数据差异 |
| Native Messaging Host | 桌面端 EXE 复用 | 不单独开发 host 程序，桌面端加 `--native-messaging` 参数 |
| 安卓自动填充 | AutofillService API | 系统级集成，支持所有 App + 浏览器 |
| 安卓生物识别 | BiometricPrompt + Keystore | 系统级安全，TEE 保护 |
| 主密钥 K 在安卓 | Keystore 加密存储 | 主密码不长期留存内存 |
| 安卓构建产物 | APK + AAB | APK 国内分发，AAB 上 Play Store |
| 桌面端与插件通信 | Native Messaging (stdio) | Chrome 官方推荐，跨浏览器兼容 |

---

## 六、待解决问题

1. **Firefox 插件**：MV3 在 Firefox 上支持不完整，暂不纳入。如需支持，可单独适配 MV2 版本。
2. **Safari 插件**：需要 macOS App + Safari Web Extension，工作量大，暂不纳入。
3. **iOS 端**：Tauri v2 对 iOS 支持不完善，暂不纳入。如需 iOS，可考虑 Capacitor + 共享 Rust Core（WASM）。
4. **插件离线模式**：当前设计依赖桌面端运行。未来可考虑插件内置 WASM 版 Rust Core，支持独立运行（但会增加复杂度）。
5. **安卓端第二因子**：作为桌面端解锁授权设备的功能，可延后到 Phase 5。
