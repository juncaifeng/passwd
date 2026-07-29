// URL 匹配工具
//
// 用于判断当前 tab URL 是否与存储的条目 URL 匹配。
// 优先精确匹配 host，其次匹配父域名。

export function getHostname(url: string): string | null {
  try {
    const u = new URL(url);
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function getRegistrableDomain(host: string): string {
  // 简化实现：取最后两段（例如 example.com）
  // 不处理 .co.uk 等多段 TLD（实际场景足够）
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  return parts.slice(-2).join(".");
}

export function urlMatches(currentUrl: string, storedUrl: string | null): boolean {
  if (!storedUrl) return false;
  const currentHost = getHostname(currentUrl);
  const storedHost = getHostname(storedUrl);
  if (!currentHost || !storedHost) return false;
  if (currentHost === storedHost) return true;
  // 同一注册域名视为匹配
  return getRegistrableDomain(currentHost) === getRegistrableDomain(storedHost);
}
