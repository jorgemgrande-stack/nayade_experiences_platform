import { useReconnecting } from "@/lib/authAvailability";

/** Aviso discreto mientras no se puede comprobar la sesión: la sesión se conserva y se reintenta sola. */
export function AuthReconnectBanner() {
  const on = useReconnecting();
  if (!on) return null;
  const de = typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("de");
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="auth-reconnecting"
      style={{
        position: "fixed", left: "50%", bottom: 16, transform: "translateX(-50%)", zIndex: 2147483000,
        maxWidth: "min(32rem, calc(100vw - 2rem))", padding: "10px 14px", borderRadius: 10, fontSize: 14, lineHeight: 1.35,
        background: "#172033", color: "#fff", boxShadow: "0 8px 24px rgb(0 0 0 / .3)",
      }}
    >
      {de
        ? "Verbindung wird wiederhergestellt … Deine Sitzung bleibt erhalten, wir versuchen es automatisch erneut."
        : "Reconectando… No se puede comprobar tu sesión por un problema temporal. Tu sesión se conserva y reintentamos automáticamente."}
    </div>
  );
}
