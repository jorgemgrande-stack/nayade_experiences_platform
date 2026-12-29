/**
 * Elephant Studio ES-048: captura de una URL pública de referencia para «Comparar con referencia».
 *
 * Reutiliza el Chromium desechable del repositorio (`launchDisposableBrowser`, el mismo de «Comprobar cookies») y la defensa SSRF
 * de `hotelIcalFetch` (`resolvePublicTarget` + `isPublicAddress`). No hay infraestructura nueva.
 *
 * ESTADO: APAGADA A NIVEL DE SERVIDOR Y NO DEBE ENCENDERSE. Interruptor `STUDIO_REF_CAPTURE_SERVER_ENABLED` (solo "1" o "true" la
 * enciende; sin definir = apagada). Apagado, ni `captureReference` abre el navegador ni se puede guardar una lista de dominios,
 * aunque haya dominios en `studio_ref_capture_hosts`. Es una decisión de seguridad, no un olvido.
 *
 * HALLAZGO DE SEGURIDAD ALTO PENDIENTE DE ARREGLO REAL: la validación de abajo solo cubre la navegación y las subpeticiones
 * enganchadas en la PRIMERA página (interceptación de peticiones de esa `Page`). NO cubre popups ni pestañas nuevas
 * (`window.open`, `<form target=_blank>`; Chromium se lanza con `--disable-popup-blocking`), ni WebSocket ni SharedWorker, que
 * pueden salir a cualquier esquema, puerto o IP interna. Además Chromium corre con `--no-sandbox` dentro del contenedor de la app
 * y los popups no tienen límite (agotan memoria). Arreglo real (otro día): proxy local que valide y fije la IP de TODO el tráfico
 * + sandbox o servicio aislado. Hasta entonces NO encender el interruptor.
 *
 * Seguridad de la primera página (necesaria pero NO suficiente por lo anterior):
 *  - Solo hosts autorizados: los de la lista de la empresa (`system_settings.studio_ref_capture_hosts`, vacía = función apagada) y,
 *    en esos, también sus subdominios. Solo https en el puerto 443, sin usuario ni contraseña, sin nombres internos.
 *  - Se resuelve el DNS UNA vez, se rechaza si alguna dirección no es pública y se FIJA esa IP en Chromium
 *    (`--host-resolver-rules=MAP host ip`): un DNS que cambia después no cuela una IP interna en el documento principal.
 *  - Redirecciones: como mucho 3 y solo al mismo host (la IP fijada sigue valiendo); cualquier otra navegación se corta.
 *  - Cada subpetición de la primera página (imágenes, CSS, fuentes) se valida antes de salir: solo https:443, GET, nombre que resuelve a direcciones
 *    públicas. LÍMITE CONOCIDO: las subpeticiones a OTROS hosts resuelven por su cuenta en Chromium (ventana de rebinding mínima,
 *    solo para recursos, nunca para el documento); la segunda barrera es la red de salida del contenedor.
 *  - Contexto de navegador nuevo y desechable: sin cookies ni sesión; sin descargas ni diálogos.
 *  - Una captura a la vez en todo el proceso, 20 al día por empresa, 25 s de tiempo total, 12 000 px de alto y 8 MB de imagen.
 *  - La imagen no se guarda: va en la respuesta. Se registra empresa, host (sin ruta), resultado y duración; nunca la URL completa.
 */
import type { Browser, HTTPRequest, Page } from "puppeteer-core";
import { normalizeFeedUrl } from "./hotelIcal";
import { resolvePublicTarget, systemResolver, type Resolver } from "./hotelIcalFetch";
import { COMPUTED_KEYS, REF_ELEMENTS_MAX, normalizeRefElements, type RefElement } from "../shared/studio/refAnalysis";

export const CAPTURE_SETTING_KEY = "studio_ref_capture_hosts";
export const CAPTURE_LIMITS = { timeoutMs: 25_000, settleMs: 1_500, maxHeight: 12_000, maxBytes: 8 * 1024 * 1024, perDay: 20, redirects: 3, widthMin: 320, widthMax: 2560, hostsMax: 20 } as const;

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
}
export interface CaptureResult { png: Buffer; width: number; height: number; truncated: boolean; host: string; elements: RefElement[] }

const PAUSE_CSS = "*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}";

