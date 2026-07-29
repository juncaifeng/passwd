import { defineConfig } from "wxt";
import react from "@vitejs/plugin-react";

// WXT 配置：一套代码出 Chrome + Edge 两个包
// 见 https://wxt.dev/api/reference/wxt/interfaces/InlineConfig.html
export default defineConfig({
  // 入口点目录
  srcDir: "src",
  // 自动导入 Vue/React 等
  imports: false,
  // React 支持
  vite: () => ({
    plugins: [react()],
  }),
  manifest: ({ browser }) => ({
    name: "Passwd",
    description: "本地优先的密码管理器（需要桌面端 Passwd 运行）",
    version: "0.1.0",
    // Chrome 88+ 和 Edge 88+ 都支持 MV3
    minimum_chrome_version: "88",
    permissions: [
      "nativeMessaging", // 与桌面端通信
      "activeTab",       // 获取当前 tab URL
      "storage",         // 仅存会话配置（不存密码）
      "contextMenus",    // 右键菜单"填充密码"
      "clipboardWrite",  // 复制密码到剪贴板
      "scripting",       // 动态注入 content script
    ],
    host_permissions: [
      "<all_urls>",      // Content Script 注入所有页面
    ],
    // content_scripts 由 WXT 从 entrypoints/content.ts 自动生成
    // 浏览器差异化元数据
    ...(browser === "edge"
      ? {
          // Edge 专用：更新 URL
          update_url:
            "https://edge.microsoft.com/extensionwebstorebase/v1/crx",
        }
      : {}),
    // 统一 Naive Messaging Host 名（两个浏览器共用同一个桌面端 host）
    // Chrome 通过 nativeMessaging 权限 + 主机清单文件连接
  }),
});
