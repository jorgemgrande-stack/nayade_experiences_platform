/**
 * CAP-09 (cotizador) — estado de la configuración en la URL: `plan`, `interval`, `items` (clave:cantidad, separados por coma),
 * `users`, `sites`, `storageGb`. Puro. Lo que no se entiende se descarta y se anota; nunca se interpreta a medias.
 */
import { QUOTE_KEY_RE, QUOTE_LIMITS } from "./quoteCatalogView";
import type { QuoteInput, QuoteInterval } from "./quoteEngine";

export interface ParsedQuoteState {
  input: QuoteInput;
  /** Parámetros descartados por no ser válidos. */
  ignored: string[];
}

export function serializeQuoteState(s: QuoteInput): string {
  const q = new URLSearchParams();
  q.set("plan", s.plan);
  q.set("interval", s.interval);
  if (s.items?.length) q.set("items", s.items.map((i) => (i.quantity && i.quantity !== 1 ? `${i.key}:${i.quantity}` : i.key)).join(","));
  if (s.users !== undefined) q.set("users", String(s.users));
  if (s.sites !== undefined) q.set("sites", String(s.sites));
  if (s.storageGb !== undefined) q.set("storageGb", String(s.storageGb));
  return q.toString();
}

const num = (raw: string | null, min: number, max: number): number | undefined | "bad" => {
  if (raw === null || raw === "") return undefined;
  if (!/^\d{1,7}$/.test(raw)) return "bad";
  const n = Number(raw);
  return n >= min && n <= max ? n : "bad";
};

/** `defaultPlan` solo se usa si la URL no trae plan (el original arranca en Essential). */
export function parseQuoteState(search: string | URLSearchParams, defaultPlan = "essential"): ParsedQuoteState {
  const q = typeof search === "string" ? new URLSearchParams(search) : search;
  const ignored: string[] = [];
  const planRaw = q.get("plan");
  let plan = defaultPlan;
  if (planRaw !== null) { if (QUOTE_KEY_RE.test(planRaw)) plan = planRaw; else ignored.push("plan"); }
  const iv = q.get("interval");
  let interval: QuoteInterval = "month";
  if (iv === "year" || iv === "month") interval = iv; else if (iv !== null) ignored.push("interval");
  const items: Array<{ key: string; quantity?: number }> = [];
  const seen = new Set<string>();
  const itemsRaw = q.get("items");
  if (itemsRaw) {
    for (const part of itemsRaw.split(",").slice(0, 100)) {
      const m = /^([a-z0-9][a-z0-9_-]{0,63})(?::(\d{1,5}))?$/.exec(part);
      const qty = m?.[2] ? Number(m[2]) : 1;
      if (!m || seen.has(m[1]) || qty < QUOTE_LIMITS.quantity.min || qty > QUOTE_LIMITS.quantity.max) { ignored.push("items"); continue; }
      seen.add(m[1]);
      items.push(qty === 1 ? { key: m[1] } : { key: m[1], quantity: qty });
    }
  }
  const input: QuoteInput = { plan, interval, ...(items.length ? { items } : {}) };
  for (const [param, field, lim] of [["users", "users", QUOTE_LIMITS.users], ["sites", "sites", QUOTE_LIMITS.sites], ["storageGb", "storageGb", QUOTE_LIMITS.storageGb]] as const) {
    const v = num(q.get(param), lim.min, lim.max);
    if (v === "bad") ignored.push(param); else if (v !== undefined) input[field] = v;
  }
  return { input, ignored: Array.from(new Set(ignored)) };
}
