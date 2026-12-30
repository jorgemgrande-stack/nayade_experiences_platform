/**
 * Elephant Studio ES-048: captura de una URL pública de referencia para «Comparar con referencia».
 *
 * ESTADO: APAGADA A NIVEL DE SERVIDOR. Sigue apagada hasta autorización expresa de Dirección. Interruptor
 * `STUDIO_REF_CAPTURE_SERVER_ENABLED` (solo "1" o "true" la enciende; sin definir = apagada). Apagada, ni `captureReference` abre
 * el navegador ni se puede guardar una lista de dominios, aunque haya dominios en `studio_ref_capture_hosts`.
 *
 * Esta función abre SIEMPRE la página como externa (aunque el dominio sea de la empresa). Las capturas de la web propia y la
 * comprobación de cookies van por otro camino (`studioAgentCapture.ts`, `cookieAudit/`) y no dependen de este interruptor.
 *
 * Protecciones (deniega ante la duda):
 *  - Solo dominios autorizados por la empresa (`system_settings.studio_ref_capture_hosts`, vacía = apagada) y sus subdominios.
 *    Solo https en el puerto 443, sin usuario ni contraseña, sin nombres internos.
 *  - Todo el tráfico del navegador pasa por un proxy local propio de la captura (`studioRefProxy.ts`) que valida destino y puerto,
 *    resuelve, rechaza direcciones no públicas, conecta a la dirección validada y limita túneles y bytes. El navegador no tiene
 *    otra salida: sin excepciones para la máquina local, sin resolución DNS propia, sin QUIC ni UDP fuera del proxy.
 *  - Navegador aislado (`launchIsolatedBrowser`): con sandbox de Chromium o no arranca, sin variables de la aplicación, sin
 *    cookies ni sesión, perfil desechable, sin descargas ni diálogos.
 *  - Una sola ventana: las demás se cierran. En los documentos de la página se anulan workers, registro de service workers,
 *    conexiones persistentes y reglas de especulación escritas en el documento (no las que lleguen por cabecera HTTP). La
 *    barrera de red es el proxy, no estos bloqueos.
 *  - La medición se hace aislada de los guiones de la página, con cada valor recortado.
 *  - En la página: solo GET https:443; la navegación principal no sale de su dominio (máximo 3 redirecciones).
 *  - Una captura a la vez en el proceso, 20 intentos al día por empresa, 25 s en total (el turno sigue ocupado hasta que termine el arranque),
 *    300 peticiones, 12 000 px y 8 MB de imagen.
 *  - La imagen no se guarda. Se registra empresa, dominio (sin ruta), resultado, duración y contadores; nunca la URL completa.
 */
import type { Browser, Dialog, HTTPRequest, Page, Target } from "puppeteer-core";
import { normalizeFeedUrl } from "./hotelIcal";
import { resolvePublicTarget, systemResolver, type ResolvedAddress, type Resolver } from "./hotelIcalFetch";
import { PAGE_BLOCK_SCRIPT, evaluateIsolated, ipv4First, isolationArgs } from "./guardedBrowser";
export { isolationArgs };
import { startRefProxy, type Connector, type ProxyLimits, type RefProxy } from "./studioRefProxy";
import { COMPUTED_KEYS, REF_ELEMENTS_MAX, normalizeRefElements, type RefElement } from "../shared/studio/refAnalysis";

export const CAPTURE_SETTING_KEY = "studio_ref_capture_hosts";
export const CAPTURE_LIMITS = { timeoutMs: 25_000, settleMs: 1_500, maxHeight: 12_000, maxBytes: 8 * 1024 * 1024, perDay: 20, redirects: 3, requests: 300, widthMin: 320, widthMax: 2560, hostsMax: 20 } as const;

export const CAPTURE_SERVER_ENV = "STUDIO_REF_CAPTURE_SERVER_ENABLED";
/** Interruptor de servidor: apagado salvo valor explícito "1" o "true". */
export function captureServerEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env[CAPTURE_SERVER_ENV] ?? "").trim().toLowerCase();
  return v === "1" || v === "true";
}
export const CAPTURE_DISABLED_MESSAGE = "disabled_by_server: la captura de páginas externas está desactivada por el servidor.";

