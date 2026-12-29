/**
 * Revocación efectiva de las capacidades corporativas de una sesión abierta.
 *
 * La cookie `es_corp_caps` (firmada, hasta 30 días) fija lo QUE PUEDE llegar a hacer la sesión, pero no sabe si el permiso se
 * retiró después en el CRM. Aquí el servidor consulta al plano de control las capacidades VIGENTES de esa persona y la sesión
 * usa la INTERSECCIÓN (cookie ∩ vigentes): una revocación surte efecto en segundos, y nunca se concede nada que la cookie
 * no llevara. Lo no corporativo (sin cookie) no pasa por aquí.
 *
 * Disponibilidad (el plano de control caído no debe tumbar un panel legítimo ni abrir uno revocado):
 *  - respuesta reciente en caché (CORP_CAPS_TTL_MS, 15 s): se usa;
 *  - plano de control inaccesible: se usa la última respuesta conocida si no es más vieja que CORP_CAPS_STALE_MS (10 min);
 *  - sin respuesta conocida: solo se confía en la cookie si se emitió hace menos de CORP_CAPS_GRACE_MS (10 min, el pase se
 *    emite al entrar); pasado ese margen, sin capacidades (hay que volver a entrar desde Mi Big Elephant);
 *  - sin CP_COMMERCE_URL/TOKEN (despliegue sin plano de control): se mantiene el comportamiento anterior (solo la cookie).
 *
 * `verified`: el estado se comprobó (respuesta fresca del plano de control). Con la última respuesta conocida o con la cookie reciente
 * (plano de control caído) NO está verificado: lectura y edición siguen, pero publicar y administrar se DENIEGAN (fail-closed) hasta que
 * vuelva a poder comprobarse (ver `corporateStudioGate`).
 */
import { isCapability, type CorporateCapability } from "../../internalTenants/capabilities";

type Caps = ReadonlySet<CorporateCapability>;
interface Entry {
  caps: Caps;
  at: number;
}
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<Caps>>();
let warnedUnconfigured = false;

/** Estado de permisos no verificable (plano de control sin respuesta): las acciones sensibles se deniegan. */
export class CapabilityUnverifiableError extends Error {
  readonly appCode = "CORPORATE_CAPS_UNVERIFIABLE";
  constructor() {
    super("No se pueden comprobar tus permisos ahora mismo: publicar y administrar se reintentan cuando el servicio responda");
  }
}

export interface SessionCaps {
  caps: Caps;
  verified: boolean;
}

export type CapsFetch = (url: string, init: { method: string; headers: Record<string, string>; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

/** Solo para pruebas: olvida lo aprendido. */
export function resetCurrentCapsCache(): void {
  cache.clear();
  inflight.clear();
  warnedUnconfigured = false;
}

const int = (v: string | undefined, d: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) && n >= 0 ? n : d;
};

function endpoint(env: NodeJS.ProcessEnv): { base: string; token: string } | null {
  const base = (env.CP_COMMERCE_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.CP_COMMERCE_TOKEN ?? "").trim();
  if (!base || !token) return null;
  const privateNet = /^http:\/\/[a-z0-9-]+\.railway\.internal:\d+$/.test(base);
  const local = env.NODE_ENV !== "production" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base);
  if (!/^https:\/\//.test(base) && !privateNet && !local) return null; // misma regla que el cliente de compras
  return { base, token };
}

/** ¿Hay un plano de control utilizable (URL https/red privada + token)? Lo usa la vía de agentes para ser fail-closed sin él. */
export function controlPlaneConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return endpoint(env) !== null;
}

async function fetchCurrent(tenant: string, email: string, ep: { base: string; token: string }, fetchImpl: CapsFetch): Promise<Caps> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), int(process.env.CORP_CAPS_TIMEOUT_MS, 2500));
  try {
    const r = await fetchImpl(`${ep.base}/cp/v1/commerce/tenants/${encodeURIComponent(tenant)}/corporate-capabilities?email=${encodeURIComponent(email)}`, { method: "GET", headers: { authorization: `Bearer ${ep.token}` }, signal: ctrl.signal });
    // 404: la persona ya no existe o está desactivada en el plano de control, o la empresa dejó de ser interna → sin capacidades
    if (r.status === 404) return new Set();
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    const j = (await r.json()) as { capabilities?: unknown };
    if (!Array.isArray(j.capabilities)) throw new Error("respuesta no válida");
    return new Set(j.capabilities.filter(isCapability));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Capacidades que la sesión puede ejercer ahora: las de su cookie recortadas a las vigentes.
 * `issuedAtMs`: momento en que se emitió la cookie (para el margen de disponibilidad).
 */
export async function effectiveSessionCaps(o: { tenant: string; email: string; cookieCaps: Caps; issuedAtMs: number; env?: NodeJS.ProcessEnv; now?: () => number; fetchImpl?: CapsFetch }): Promise<SessionCaps> {
  const env = o.env ?? process.env;
  const now = (o.now ?? Date.now)();
  const ep = endpoint(env);
  if (!ep) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.warn("[corporate] sin CP_COMMERCE_URL/TOKEN: las capacidades de la sesión no se contrastan con el plano de control");
    }
    return { caps: o.cookieCaps, verified: true };
  }
  const key = `${o.tenant}|${o.email.toLowerCase()}`;
  const known = cache.get(key);
  let current: Caps;
  let verified = true;
  if (known && now - known.at < int(env.CORP_CAPS_TTL_MS, 15_000)) current = known.caps;
  else {
    try {
      let p = inflight.get(key);
      if (!p) {
        p = fetchCurrent(o.tenant, o.email.trim().toLowerCase(), ep, o.fetchImpl ?? (fetch as unknown as CapsFetch)).finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      current = await p;
      cache.set(key, { caps: current, at: now });
    } catch {
      verified = false;
      if (known && now - known.at <= int(env.CORP_CAPS_STALE_MS, 600_000)) current = known.caps;
      else if (now - o.issuedAtMs <= int(env.CORP_CAPS_GRACE_MS, 600_000)) return { caps: o.cookieCaps, verified };
      else return { caps: new Set(), verified };
    }
  }
  return { caps: new Set(Array.from(o.cookieCaps).filter((c) => current.has(c))), verified };
}
