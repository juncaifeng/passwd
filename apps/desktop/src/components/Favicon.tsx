interface Props {
  title: string;
  url?: string | null;
  size?: "sm" | "lg";
}

// Deterministic color picker based on hostname / title
const PALETTE: { name: string; color: string }[] = [
  { name: "dev", color: "var(--pm-cat-dev)" },
  { name: "google", color: "var(--pm-cat-google)" },
  { name: "social", color: "var(--pm-cat-social)" },
  { name: "cloud", color: "var(--pm-cat-cloud)" },
  { name: "apple", color: "var(--pm-cat-apple)" },
  { name: "bank", color: "var(--pm-cat-bank)" },
  { name: "shop", color: "var(--pm-cat-shop)" },
  { name: "design", color: "var(--pm-cat-design)" },
  { name: "mail", color: "var(--pm-cat-mail)" },
  { name: "aws", color: "var(--pm-cat-aws)" },
];

function pickColor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash << 5) - hash + key.charCodeAt(i);
    hash |= 0;
  }
  const idx = Math.abs(hash) % PALETTE.length;
  return PALETTE[idx].color;
}

function letterOf(title: string): string {
  const t = title.trim();
  if (!t) return "?";
  // Pick first ASCII letter or first character (works for CJK)
  const m = t.match(/[A-Za-z]/);
  return (m ? m[0] : t[0]).toUpperCase();
}

export function Favicon({ title, url, size = "sm" }: Props) {
  let key = title;
  try {
    if (url) key = new URL(url).hostname || title;
  } catch {
    /* ignore */
  }
  const color = pickColor(key || title);
  const letter = letterOf(title);
  const cls = size === "lg" ? "favicon-lg" : "pm-favicon";
  return (
    <div className={cls} style={{ background: color }}>
      {letter}
    </div>
  );
}
