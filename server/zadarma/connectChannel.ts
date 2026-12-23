/**
 * Canal firmado Core → plano de control del registro central de solicitudes de Elephant Connect (registro 0026).
 *
 * Por qué existe: «el cliente solicita Connect» ocurre en la base de CADA empresa y el Core no escribe en la de la empresa
 * operadora ni en el registro central. Igual que el índice de cuentas de telefonía (accountIndex.ts), el Core pide la
 * anotación al plano de control con una petición firmada (secreto compartido, tipo de token propio, 60 s, un solo uso).
 *
 * Dos operaciones:
 *  - `submit`: la empresa pide Connect. Idempotente: si ya hay una solicitud ABIERTA de esa empresa y servicio, no crea otra.
 *  - `sync`: la empresa operadora comunica lo que leyó del proveedor (solo hechos true/false/null, sin datos personales). El
 *    plano de control solo lo acepta de la empresa operadora (`by`), nunca de otra.
 *
 * Falla cerrado hacia fuera: si el plano de control no responde, la solicitud no se da por registrada.
 */
import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { API_FACT_KEYS, CONNECT_LOCALES, CONNECT_SERVICES, CONNECT_TENANT_RE, type ApiFacts, type ConnectLocale, type ConnectService, type ConnectStatus } from "../../shared/connectRequests";

export const CONNECT_REQUEST_PATH = "/cp/v1/internal/connect-requests";
export const DEFAULT_CONNECT_REQUEST_URL = `http://controlplane.railway.internal:4100${CONNECT_REQUEST_PATH}`;
const TYP = "es_connect_request";

export type ConnectChannelOp =
  | { op: "submit"; tid: string; service: ConnectService; locale: ConnectLocale; name: string | null; email: string | null }
  | { op: "sync"; tid: string; service: ConnectService; by: string; facts: ApiFacts };

export interface ConnectSubmitResult { id: number; status: ConnectStatus; created: boolean }

export interface ConnectRequestChannel {
  submit(i: { tenantId: string; service: ConnectService; locale: ConnectLocale; name: string | null; email: string | null }): Promise<ConnectSubmitResult>;
  /** Comunica lo leído del proveedor para una empresa cliente. Devuelve false si esa empresa no tiene solicitud abierta. */
  sync(i: { tenantId: string; service: ConnectService; by: string; facts: ApiFacts }): Promise<boolean>;
}

export class ConnectChannelUnavailable extends Error {
  constructor(message = "No se ha podido registrar la solicitud en este momento") {
    super(message);
    this.name = "ConnectChannelUnavailable";
  }
}

const cleanText = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export async function signConnectOp(secret: string, c: ConnectChannelOp): Promise<string> {
  const base = c.op === "submit"
    ? { typ: TYP, op: c.op, tid: c.tid, svc: c.service, loc: c.locale, nm: c.name, em: c.email }
    : { typ: TYP, op: c.op, tid: c.tid, svc: c.service, by: c.by, facts: c.facts };
  return new SignJWT(base).setProtectedHeader({ alg: "HS256" }).setJti(crypto.randomBytes(12).toString("hex")).setIssuedAt().setExpirationTime("60s").sign(new TextEncoder().encode(secret));
}

/** Hechos validados uno a uno: solo claves conocidas con true/false/null; lo demás se descarta. */
export function parseApiFacts(raw: unknown): ApiFacts | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: ApiFacts = {};
  for (const k of API_FACT_KEYS) {
    const v = (raw as Record<string, unknown>)[k];
    if (v === undefined) continue;
    if (v !== null && typeof v !== "boolean") return null;
    out[k] = v;
  }
  return out;
}

export type VerifiedConnectOp = (ConnectChannelOp) & { jti: string; exp: number };

export async function verifyConnectOp(token: string, secret: string): Promise<VerifiedConnectOp | null> {
  if (!secret || secret.length < 32 || !token || token.length > 4096) return null;
  try {
    const { payload: p } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    // Un token de soporte, de cobro, de accesos o de cuentas NO vale aquí: tipo propio obligatorio
    if (p.typ !== TYP || typeof p.jti !== "string" || typeof p.exp !== "number") return null;
    if (typeof p.tid !== "string" || !CONNECT_TENANT_RE.test(p.tid)) return null;
    if (typeof p.svc !== "string" || !(CONNECT_SERVICES as readonly string[]).includes(p.svc)) return null;
    const service = p.svc as ConnectService;
    if (p.op === "submit") {
      if (typeof p.loc !== "string" || !(CONNECT_LOCALES as readonly string[]).includes(p.loc)) return null;
      const email = cleanText(p.em, 255);
      return { op: "submit", tid: p.tid, service, locale: p.loc as ConnectLocale, name: cleanText(p.nm, 160), email: email && EMAIL_RE.test(email) ? email.toLowerCase() : null, jti: p.jti, exp: p.exp };
    }
    if (p.op === "sync") {
      const facts = parseApiFacts(p.facts);
      if (!facts || typeof p.by !== "string" || !CONNECT_TENANT_RE.test(p.by)) return null;
      return { op: "sync", tid: p.tid, service, by: p.by, facts, jti: p.jti, exp: p.exp };
    }
    return null;
  } catch {
    return null;
  }
}

/** Cliente del Core: pide la anotación al plano de control. Falla cerrado si no puede confirmarla. */
export function httpConnectRequestChannel(o: { url?: string; secret?: string; fetchImpl?: typeof fetch }): ConnectRequestChannel {
  const post = async (op: ConnectChannelOp): Promise<Response> => {
    const secret = o.secret ?? "";
    if (secret.length < 32) throw new ConnectChannelUnavailable();
    const token = await signConnectOp(secret, op);
    try {
      return await (o.fetchImpl ?? fetch)(o.url ?? DEFAULT_CONNECT_REQUEST_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }), signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new ConnectChannelUnavailable();
    }
  };
  return {
    async submit(i) {
      const res = await post({ op: "submit", tid: i.tenantId, service: i.service, locale: i.locale, name: i.name, email: i.email });
      if (res.status !== 200 && res.status !== 201) throw new ConnectChannelUnavailable();
      const b = (await res.json().catch(() => null)) as { id?: unknown; status?: unknown } | null;
      if (!b || typeof b.id !== "number" || typeof b.status !== "string") throw new ConnectChannelUnavailable();
      return { id: b.id, status: b.status as ConnectStatus, created: res.status === 201 };
    },
    async sync(i) {
      const res = await post({ op: "sync", tid: i.tenantId, service: i.service, by: i.by, facts: i.facts });
      if (res.status === 200) return true;
      if (res.status === 404) return false;
      throw new ConnectChannelUnavailable();
    },
  };
}

/** Mismo contrato en memoria: recorrido simulado y pruebas (no sale ninguna petición). */
export class MemoryConnectRequestChannel implements ConnectRequestChannel {
  readonly open = new Map<string, { id: number; status: ConnectStatus; facts: ApiFacts }>();
  private seq = 0;
  async submit(i: { tenantId: string; service: ConnectService }) {
    const k = `${i.tenantId}|${i.service}`;
    const cur = this.open.get(k);
    if (cur) return { id: cur.id, status: cur.status, created: false };
    const r = { id: ++this.seq, status: "requested" as ConnectStatus, facts: {} as ApiFacts };
    this.open.set(k, r);
    return { id: r.id, status: r.status, created: true };
  }
  async sync(i: { tenantId: string; service: ConnectService; facts: ApiFacts }) {
    const cur = this.open.get(`${i.tenantId}|${i.service}`);
    if (!cur) return false;
    cur.facts = { ...cur.facts, ...i.facts };
    return true;
  }
}
