/**
 * Elephant Studio ES-049/ES-048: capturas de la página PUBLICADA de la propia empresa para agentes de IA. Usa el Chromium que ya
 * lleva el producto, con la salida de red controlada (`launchGuardedBrowser`: proxy propio, entorno limpio y perfil desechable;
 * sin sandbox obligatorio), y la comprobación de direcciones públicas (`resolvePublicTarget`). No hay servicio nuevo.
 *
 * Garantías: solo se navega al origen de la empresa en curso (dominio público verificado), nunca a otro; contexto limpio sin cookies ni
 * sesión (se ve lo que ve un visitante); solo https, GET y direcciones públicas (se corta lo demás, también redirecciones); una captura a la
 * vez en el proceso y una pausa entre dos de la misma empresa; tiempo, alto y peso máximos.
 */
import type { Browser, Dialog, HTTPRequest } from "puppeteer-core";
import type { Device } from "../shared/pageBlocks";
import { PAGE_BLOCK_SCRIPT, evaluateIsolated } from "./guardedBrowser";
import { limitResolver } from "./studioRefProxy";
import { resolvePublicTarget, systemResolver, type Resolver } from "./hotelIcalFetch";
import { currentTenantOrNull } from "./_core/tenantScope";

export const CAPTURE_WIDTH: Record<Device, number> = { desktop: 1440, tablet: 768, mobile: 390 };
export const CAPTURE_MAX_HEIGHT = 4000;
export const CAPTURE_MAX_BYTES = 250_000;
const COOLDOWN_MS = 5_000;
const TOTAL_MS = 60_000;
const MAX_REQUESTS = 1_500;

/** Error de captura con un mensaje que el agente puede leer (no es un fallo interno). */
export class CaptureError extends Error {
  constructor(message: string, readonly busy = false) {
    super(message);
    this.name = "CaptureError";
  }
}

export interface CaptureTarget { origin: string; allowedHosts: string[] }
export interface CaptureDeps {
  launch: () => Promise<Browser>;
  target: () => Promise<CaptureTarget | null>;
  resolve?: Resolver;
  navigationMs?: number;
  now?: () => number;
  /** Solo para pruebas: admite http y direcciones privadas */
  allowPrivate?: boolean;
}

/** Decide si una petición del navegador se deja pasar. Función pura (salvo la comprobación de dirección pública que se inyecta). */
export async function requestVerdict(url: URL, method: string, mainNavigation: boolean, hosts: ReadonlySet<string>, isPublic: (u: URL) => Promise<boolean>, allowPrivate = false): Promise<"allow" | "block"> {
  if (url.protocol === "data:" || url.protocol === "blob:") return "allow";
  const own = hosts.has(url.hostname.toLowerCase());
  if (mainNavigation && !own) return "block"; // una redirección fuera de los dominios de la empresa no se sigue
  if (!allowPrivate && (url.protocol !== "https:" || !(await isPublic(url)))) return "block";
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) return "block"; // la captura solo lee: ni formularios ni envíos
  return "allow";
}

let busy = false;
const lastAt = new Map<string, number>();

