/**
 * voiceCallLink.ts — vínculo entre la conversación de Elea (Vapi) y la llamada comercial que guarda Elephant Phone.
 *
 * Regla de Dirección (25/12): UNA llamada comercial se cuenta una sola vez; Phone guarda la llamada y Voice le adjunta el resultado
 * de IA, sin historial paralelo. La vinculación AUTOMÁTICA solo se hace con un identificador inequívoco:
 *   1. identificador de llamada de la centralita (`pbx_call_id`) propagado por el proveedor (cabecera SIP o metadatos), comprobado
 *      además contra las llamadas de ESTA empresa (aislamiento entre empresas);
 *   2. (manual) una persona confirma la conciliación.
 * El número del llamante y la proximidad horaria son EVIDENCIA AUXILIAR: se guardan como candidatas, nunca vinculan solas.
 * Sin identificador inequívoco la conversación queda «pendiente de conciliación» (o «ambigua» si hay varias candidatas).
 * Una llamada comercial solo puede tener una conversación vinculada.
 */

export type LinkState = "not_applicable" | "pending" | "ambiguous" | "linked";
export type LinkMethod = "pbx_call_id" | "manual" | "inferred";
export type CallOrigin = "web" | "phone" | "unknown";

/** Ventana de la evidencia auxiliar (no vinculante). */
export const CANDIDATE_WINDOW_SECONDS = 120;
export const MAX_CANDIDATES = 5;

export interface Candidate { pbxCallId: string; startedAt: string | null; from: string | null }
export interface LinkEvidence { reason: string; pbxCallId?: string; candidates?: Candidate[]; /** Una persona ya revisó esta llamada sin atención efectiva. */ handled?: { at: string; by: number } }

/** La revisión de una persona sobrevive a los recálculos del vínculo (avisos repetidos, conciliación). */
export function keepHandled(prev: unknown, next: LinkEvidence | null): LinkEvidence | null {
  const handled = (prev as LinkEvidence | null | undefined)?.handled;
  return handled ? { ...(next ?? { reason: "reviewed" }), handled } : next;
}
export interface LinkResult { state: LinkState; method: LinkMethod | null; pbxCallId: string | null; evidence: LinkEvidence | null }

/** Acceso de SOLO LECTURA a las llamadas comerciales de la empresa (las guarda Elephant Phone). */
export interface CommercialCallLookup {
  exists(pbxCallId: string): Promise<boolean>;
  candidates(i: { number: string; around: Date; windowSeconds: number }): Promise<Candidate[]>;
}

const PBX_KEY = /^(x[-_]?)?(pbx|zadarma)[-_]?call[-_]?id$/i;
const PBX_VALUE = /^[A-Za-z0-9._-]{6,64}$/;

/** Una prueba desde el navegador es `webCall`; las del teléfono llegan como llamada de entrada/salida por SIP. */
export function callOrigin(payload: any): CallOrigin {
  const msg = payload?.message ?? payload ?? {};
  const call = msg.call ?? payload?.call ?? {};
  const t = String(call.type ?? "").toLowerCase();
  if (t === "webcall") return "web";
  if (t.includes("phonecall") || t === "inboundphonecall" || t === "outboundphonecall") return "phone";
  return "unknown";
}

/** Busca, solo en rutas con significado de «metadatos de correlación», un identificador de la centralita. Determinista o nada. */
export function extractPbxCallId(payload: any): string | null {
  const msg = payload?.message ?? payload ?? {};
  const call = msg.call ?? payload?.call ?? {};
  const roots: unknown[] = [call.metadata, msg.metadata, call.phoneCallProviderDetails, call.transport, call.sip, call.sipHeaders, msg.sipHeaders, call.customer?.metadata];
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number): string | null => {
    if (!v || typeof v !== "object" || depth > 4 || seen.has(v)) return null;
    seen.add(v);
    if (Array.isArray(v)) {
      for (const it of v) { const r = walk(it, depth + 1); if (r) return r; }
      return null;
    }
    const o = v as Record<string, unknown>;
    // Forma de lista de cabeceras: { name: "X-Pbx-Call-Id", value: "..." }
    if (typeof o.name === "string" && PBX_KEY.test(o.name) && typeof o.value === "string" && PBX_VALUE.test(o.value)) return o.value;
    for (const [k, val] of Object.entries(o)) {
      if (PBX_KEY.test(k) && typeof val === "string" && PBX_VALUE.test(val)) return val;
      const r = walk(val, depth + 1);
      if (r) return r;
    }
    return null;
  };
  for (const r of roots) { const x = walk(r, 0); if (x) return x; }
  return null;
}