export class CaptureError extends Error {
  constructor(message: string, readonly code: "forbidden" | "bad_request" | "busy" | "quota" | "failed" = "bad_request") {
    super(message);
    this.name = "CaptureError";
  }
}

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Lista de hosts autorizados saneada: solo nombres de dominio (sin esquema, ruta ni puerto), sin repetidos. */
export function parseHosts(raw: string | null | undefined): string[] {
  const out: string[] = [];
  for (const part of String(raw ?? "").split(/[\s,;]+/)) {
    const h = part.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\*\./, "");
    if (HOST_RE.test(h) && out.indexOf(h) < 0) out.push(h);
    if (out.length >= CAPTURE_LIMITS.hostsMax) break;
  }
  return out;
}

/** ¿Está el host autorizado? Igual a uno de la lista o subdominio suyo. */
export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowed.some((a) => h === a || h.endsWith(`.${a}`));
}

// ─── Turnos y cuota ──────────────────────────────────────────────────────────

let busy = false;
const usage = new Map<string, { day: string; n: number }>();
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);

function takeTurn(tenant: string, now: number): void {
  const u = usage.get(tenant);
  const day = dayOf(now);
  if (u && u.day === day && u.n >= CAPTURE_LIMITS.perDay) throw new CaptureError(`Has llegado al máximo de ${CAPTURE_LIMITS.perDay} capturas al día. Inténtalo mañana.`, "quota");
  if (busy) throw new CaptureError("Hay otra captura en marcha. Inténtalo en unos segundos.", "busy");
  busy = true;
  usage.set(tenant, { day, n: u && u.day === day ? u.n + 1 : 1 });
}
/** Solo para pruebas. */
export function resetCaptureState(): void { busy = false; usage.clear(); }

// ─── Captura ─────────────────────────────────────────────────────────────────

export interface CaptureDeps {
  allowed: readonly string[];
  launch: (args: string[]) => Promise<Browser>;
  resolve?: Resolver;
  tenant?: string;
  now?: () => number;
  /** Espera tras cargar antes de medir (por defecto 1,5 s); solo se cambia en pruebas */
  settleMs?: number;
  /** Solo pruebas: fuerza el interruptor de servidor (por defecto, la variable de entorno). */
  serverEnabled?: boolean;
  /** Solo pruebas: plazo total, conexión de salida y límites del proxy */
  timeoutMs?: number;
  connect?: Connector;
  proxyLimits?: Partial<ProxyLimits>;
}
export interface CaptureResult { png: Buffer; width: number; height: number; truncated: boolean; host: string; elements: RefElement[] }

/** Medición del documento (se evalúa aislada de la página): cada valor y etiqueta salen ya recortados. */
const MEASURE = `(keys, max) => {
  const out = [];
  for (const el of Array.from(document.body.querySelectorAll("*"))) {
    if (out.length >= max) break;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const style = {};
    for (const k of keys) style[k] = String(cs[k] ?? "").slice(0, 200);
    out.push({ tag: String(el.tagName).slice(0, 32), x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height, style });
  }
  return { height: Number(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)) || 0, elements: out };
}`;

const PAUSE_CSS = "*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}";