export async function captureOwnPage(path: string, device: Device, deps: CaptureDeps): Promise<{ jpeg: Buffer; width: number; height: number }> {
  if (!path.startsWith("/") || path.startsWith("//")) throw new CaptureError("Dirección de página no válida.");
  const now = deps.now ?? Date.now;
  const tenant = currentTenantOrNull() ?? "single";
  if (busy) throw new CaptureError("Hay otra captura en curso. Espera unos segundos e inténtalo de nuevo.", true);
  if (now() - (lastAt.get(tenant) ?? -Infinity) < COOLDOWN_MS) throw new CaptureError("Acabas de hacer una captura. Espera unos segundos antes de repetir.", true);
  busy = true;
  try {
    const target = await deps.target();
    if (!target) throw new CaptureError("La web aún no tiene un dominio público verificado: no se puede capturar.");
    const origin = new URL(target.origin);
    const resolve = limitResolver(deps.resolve ?? systemResolver, 120);
    if (!deps.allowPrivate) {
      if (origin.protocol !== "https:") throw new CaptureError("Solo se capturan webs con https.");
      try { await resolvePublicTarget(origin, resolve); } catch { throw new CaptureError("El dominio de la web no resuelve a una dirección pública."); }
    }
    const hosts = new Set([origin.hostname, ...target.allowedHosts].map((h) => h.toLowerCase()));
    const url = new URL(path, origin);
    if (url.hostname.toLowerCase() !== origin.hostname.toLowerCase()) throw new CaptureError("Dirección de página no válida.");
    const checked = new Map<string, Promise<boolean>>();
    const isPublic = (u: URL) => {
      let p = checked.get(u.hostname);
      if (!p) checked.set(u.hostname, (p = resolvePublicTarget(u, resolve).then(() => true, () => false)));
      return p;
    };
    const browser = await deps.launch();
    const timer = setTimeout(() => void browser.close().catch(() => {}), TOTAL_MS);
    try {
      const context = await browser.createBrowserContext({ downloadBehavior: { policy: "deny" } });
      try {
        const page = await context.newPage();
        page.on("dialog", (d: Dialog) => void d.dismiss().catch(() => {}));
        await page.evaluateOnNewDocument(PAGE_BLOCK_SCRIPT);
        let requests = 0;
        const width = CAPTURE_WIDTH[device];
        await page.setViewport({ width, height: 900, deviceScaleFactor: 1 });
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        page.on("request", (req: HTTPRequest) => {
          void (async () => {
            const u = new URL(req.url());
            const v = await requestVerdict(u, req.method(), req.isNavigationRequest() && req.frame() === page.mainFrame(), hosts, isPublic, deps.allowPrivate);
            return v === "allow" && ++requests <= MAX_REQUESTS ? req.continue() : req.abort();
          })().catch(() => req.abort().catch(() => {}));
        });
        const resp = await page.goto(url.href, { waitUntil: "networkidle2", timeout: deps.navigationMs ?? 25_000 }).catch(() => null);
        if (!resp) throw new CaptureError("La página no cargó a tiempo.");
        if (resp.status() >= 400) throw new CaptureError(`La web respondió ${resp.status()} para esa página (¿está publicada?).`);
        const scrollHeight = Number(await evaluateIsolated(page, "Number(document.documentElement.scrollHeight)")) || 900;
        const height = Math.max(200, Math.min(CAPTURE_MAX_HEIGHT, Math.floor(scrollHeight)));
        const png = Buffer.from(await page.screenshot({ type: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height } }));
        return await toJpeg(png);
      } finally {
        await context.close().catch(() => {});
      }
    } finally {
      clearTimeout(timer);
      await browser.close().catch(() => {});
    }
  } finally {
    lastAt.set(tenant, now());
    busy = false;
  }
}

/** PNG → JPEG que quepa en la respuesta de una herramienta (baja la calidad y, si hace falta, el tamaño). */
export async function toJpeg(png: Buffer): Promise<{ jpeg: Buffer; width: number; height: number }> {
  const sharp = (await import("sharp")).default;
  let scale = 1;
  for (let attempt = 0; attempt < 6; attempt++) {
    const meta = await sharp(png).metadata();
    const w = Math.max(1, Math.round((meta.width ?? 1) * scale));
    const jpeg = await sharp(png).resize({ width: w }).jpeg({ quality: attempt < 3 ? 70 - attempt * 10 : 45 }).toBuffer({ resolveWithObject: true });
    if (jpeg.data.length <= CAPTURE_MAX_BYTES) return { jpeg: jpeg.data, width: jpeg.info.width, height: jpeg.info.height };
    if (attempt >= 2) scale *= 0.75;
  }
  throw new CaptureError("La captura es demasiado grande para devolverla. Prueba con otro dispositivo.");
}

/** Imagen (PNG, JPEG o WebP) → píxeles RGBA para el comparador de ES-048. Rechaza lo que no sea una imagen o sea enorme. */
export async function decodeRgba(data: Buffer): Promise<{ width: number; height: number; data: Uint8Array }> {
  const sharp = (await import("sharp")).default;
  try {
    const img = sharp(data, { limitInputPixels: 16_000_000 });
    const meta = await img.metadata();
    if (!meta.format || !["png", "jpeg", "webp"].includes(meta.format)) throw new CaptureError("La imagen de referencia debe ser PNG, JPEG o WebP.");
    const out = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { width: out.info.width, height: out.info.height, data: new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.length) };
  } catch (e) {
    if (e instanceof CaptureError) throw e;
    throw new CaptureError("La imagen de referencia no es válida o es demasiado grande.");
  }
}
