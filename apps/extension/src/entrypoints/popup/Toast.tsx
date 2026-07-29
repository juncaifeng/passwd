import { useEffect } from "react";
import { useSession } from "../../lib/session";

export function Toast({
  text,
  tone,
}: {
  text: string;
  tone: "info" | "success" | "error";
}) {
  const { clearToast } = useSession();

  useEffect(() => {
    const timer = setTimeout(() => clearToast(), 2500);
    return () => clearTimeout(timer);
  }, [clearToast]);

  return (
    <div className={`popup-toast popup-toast-${tone}`} onClick={clearToast}>
      {tone === "success" && (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      )}
      {tone === "error" && (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <line x1="15" y1="9" x2="9" y2="15" />
          <line x1="9" y1="9" x2="15" y2="15" />
        </svg>
      )}
      <span>{text}</span>
    </div>
  );
}
