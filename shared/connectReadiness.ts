/**
 * Estado operativo REAL de un producto con conector externo (empresa corporativa).
 *
 * Una licencia concedida y una configuración «confirmada» a mano NO prueban que el servicio funcione: «Activo» solo se
 * muestra si el conector responde. La comprobación es de solo lectura (la misma «última comprobación o sincronización»
 * que ya registra el Core en `integration_status`); tener credenciales guardadas no cuenta como conectado.
 *
 * Lógica pura: la usan el Core (estado del escaparate) y el plano de control (Mi Big Elephant).
 */

/** Capacidad que concede el producto → proveedores de los que depende (basta con que uno esté conectado). */
export const CAPABILITY_CONNECTORS: Readonly<Record<string, { anyOf: readonly string[]; name: string; /** Producto que agrupa varios servicios: para MOSTRARLO «Activo» deben responder todos. Para abrir su configuración basta uno. */ bundle?: boolean }>> = {
  "whatsapp-ai": { anyOf: ["whatsapp_cloud"], name: "WhatsApp Business" },
  // Voz con IA (Vapi) o telefonía (Zadarma: números, centralita, llamadas): basta con que responda una de las dos
  "voice-ai": { anyOf: ["vapi", "zadarma"], name: "el proveedor de voz o la telefonía", bundle: true },
  // Telefonía convencional (centralita, numeración, SMS), independiente de la inteligencia artificial
  phone: { anyOf: ["zadarma"], name: "la telefonía" },
  "reception-ai": { anyOf: ["vapi"], name: "el proveedor de voz" },
  "email-campaigns": { anyOf: ["postmark", "brevo_marketing", "mail_smtp"], name: "el servicio de correo" },
  "ads-manager": { anyOf: ["google_ads", "meta"], name: "la cuenta de publicidad" },
  "seo-control": { anyOf: ["google_search_console"], name: "Google Search Console" },
};

export type ProviderConnection = "connected" | "disconnected" | "error" | "not_checked";
export interface ProviderHealth {
  provider: string;
  connection: ProviderConnection | string;
}

export type Readiness =
  /** El producto no depende de un conector externo: la licencia basta. */
  | { kind: "not_applicable" }
  /** No se pudo consultar el estado de las integraciones: no se afirma nada. */
  | { kind: "unknown"; reason: string }
  | { kind: "ready"; providers: string[] }
  | { kind: "not_ready"; reason: string; providers: string[] };

const REASON: Record<string, string> = {
  disconnected: "el proveedor rechazó las credenciales",
  error: "la última comprobación falló",
  not_checked: "aún no se ha comprobado la conexión",
};

/**
 * `health` es null cuando no se pudo leer el estado. Con varias capacidades con conector, todas deben cumplirse.
 */
export function readinessOf(capabilities: readonly string[], health: readonly ProviderHealth[] | null, opts: { display?: boolean } = {}): Readiness {
  const needs = capabilities.filter((c) => CAPABILITY_CONNECTORS[c]).map((c) => CAPABILITY_CONNECTORS[c]);
  if (needs.length === 0) return { kind: "not_applicable" };
  if (health === null) return { kind: "unknown", reason: "No se pudo consultar el estado de las integraciones." };
  const used: string[] = [];
  for (const n of needs) {
    const states = n.anyOf.map((p) => ({ p, c: health.find((h) => h.provider === p)?.connection ?? "not_checked" }));
    n.anyOf.forEach((p) => { if (!used.includes(p)) used.push(p); });
    if (opts.display && n.bundle ? states.every((s) => s.c === "connected") : states.some((s) => s.c === "connected")) continue;
    const worst = states.find((s) => s.c === "disconnected") ?? states.find((s) => s.c === "error") ?? states[0];
    return { kind: "not_ready", providers: used, reason: `Falta la conexión con ${n.name}: ${REASON[worst.c] ?? "no está conectada"}.` };
  }
  return { kind: "ready", providers: used };
}

/** `false` solo cuando se sabe que el servicio NO funciona; sin dato (o sin conector) no se contradice la licencia. */
export const serviceReady = (r: Readiness): boolean | null => (r.kind === "ready" ? true : r.kind === "not_ready" ? false : null);