/**
 * Decide el estado del vínculo. Nunca vincula por número/hora. `lookup` ausente = no se puede comprobar contra Phone.
 * `takenBy` indica si ese identificador ya está vinculado a OTRA conversación (la llamada comercial cuenta una sola vez).
 */
export async function resolveLink(i: {
  origin: CallOrigin;
  pbxCallId: string | null;
  number: string | null;
  startedAt: Date | null;
  lookup: CommercialCallLookup | null;
  takenByOther?: (pbxCallId: string) => Promise<boolean>;
}): Promise<LinkResult> {
  if (i.origin === "web") return { state: "not_applicable", method: null, pbxCallId: null, evidence: { reason: "web_test" } };
  if (i.pbxCallId) {
    if (i.takenByOther && await i.takenByOther(i.pbxCallId).catch(() => false)) {
      return { state: "ambiguous", method: null, pbxCallId: i.pbxCallId, evidence: { reason: "pbx_call_already_linked", pbxCallId: i.pbxCallId } };
    }
    if (!i.lookup) return { state: "pending", method: null, pbxCallId: i.pbxCallId, evidence: { reason: "phone_not_checked", pbxCallId: i.pbxCallId } };
    const found = await i.lookup.exists(i.pbxCallId).catch(() => false);
    // El aviso de la centralita puede llegar después que el de Vapi (eventos desordenados): se reintenta al conciliar.
    if (!found) return { state: "pending", method: null, pbxCallId: i.pbxCallId, evidence: { reason: "pbx_call_not_seen", pbxCallId: i.pbxCallId } };
    return { state: "linked", method: "pbx_call_id", pbxCallId: i.pbxCallId, evidence: null };
  }
  // Sin identificador inequívoco: solo evidencia auxiliar para que una persona concilie.
  let candidates: Candidate[] = [];
  if (i.lookup && i.number && i.startedAt && !Number.isNaN(i.startedAt.getTime())) {
    candidates = (await i.lookup.candidates({ number: i.number, around: i.startedAt, windowSeconds: CANDIDATE_WINDOW_SECONDS }).catch(() => [])).slice(0, MAX_CANDIDATES);
  }
  if (candidates.length > 1) return { state: "ambiguous", method: null, pbxCallId: null, evidence: { reason: "several_candidates", candidates } };
  return { state: "pending", method: null, pbxCallId: null, evidence: { reason: candidates.length === 1 ? "one_candidate_unconfirmed" : "no_identifier", ...(candidates.length ? { candidates } : {}) } };
}

export class LinkError extends Error {
  constructor(readonly code: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST", message: string) { super(message); }
}

/** Reglas de la confirmación MANUAL (la única vía además del identificador inequívoco). */
export function assertManualLink(i: { call: { linkState: string } | null; pbxCallId: string; exists: boolean; takenByOther: boolean }): void {
  if (!i.call) throw new LinkError("NOT_FOUND", "La conversación no existe.");
  if (!PBX_VALUE.test(i.pbxCallId)) throw new LinkError("BAD_REQUEST", "Identificador de llamada no válido.");
  if (i.call.linkState === "not_applicable") throw new LinkError("BAD_REQUEST", "Una prueba desde el navegador no pertenece a ninguna llamada telefónica.");
  if (!i.exists) throw new LinkError("NOT_FOUND", "Esa llamada no existe en el historial telefónico de esta empresa.");
  if (i.takenByOther) throw new LinkError("CONFLICT", "Esa llamada ya tiene otra conversación de Elea vinculada: una llamada cuenta una sola vez.");
}
