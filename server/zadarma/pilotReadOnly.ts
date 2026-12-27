/**
 * Piloto real, fase 1: SOLO LECTURA contra la API oficial de Zadarma.
 *
 * Dos garantías independientes del resto del conector:
 *  1. Lista explícita de operaciones permitidas (método + ruta exacta). Todo lo demás se rechaza ANTES de firmar o enviar nada,
 *     aunque sea un GET: varios GET de Zadarma tienen efecto (llamar, devolver contraseñas, generar claves, descargar grabaciones).
 *  2. El ejecutor (`runPilotReadOnly`) nunca escribe claves en ninguna salida: toda cadena que va a un informe o a la consola
 *     pasa por `redact`, y de las respuestas solo se conserva su FORMA (nombres de campo y tipos), no los datos.
 *
 * No toca la base de datos, la bóveda ni ninguna empresa. Las claves llegan por el entorno del proceso (ver scripts/zadarma/pilot-readonly.ts).
 */
import { ZADARMA_BASE_URL, HttpZadarmaClient, ZadarmaError, type ZadarmaFetch } from "./client";
import { ProviderGuard, type ProviderLimits } from "./protection";

/** Rutas permitidas, exactas y con la barra final con la que se firman. */
export const PILOT_READ_ALLOWLIST: readonly string[] = [
  // Cuenta
  "/v1/info/balance/",
  "/v1/info/timezone/",
  "/v1/info/price/",
  "/v1/info/lists/currencies/",
  "/v1/info/lists/languages/",
  "/v1/info/lists/tariffs/",
  "/v1/tariff/",
  // Catálogo y numeración propia (sin /available/: no se consultan números concretos)
  "/v1/direct_numbers/countries/",
  "/v1/direct_numbers/country/",
  "/v1/direct_numbers/",
  // SIP y centralita (solo estado y configuración)
  "/v1/sip/",
  "/v1/pbx/internal/",
  "/v1/pbx/callinfo/",
  "/v1/pbx/webhooks/",
  "/v1/pbx/ivr/",
  // Estadísticas
  "/v1/statistics/",
  "/v1/statistics/pbx/",
  // Distribuidor: solo consultas
  "/v1/reseller/account/info/",
  "/v1/reseller/users/list/",
];

/** Lo que NUNCA se permite aunque alguien lo añadiera por error a la lista (defensa en profundidad). */
const NEVER = [/\/password\/?$/, /\/api_key\/?$/, /\/get_key\/?$/, /\/request\//, /\/record\//, /\/send\/?$/, /\/order\/?$/, /\/topup\/?$/, /\/create\/?$/, /\/registration\//];

export class PilotBlockedError extends Error {
  constructor(readonly method: string, readonly path: string) {
    super(`Operación no permitida en el piloto de solo lectura: ${method} ${path}`);
    this.name = "PilotBlockedError";
  }
}

/**
 * Rutas de lectura por extensión, con patrón estricto (id numérico de 1 a 6 cifras, solo status o info; sin subrutas).
 * Verificado en la documentación oficial vigente de Zadarma (GET sin parámetros, sin efectos):
 *  - /v1/pbx/internal/{id}/status/ -> is_online
 *  - /v1/pbx/internal/{id}/info/   -> caller_id, record_store, record_email, etc.
 * D: no verificable en solo lectura -> CallerID por /v1/sip/callerid/ (solo documentado PUT) y ajustes de grabación
 * por /v1/pbx/internal/recording/ (solo documentado PUT). Solo se leen los campos caller_id y record_* de info.
 */
export const PILOT_EXTENSION_READ_PATTERN = /^\/v1\/pbx\/internal\/\d{1,6}\/(status|info)\/$/;

export function isPilotAllowed(method: string, path: string): boolean {
  if (method.toUpperCase() !== "GET") return false;
  if (NEVER.some((r) => r.test(path))) return false;
  return PILOT_READ_ALLOWLIST.includes(path) || PILOT_EXTENSION_READ_PATTERN.test(path);
}

export function assertPilotReadOnly(method: string, path: string): void {
  if (!isPilotAllowed(method, path)) throw new PilotBlockedError(method.toUpperCase(), path);
}

/**
 * Envuelve el transporte: comprueba método, destino y ruta antes de enviar. Solo se habla con api.zadarma.com por HTTPS
 * (o con la base indicada en las pruebas) y la ruta no puede traer subrutas, parámetros ocultos ni codificaciones.
 */
export function readOnlyFetch(inner: ZadarmaFetch, base: string = ZADARMA_BASE_URL): ZadarmaFetch {
  const origin = new URL(base).origin;
  return async (url, init) => {
    const u = new URL(url);
    if (u.origin !== origin || u.username || u.password || u.hash) throw new PilotBlockedError(init.method, `${u.origin}${u.pathname}`);
    if (init.body !== undefined) throw new PilotBlockedError(init.method, u.pathname);
    assertPilotReadOnly(init.method, u.pathname);
    if (u.search && PILOT_EXTENSION_READ_PATTERN.test(u.pathname)) throw new PilotBlockedError(init.method, u.pathname);
    return inner(url, init);
  };
}

// ── Informe sin datos sensibles ─────────────────────────────────────────────────

/** Sustituye las claves (y cualquier fragmento largo de ellas) por «[oculto]». */
export function makeRedactor(secrets: string[]): (s: string) => string {
  const list = secrets.filter((s) => s.length >= 4);
  return (s) => {
    let out = s;
    for (const v of list) out = out.split(v).join("[oculto]");
    return out
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[correo]")
      .replace(/\+?\d[\d ()-]{7,}\d/g, (m) => (m.replace(/\D/g, "").length >= 8 ? "[número]" : m));
  };
}

export type Shape = string | { [k: string]: Shape } | Shape[];
/** Forma de una respuesta: claves y tipos, nunca valores. Las listas se resumen con el primer elemento y su tamaño. */
export function shapeOf(v: unknown, depth = 0): Shape {
  if (v === null) return "null";
  if (Array.isArray(v)) return depth > 4 ? "array" : [`n=${v.length}`, ...(v.length ? [shapeOf(v[0], depth + 1)] : [])];
  if (typeof v === "object") {
    if (depth > 4) return "object";
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shapeOf(x, depth + 1)]));
  }
  return typeof v;
}