export async function captureReference(rawUrl: string, widthRaw: number, deps: CaptureDeps): Promise<CaptureResult> {
  // Antes de nada: sin resolver DNS ni abrir el navegador.
  if (!(deps.serverEnabled ?? captureServerEnabled())) throw new CaptureError(CAPTURE_DISABLED_MESSAGE, "forbidden");
  const now = deps.now ?? Date.now;
  const resolve = ipv4First(deps.resolve ?? systemResolver);
  if (!rawUrl.trim()) throw new CaptureError("Escribe la dirección de la página que quieres capturar.");
  const norm = normalizeFeedUrl(rawUrl);
  if (!norm.ok) throw new CaptureError(norm.error);
  const url = new URL(norm.url);
  if (url.port && url.port !== "443") throw new CaptureError("Solo se admite el puerto 443 (https).");
  if (!deps.allowed.length) throw new CaptureError("La captura de páginas externas está apagada. Un administrador debe autorizar antes los dominios permitidos.", "forbidden");
  if (!hostAllowed(url.hostname, deps.allowed)) throw new CaptureError("Ese dominio no está en la lista de dominios autorizados para capturar.", "forbidden");
  const width = Math.round(Number(widthRaw));
  if (!Number.isFinite(width) || width < CAPTURE_LIMITS.widthMin || width > CAPTURE_LIMITS.widthMax) throw new CaptureError(`El ancho debe estar entre ${CAPTURE_LIMITS.widthMin} y ${CAPTURE_LIMITS.widthMax} px.`);

  const tenant = deps.tenant ?? "single";
  const started = now();
  takeTurn(tenant, started);
  const host = url.hostname.toLowerCase();
  const totalMs = deps.timeoutMs ?? CAPTURE_LIMITS.timeoutMs;
  let browser: Browser | null = null;
  let proxy: RefProxy | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let expired = false;
  let launching: Promise<Browser> | null = null;
  let requests = 0;

  const run = async (): Promise<Omit<CaptureResult, "host">> => {
    let pinned: ResolvedAddress;
    try {
      pinned = await resolvePublicTarget(url, resolve);
    } catch (e) {
      throw new CaptureError(e instanceof Error ? e.message : "No se puede resolver ese servidor.");
    }
    if (expired) throw new CaptureError("La captura ha tardado demasiado.", "failed");
    const p = await startRefProxy({ resolve, pinned: { [host]: pinned }, connect: deps.connect, limits: deps.proxyLimits });
    if (expired) { await p.close(); throw new CaptureError("La captura ha tardado demasiado.", "failed"); }
    proxy = p;
    launching = deps.launch(isolationArgs(p.port));
    const b = await launching;
    // Si el plazo venció mientras arrancaba, lo cierra la limpieza pendiente
    if (expired) throw new CaptureError("La captura ha tardado demasiado.", "failed");
    browser = b;
    const context = await b.createBrowserContext({ downloadBehavior: { policy: "deny" } });
    const page = await context.newPage();
    b.on("targetcreated", (t: Target) => {
      if (t.type() !== "page") return;
      void t.page().then((other) => (other && other !== page ? other.close() : undefined)).catch(() => {});
    });
    page.on("dialog", (d: Dialog) => void d.dismiss().catch(() => {}));
    await page.evaluateOnNewDocument(PAGE_BLOCK_SCRIPT);
    await guard(page, host, () => ++requests <= CAPTURE_LIMITS.requests);
    await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
    await page.goto(url.toString(), { waitUntil: "load", timeout: Math.max(1, totalMs - 3_000) });
    await new Promise((r) => setTimeout(r, deps.settleMs ?? CAPTURE_LIMITS.settleMs));
    await page.addStyleTag({ content: PAUSE_CSS });
    const info = await evaluateIsolated<{ height: number; elements: Array<Record<string, unknown>> }>(page, `(${MEASURE})(${JSON.stringify(Array.from(COMPUTED_KEYS))}, ${REF_ELEMENTS_MAX})`);
    const height = Math.max(1, Math.min(CAPTURE_LIMITS.maxHeight, Math.ceil(info.height)));
    const shot = await page.screenshot({ type: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height } });
    const png = Buffer.from(shot);
    if (png.length > CAPTURE_LIMITS.maxBytes) throw new CaptureError("La captura pesa más de 8 MB: prueba con un ancho menor.", "failed");
    if (p.stats().overBudget) throw new CaptureError("Esa página descarga demasiados datos para capturarla.", "failed");
    return { png, width, height, truncated: info.height > CAPTURE_LIMITS.maxHeight, elements: normalizeRefElements(info.elements).filter((e) => e.y < height) };
  };
  const counters = () => {
    const s = proxy?.stats();
    return { requests, connections: s?.connections ?? 0, bytes: s?.bytes ?? 0, rejected: s?.rejected ?? 0 };
  };

  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { expired = true; reject(new CaptureError("La captura ha tardado demasiado.", "failed")); }, totalMs);
    });
    const result = await Promise.race([run(), deadline]);
    console.info(JSON.stringify({ ctx: "StudioRefCapture", event: "ok", tenant, host, ms: now() - started, ...counters() }));
    return { ...result, host };
  } catch (e) {
    console.warn(JSON.stringify({ ctx: "StudioRefCapture", event: "failed", tenant, host, ms: now() - started, reason: expired ? "timeout" : e instanceof CaptureError ? e.code : browser ? "error" : "launch", ...counters() }));
    if (e instanceof CaptureError) throw e;
    throw new CaptureError("No se ha podido capturar esa página. Comprueba que carga bien y vuelve a intentarlo.", "failed");
  } finally {
    if (timer) clearTimeout(timer);
    // `run` puede seguir vivo tras un plazo vencido: a partir de aquí cierra él mismo lo que cree
    expired = true;
    await (browser as Browser | null)?.close().catch(() => {});
    await (proxy as RefProxy | null)?.close().catch(() => {});
    const pending = launching as Promise<Browser> | null;
    // Arranque aún en curso: se cierra lo que llegue y solo entonces se libera el turno
    if (!browser && pending) void pending.then((late) => late.close()).catch(() => {}).finally(() => { busy = false; });
    else busy = false;
  }
}

