/**
 * Estado operativo REAL de un producto con conector externo (empresa corporativa).
 *
 * Una licencia concedida y una configuración «confirmada» a mano NO prueban que el servicio funcione: «Activo» solo se
 * muestra si el conector responde. La comprobación es de solo lectura (la misma «última comprobación o sincronización»
 * que ya registra el Core en `integration_status`); tener credenciales guardadas no cuenta como conectado.
 *
 * Lógica pura: la usan el Core (estado del escaparate) y el plano de control (Mi Big Elephant).
 */

/**
 * Capacidad que concede el producto → proveedores de los que depende.
 *  - `requires`: TODAS las entradas deben cumplirse para mostrar el servicio «Activo». Una entrada puede ser un proveedor o una
 *    lista de alternativas equivalentes (basta con que responda una de ellas, p. ej. los proveedores de correo).
 *  - `gate`: mínimo imprescindible para dar por completada la configuración (por defecto, `requires`). Una conexión con un
 *    proveedor no acredita un servicio de otra naturaleza: la telefonía conectada no acredita la IA de voz, ni Vapi la telefonía.
 */
type Need = string | readonly string[];
export const CAPABILITY_CONNECTORS: Readonly<Record<string, { requires: readonly Need[]; gate?: readonly Need[]; name: string }>> = {
  "whatsapp-ai": { requires: ["whatsapp_cloud"], name: "WhatsApp Business" },
  // Voz con IA: exige el proveedor de IA (Vapi) y, al incluir Elephant Phone, la telefonía (Zadarma). Zadarma sola nunca la acredita
  "voice-ai": { requires: ["vapi", "zadarma"], gate: ["vapi"], name: "el proveedor de voz con IA" },
  // Telefonía convencional (centralita, numeración, SMS), independiente de la inteligencia artificial: Vapi no la acredita
  phone: { requires: ["zadarma"], name: "la telefonía" },
  "reception-ai": { requires: ["vapi"], name: "el proveedor de voz con IA" },
  "email-campaigns": { requires: [["postmark", "brevo_marketing", "mail_smtp"]], name: "el servicio de correo" },
  "ads-manager": { requires: [["google_ads", "meta"]], name: "la cuenta de publicidad" },
  "seo-control": { requires: ["google_search_console"], name: "Google Search Console" },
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

/** Nombre de cada proveedor en el aviso: dice QUÉ falta, no solo que algo falta. */
const PROVIDER_LABEL: Record<string, string> = { vapi: "la voz con IA", zadarma: "la telefonía", whatsapp_cloud: "WhatsApp Business" };

const REASON: Record<string, string> = {
  disconnected: "el proveedor rechazó las credenciales",
  error: "la última comprobación falló",
  not_checked: "aún no se ha comprobado la conexión",
};

/**
 * `health` es null cuando no se pudo leer el estado. Con varias capacidades con conector, todas deben cumplirse.
 * `display`: criterio completo (`requires`); sin él, el mínimo para completar la configuración (`gate`).
 */
export function readinessOf(capabilities: readonly string[], health: readonly ProviderHealth[] | null, opts: { display?: boolean } = {}): Readiness {
  const needs = capabilities.filter((c) => CAPABILITY_CONNECTORS[c]).map((c) => CAPABILITY_CONNECTORS[c]);
  if (needs.length === 0) return { kind: "not_applicable" };
  if (health === null) return { kind: "unknown", reason: "No se pudo consultar el estado de las integraciones." };
  const used: string[] = [];
  for (const n of needs) {
    const list = opts.display ? n.requires : (n.gate ?? n.requires);
    for (const need of list) {
      const alts = typeof need === "string" ? [need] : need;
      const states = alts.map((p) => ({ p, c: health.find((h) => h.provider === p)?.connection ?? "not_checked" }));
      for (const p of alts) if (!used.includes(p)) used.push(p);
      if (states.some((x) => x.c === "connected")) continue;
      const worst = states.find((x) => x.c === "disconnected") ?? states.find((x) => x.c === "error") ?? states[0];
      return { kind: "not_ready", providers: used, reason: `Falta la conexión con ${alts.length === 1 ? (PROVIDER_LABEL[alts[0]] ?? n.name) : n.name}: ${REASON[worst.c] ?? "no está conectada"}.` };
    }
  }
  return { kind: "ready", providers: used };
}

/** `false` solo cuando se sabe que el servicio NO funciona; sin dato (o sin conector) no se contradice la licencia. */
export const serviceReady = (r: Readiness): boolean | null => (r.kind === "ready" ? true : r.kind === "not_ready" ? false : null);