export interface CheckResult {
  id: string;
  title: string;
  method: "GET";
  path: string;
  outcome: "ok" | "rechazada" | "error" | "bloqueada";
  detail: string;
  shape?: Shape;
  /** Valores que se pueden comparar con el panel sin ser sensibles (saldo, moneda, nombre de tarifa, recuentos). */
  facts?: Record<string, string | number | boolean | null>;
}

export interface PilotRunOptions {
  key: string;
  secret: string;
  fetch: ZadarmaFetch;
  baseUrl?: string;
  limits: ProviderLimits;
  sleep?: (ms: number) => Promise<void>;
}

/** Campos cuyo nombre sugiere un identificador de cuenta: se anotan por nombre y tipo, nunca por valor. */
export const looksLikeAccountId = (name: string) => /(^|_)(id|user|account|login|uid|owner|pbx|client)(_|$|id)/i.test(name);

function collectIdFields(v: unknown, path: string, out: Set<string>, depth = 0) {
  if (depth > 4 || v === null || typeof v !== "object") return;
  if (Array.isArray(v)) return v.slice(0, 1).forEach((x) => collectIdFields(x, `${path}[]`, out, depth + 1));
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (looksLikeAccountId(k) && x !== null && typeof x !== "object") out.add(`${path}.${k}`);
    collectIdFields(x, `${path}.${k}`, out, depth + 1);
  }
}

const nonEmpty = (v: unknown): boolean => v !== null && v !== undefined && String(v).trim() !== "" && v !== false && v !== 0 && String(v) !== "0";
const asBool = (v: unknown): boolean | null => (v === undefined || v === null ? null : v === true || v === 1 || v === "1" || String(v).toLowerCase() === "true");
/** Un campo cuenta como «configurado» si tiene valor no vacío; nunca se devuelve el valor. */
function configuredFacts(r: any): CheckResult["facts"] {
  const out: Record<string, boolean> = {};
  if (r && typeof r === "object") for (const [k, v] of Object.entries(r)) if (k !== "status" && k !== "message" && typeof v !== "object") out[`${k.replace(/[^a-z0-9_]/gi, "_").slice(0, 40)}_configurado`] = nonEmpty(v);
  return out;
}

export interface PilotReport {
  startedAt: string;
  results: CheckResult[];
  /** Campos que podrían identificar la cuenta, como «ruta.campo». Sin valores. */
  idCandidates: string[];
  requestsSent: number;
}