export async function captureReference(rawUrl: string, widthRaw: number, deps: CaptureDeps): Promise<CaptureResult> {
  // Antes de nada: sin resolver DNS ni abrir el navegador.
  if (!(deps.serverEnabled ?? captureServerEnabled())) throw new CaptureError(CAPTURE_DISABLED_MESSAGE, "forbidden");
  const now = deps.now ?? Date.now;
  const resolve = deps.resolve ?? systemResolver;
  if (!rawUrl.trim()) throw new CaptureError("Escribe la dirección de la página que quieres capturar.");
  const norm = normalizeFeedUrl(rawUrl);
  if (!norm.ok) throw new CaptureError(norm.error);
  const url = new URL(norm.url);
  if (url.port && url.port !== "443") throw new CaptureError("Solo se admite el puerto 443 (https).");
  if (!deps.allowed.length) throw new CaptureError("La captura de páginas externas está apagada. Un administrador debe autorizar antes los dominios permitidos.", "forbidden");
  if (!hostAllowed(url.hostname, deps.allowed)) throw new CaptureError("Ese dominio no está en la lista de dominios autorizados para capturar.", "forbidden");
  const width = Math.round(Number(widthRaw));
  if (!Number.isFinite(width) || width < CAPTURE_LIMITS.widthMin || width > CAPTURE_LIMITS.widthMax) throw new CaptureError(`El ancho debe estar entre ${CAPTURE_LIMITS.widthMin} y ${CAPTURE_LIMITS.widthMax} px.`);
  let pinned: string;
  try {
    pinned = (await resolvePublicTarget(url, resolve)).address;
  } catch (e) {
    throw new CaptureError(e instanceof Error ? e.message : "No se puede resolver ese servidor.");
  }

  const tenant = deps.tenant ?? "single";
  const started = now();
  takeTurn(tenant, started);
  const host = url.hostname.toLowerCase();
  let browser: Browser | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    browser = await deps.launch([`--host-resolver-rules=MAP ${host} ${pinned.includes(":") ? `[${pinned}]` : pinned}`]);
    const b = browser;
    timer = setTimeout(() => void b.close().catch(() => {}), CAPTURE_LIMITS.timeoutMs);
    const context = await b.createBrowserContext();
    const page = await context.newPage();
    await guard(page, host, resolve);
    await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
    await page.goto(url.toString(), { waitUntil: "load", timeout: CAPTURE_LIMITS.timeoutMs - 3_000 });
    await new Promise((r) => setTimeout(r, deps.settleMs ?? CAPTURE_LIMITS.settleMs));
    await page.addStyleTag({ content: PAUSE_CSS });
    const info = await page.evaluate((keys: string[], max: number) => {
      const out: Array<Record<string, unknown>> = [];
      for (const el of Array.from(document.body.querySelectorAll("*"))) {
        if (out.length >= max) break;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const style: Record<string, string> = {};
        for (const k of keys) style[k] = (cs as unknown as Record<string, string>)[k];
        out.push({ tag: el.tagName, x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height, style });
      }
      return { height: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight), elements: out };
    }, Array.from(COMPUTED_KEYS), REF_ELEMENTS_MAX);
    const height = Math.max(1, Math.min(CAPTURE_LIMITS.maxHeight, Math.ceil(info.height)));
    const shot = await page.screenshot({ type: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height } });
    const png = Buffer.from(shot);
    if (png.length > CAPTURE_LIMITS.maxBytes) throw new CaptureError("La captura pesa más de 8 MB: prueba con un ancho menor.", "failed");
    console.info(JSON.stringify({ ctx: "StudioRefCapture", event: "ok", tenant, host, ms: now() - started }));
    return { png, width, height, truncated: info.height > CAPTURE_LIMITS.maxHeight, host, elements: normalizeRefElements(info.elements).filter((e) => e.y < height) };
  } catch (e) {
    console.warn(JSON.stringify({ ctx: "StudioRefCapture", event: "failed", tenant, host, ms: now() - started, reason: e instanceof CaptureError ? e.code : "error" }));
    if (e instanceof CaptureError) throw e;
    throw new CaptureError("No se ha podido capturar esa página. Comprueba que carga bien y vuelve a intentarlo.", "failed");
  } finally {
    if (timer) clearTimeout(timer);
    await browser?.close().catch(() => {});
    busy = false;
  }
}

/** Intercepta todas las peticiones del navegador: https:443 y GET, host público; el documento solo puede quedarse en su host. */
async function guard(page: Page, host: string, resolve: Resolver): Promise<void> {
  await page.setBypassServiceWorker(true);
  await page.setRequestInterception(true);
  const checked = new Map<string, Promise<boolean>>();
  const isPublic = (u: URL) => {
    let p = checked.get(u.hostname);
    if (!p) checked.set(u.hostname, (p = resolvePublicTarget(u, resolve).then(() => true, () => false)));
    return p;
  };
  let navigations = 0;
  page.on("request", (req: HTTPRequest) => {
    void (async () => {
      let u: URL;
      try { u = new URL(req.url()); } catch { return req.abort(); }
      if (u.protocol === "data:" || u.protocol === "blob:") return req.continue();
      if (u.protocol !== "https:" || (u.port && u.port !== "443") || u.username || u.password) return req.abort();
      if (req.method() !== "GET") return req.abort();
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        navigations++;
        if (u.hostname.toLowerCase() !== host || navigations > 1 + CAPTURE_LIMITS.redirects) return req.abort();
      }
      if (!(await isPublic(u))) return req.abort();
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