/** Intercepta las peticiones de la página: https:443 y GET; el documento solo puede quedarse en su host. El destino (nombre,
 *  resolución y dirección pública) lo valida el proxy, única salida y único que consulta el DNS. */
async function guard(page: Page, host: string, withinBudget: () => boolean): Promise<void> {
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  let navigations = 0;
  page.on("request", (req: HTTPRequest) => {
    void (async () => {
      let u: URL;
      try { u = new URL(req.url()); } catch { return req.abort(); }
      if (u.protocol === "data:" || u.protocol === "blob:") return req.continue();
      if (u.protocol !== "https:" || (u.port && u.port !== "443") || u.username || u.password) return req.abort();
      if (req.method() !== "GET" || !withinBudget()) return req.abort();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        navigations++;
        if (u.hostname.toLowerCase() !== host || navigations > 1 + CAPTURE_LIMITS.redirects) return req.abort();
      }
      return req.continue();
    })().catch(() => req.abort().catch(() => {}));
  });
}

// ─── Ajuste de la empresa ────────────────────────────────────────────────────

export async function readAllowedHosts(): Promise<string[]> {
  const { getDb } = await import("./db");
  const { systemSettings } = await import("../drizzle/schema");
  const { eq } = await import("drizzle-orm");
  const d = await getDb();
  if (!d) return [];
  const [row] = await d.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, CAPTURE_SETTING_KEY)).limit(1);
  return parseHosts(row?.value);
}

/** Estado para la interfaz: dominios guardados y si el servidor permite capturar. */
export async function getCaptureStatus(): Promise<{ hosts: string[]; serverEnabled: boolean }> {
  return { hosts: await readAllowedHosts(), serverEnabled: captureServerEnabled() };
}

export async function writeAllowedHosts(raw: string): Promise<string[]> {
  const hosts = parseHosts(raw);
  // Servidor apagado: no se puede guardar una lista no vacía (vaciarla sí se permite).
  if (hosts.length && !captureServerEnabled()) throw new CaptureError(CAPTURE_DISABLED_MESSAGE, "forbidden");
  const { getDb } = await import("./db");
  const { systemSettings } = await import("../drizzle/schema");
  const d = await getDb();
  if (!d) throw new CaptureError("Base de datos no disponible.", "failed");
  const value = hosts.join(",");
  await d.insert(systemSettings).values({ key: CAPTURE_SETTING_KEY, value, label: "Dominios autorizados para capturar referencias (Studio)", category: "web" }).onDuplicateKeyUpdate({ set: { value } });
  return hosts;
}