export async function runPilotReadOnly(o: PilotRunOptions): Promise<PilotReport> {
  const redact = makeRedactor([o.key, o.secret]);
  let sent = 0;
  const counting: ZadarmaFetch = async (url, init) => { sent++; return o.fetch(url, init); };
  const client = new HttpZadarmaClient({
    credentials: { userKey: o.key, userSecret: o.secret },
    baseUrl: o.baseUrl,
    fetch: readOnlyFetch(counting, o.baseUrl),
    guard: new ProviderGuard({ limits: o.limits, sleep: o.sleep, backoffMs: [] }),
  });
  const ids = new Set<string>();
  const results: CheckResult[] = [];
  let currency = "EUR";

  async function check(id: string, title: string, path: string, params: Record<string, string | number> = {}, facts?: (r: any) => CheckResult["facts"]) {
    const base = { id, title, method: "GET" as const, path };
    try {
      assertPilotReadOnly("GET", path);
      const r = await client.call("GET", path, params, { user: false });
      collectIdFields(r, path, ids);
      results.push({ ...base, outcome: "ok", detail: "Respuesta recibida", shape: shapeOf(r), facts: facts?.(r) });
      return r;
    } catch (e) {
      if (e instanceof PilotBlockedError) results.push({ ...base, outcome: "bloqueada", detail: e.message });
      else if (e instanceof ZadarmaError) {
        const rejected = e.kind === "not_distributor" || e.kind === "auth" || e.kind === "bad_request";
        results.push({ ...base, outcome: rejected ? "rechazada" : "error", detail: redact(`${e.kind}: ${e.providerMessage ?? e.message}`) });
      } else results.push({ ...base, outcome: "error", detail: redact(e instanceof Error ? e.message : "error desconocido") });
      return null;
    }
  }

  const bal = await check("auth-saldo", "Autenticación y saldo", "/v1/info/balance/", {}, (r) => ({ saldo: Number(r.balance), moneda: String(r.currency) }));
  if (bal?.currency) currency = String(bal.currency);
  await check("zona", "Zona horaria de la cuenta", "/v1/info/timezone/", {}, (r) => ({ zona: String(r.timezone ?? "") }));
  await check("tarifa", "Tarifa contratada", "/v1/tariff/", {}, (r) => ({ nombre: String(r.info?.tariff_name ?? ""), activa: r.info?.is_active ?? null, cuota: r.info?.cost ?? null, moneda: String(r.info?.currency ?? "") }));
  await check("catalogo-tarifas", "Catálogo de tarifas", "/v1/info/lists/tariffs/", { currency }, (r) => ({ tarifas: (r.tariffs ?? []).length, paquetes: (r.package_tariffs ?? []).length }));
  await check("precio", "Precio por minuto hacia un prefijo (sin llamar)", "/v1/info/price/", { number: "34910000000" });
  await check("paises", "Catálogo de numeración: países", "/v1/direct_numbers/countries/", {}, (r) => ({ paises: (r.info ?? []).length }));
  await check("destinos-es", "Catálogo de numeración: destinos de España (solo lectura)", "/v1/direct_numbers/country/", { country: "ES" }, (r) => ({ destinos: (r.info ?? []).length }));
  await check("numeros", "Numeración asociada a la cuenta", "/v1/direct_numbers/", {}, (r) => ({ numeros: (r.info ?? []).length }));
  await check("sip", "Extensiones SIP", "/v1/sip/", {}, (r) => ({ sips: (r.sips ?? []).length, restantes: r.left ?? null }));
  await check("centralita", "Centralita: extensiones", "/v1/pbx/internal/", {}, (r) => ({ extensiones: (r.numbers ?? []).length }));
  await check("centralita-aviso", "Centralita: configuración de avisos", "/v1/pbx/callinfo/", {}, configuredFacts);
  await check("centralita-hooks", "Centralita: configuración de webhooks", "/v1/pbx/webhooks/", {}, configuredFacts);
  await check("extension-100-estado", "Extensión 100: estado de conexión", "/v1/pbx/internal/100/status/", {}, (r) => ({ online: asBool(r.is_online) }));
  await check("extension-100-ajustes", "Extensión 100: CallerID y grabación (solo lectura)", "/v1/pbx/internal/100/info/", {}, (r) => ({ callerid_configurado: nonEmpty(r.caller_id), grabacion_activa: asBool(r.record_store), grabacion_correo_configurado: nonEmpty(r.record_email) }));
  await check("centralita-ivr", "Centralita: menús", "/v1/pbx/ivr/");
  const now = new Date();
  const week = new Date(now.getTime() - 7 * 86_400_000);
  const range = { start: `${week.toISOString().slice(0, 10)} 00:00:00`, end: `${now.toISOString().slice(0, 10)} 23:59:59`, limit: 5 };
  await check("estadisticas", "Estadísticas generales (7 días)", "/v1/statistics/", range, (r) => ({ filas: (r.stats ?? []).length }));
  await check("estadisticas-pbx", "Estadísticas de centralita (7 días)", "/v1/statistics/pbx/", { ...range, version: 2 }, (r) => ({ filas: (r.stats ?? []).length }));
  await check("reseller-cuenta", "Distribuidor: información de la cuenta", "/v1/reseller/account/info/");
  await check("reseller-usuarios", "Distribuidor: lista de clientes", "/v1/reseller/users/list/", { page: 1 });

  // Comprobación de que el bloqueo funciona de verdad: una operación con efecto debe rechazarse SIN enviarse.
  const before = sent;
  const blocked = await check("bloqueo-prueba", "Control: una operación con efecto debe quedar bloqueada", "/v1/request/callback/", { from: "100", to: "100" });
  const control = results[results.length - 1]!;
  if (blocked !== null || control.outcome !== "bloqueada" || sent !== before) control.outcome = "error", control.detail = "FALLO DEL CONTROL: la operación no se bloqueó";

  return { startedAt: new Date().toISOString(), results, idCandidates: Array.from(ids).sort(), requestsSent: sent };
}
