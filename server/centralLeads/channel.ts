/**
 * Canal firmado Core → plano de control para las oportunidades que capta la recepcionista de la empresa OPERADORA.
 *
 * Por qué existe: Reception AI (teléfono y chat) y la bandeja de WhatsApp guardan la solicitud en la tabla `leads` de la
 * empresa. El CRM central (Comercial → Leads) vive en el plano de control (`crm_leads`, `crm_lead_requests`) y el Core no
 * escribe en él. Igual que las solicitudes de Connect, se pide con una petición firmada (secreto compartido, tipo de token
 * propio, 60 s). Repetir un envío es inocuo: el alta es idempotente.
 *
 * Aislamiento: SOLO la empresa operadora. El Core ni siquiera lee las demás y el plano de control rechaza cualquier otra.
 */
import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

export const CENTRAL_LEADS_PATH = "/cp/v1/internal/central-leads";
export const DEFAULT_CENTRAL_LEADS_URL = `http://controlplane.railway.internal:4100${CENTRAL_LEADS_PATH}`;
const TYP = "es_central_lead";

/** Origen en la empresa (`leads.source`) → origen visible en el CRM central. Lo que no esté aquí no se envía. */
export const CAPTURE_ORIGINS = {
  recepcion_ia_voz: "Recepcionista IA · Teléfono",
  vapi_llamada: "Recepcionista IA · Teléfono",
  "Agente IA Vapi": "Recepcionista IA · Teléfono",
  recepcion_ia_chat: "Recepcionista IA · Chat web",
  whatsapp: "WhatsApp AI",
} as const;
export type CaptureSource = keyof typeof CAPTURE_ORIGINS;
export const CAPTURE_SOURCES = Object.keys(CAPTURE_ORIGINS) as CaptureSource[];
export const isCaptureOrigin = (v: string | null | undefined): boolean => !!v && (Object.values(CAPTURE_ORIGINS) as string[]).includes(v);

/** Empresa operadora: la única cuyas oportunidades van al CRM central. */
export function centralLeadsTenant(env: NodeJS.ProcessEnv = process.env): string {
  return (env.CENTRAL_LEADS_TENANT ?? env.ZADARMA_PARTNER_TENANT ?? "big-elephant").trim().toLowerCase();
}

export interface CapturedLead {
  tenantId: string;
  /** Id de la solicitud en la empresa: con la empresa, identifica la captura para no duplicarla nunca. */
  leadId: number;
  source: CaptureSource;
  name: string;
  email: string | null;
  phone: string | null;
  message: string | null;
  /** Referencia a la conversación original (Reception AI), si la hay. */
  conversation: string | null;
  capturedAt: number;
}

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

export async function signCapturedLead(secret: string, c: CapturedLead): Promise<string> {
  return new SignJWT({ typ: TYP, tid: c.tenantId, lid: c.leadId, src: c.source, nm: c.name, em: c.email, ph: c.phone, msg: c.message, cnv: c.conversation, at: c.capturedAt })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(crypto.randomBytes(12).toString("hex"))
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(new TextEncoder().encode(secret));
}

export async function verifyCapturedLead(token: string, secret: string): Promise<(CapturedLead & { jti: string; exp: number }) | null> {
  if (!secret || secret.length < 32 || !token || token.length > 16_384) return null;
  try {
    const { payload: p } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    // Un token de soporte, de cobro o de Connect NO vale aquí: tipo propio obligatorio
    if (p.typ !== TYP || typeof p.jti !== "string" || typeof p.exp !== "number") return null;
    if (typeof p.tid !== "string" || !p.tid || typeof p.lid !== "number" || !Number.isInteger(p.lid) || p.lid <= 0) return null;
    if (typeof p.src !== "string" || !(CAPTURE_SOURCES as string[]).includes(p.src)) return null;
    const name = text(p.nm, 200);
    if (!name || typeof p.at !== "number" || !Number.isFinite(p.at)) return null;
    return { tenantId: p.tid, leadId: p.lid, source: p.src as CaptureSource, name, email: text(p.em, 320), phone: text(p.ph, 40), message: text(p.msg, 3000), conversation: text(p.cnv, 200), capturedAt: p.at, jti: p.jti, exp: p.exp };
  } catch {
    return null;
  }
}

/** `delivered`: está en el CRM central. `rejected`: nunca se admitirá. `retry`: falló esta; sigue con las demás.
 *  `unavailable`: el plano de control no está disponible; se para el ciclo. */
export type DeliveryOutcome = "delivered" | "rejected" | "retry" | "unavailable";

export async function deliverCapturedLead(c: CapturedLead, o: { url?: string; secret?: string; fetchImpl?: typeof fetch }): Promise<DeliveryOutcome> {
  const secret = o.secret ?? "";
  if (secret.length < 32) return "unavailable";
  try {
    const token = await signCapturedLead(secret, c);
    const res = await (o.fetchImpl ?? fetch)(o.url ?? DEFAULT_CENTRAL_LEADS_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), signal: AbortSignal.timeout(10_000) });
    if (res.status === 200 || res.status === 201) return "delivered";
    if (res.status === 422) return "rejected";
    return res.status === 500 ? "retry" : "unavailable";
  } catch {
    return "unavailable";
  }
}
