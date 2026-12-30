/**
 * pdfGenerator.ts
 * Helper centralizado para generación de PDFs desde HTML.
 *
 * Usa puppeteer-core con el Chromium del sistema operativo, lo que funciona
 * tanto en desarrollo local como en producción desplegada (sin dependencia de
 * herramientas CLI del sandbox como manus-md-to-pdf).
 *
 * Uso:
 *   import { htmlToPdf } from "../pdfGenerator";
 *   const pdfBuffer = await htmlToPdf(htmlString);
 */

import type { Browser } from "puppeteer-core";

// ─── Configuración de Chromium ────────────────────────────────────────────────

/**
 * Rutas candidatas al ejecutable de Chromium/Chrome, en orden de preferencia.
 * Se prueba la primera que exista en el sistema.
 */
const CHROMIUM_PATHS = [
  "/usr/bin/chromium-browser",       // Ubuntu (sandbox + producción)
  "/usr/bin/chromium",               // Debian/Alpine
  "/usr/bin/google-chrome",          // Chrome en Linux
  "/usr/bin/google-chrome-stable",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", // macOS
  // Windows — desarrollo local
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  `${process.env.LOCALAPPDATA ?? ""}\\Google\\Chrome\\Application\\chrome.exe`,
  "C:\\Program Files\\Chromium\\Application\\chrome.exe",
];

const LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-setuid-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-extensions",
  "--disable-background-networking",
  "--disable-default-apps",
  "--disable-sync",
  "--no-first-run",
  "--mute-audio",
];

// ─── Singleton de browser con reutilización ───────────────────────────────────

let _browser: Browser | null = null;
let _browserPromise: Promise<Browser> | null = null;

async function getChromiumPath(): Promise<string> {
  const { existsSync } = await import("fs");
  for (const p of CHROMIUM_PATHS) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    `No se encontró ningún ejecutable de Chromium. Rutas probadas: ${CHROMIUM_PATHS.join(", ")}`
  );
}

async function getBrowser(): Promise<Browser> {
  // Si ya hay un browser vivo, reutilizarlo
  if (_browser) {
    try {
      // Verificar que sigue vivo
      await _browser.version();
      return _browser;
    } catch {
      _browser = null;
      _browserPromise = null;
    }
  }

  // Si hay una promesa de lanzamiento en curso, esperarla
  if (_browserPromise) return _browserPromise;

  _browserPromise = (async () => {
    const puppeteer = await import("puppeteer-core");
    const executablePath = await getChromiumPath();
    const browser = await puppeteer.default.launch({
      executablePath,
      args: LAUNCH_ARGS,
      headless: true,
      // El primer arranque en frío puede pasar de los 30 s de serie (visto en la suite completa y en máquinas lentas)
      timeout: 90_000,
    });
    _browser = browser;
    // Limpiar referencia si el proceso del browser muere inesperadamente
    browser.on("disconnected", () => {
      _browser = null;
      _browserPromise = null;
    });
    return browser;
  })();

  try {
    const browser = await _browserPromise;
    _browserPromise = null;
    return browser;
  } catch (err) {
    _browserPromise = null;
    throw err;
  }
}

// ─── API pública ──────────────────────────────────────────────────────────────

export interface PdfOptions {
  /** Formato de página. Por defecto 'A4'. */
  format?: "A4" | "A3" | "Letter" | "Legal";
  /** Imprimir fondos de color (CSS background-color, background-image). Por defecto true. */
  printBackground?: boolean;
  /** Márgenes de página en mm. Por defecto 10mm en todos los lados. */
  margin?: { top?: string; right?: string; bottom?: string; left?: string };
}

/**
 * Convierte un string HTML completo en un Buffer PDF.
 *
 * @param html   HTML completo (con <!DOCTYPE html> y <style>)
 * @param opts   Opciones de página (formato, márgenes, fondos)
 * @returns      Buffer con el contenido del PDF
 *
 * @throws Error si Chromium no está disponible o la generación falla
 */
export async function htmlToPdf(html: string, opts: PdfOptions = {}): Promise<Buffer> {
  const {
    format = "A4",
    printBackground = true,
    margin = { top: "10mm", right: "10mm", bottom: "10mm", left: "10mm" },
  } = opts;

  const browser = await getBrowser();
  const page = await browser.newPage();

  try {
    // Las plantillas son documentos estáticos: no necesitan ejecutar guiones
    await page.setJavaScriptEnabled(false);
    await page.setContent(html, { waitUntil: "load" });
    const pdfUint8 = await page.pdf({
      format,
      printBackground,
      margin,
    });
    return Buffer.from(pdfUint8);
  } finally {
    await page.close();
  }
}

/**
 * Cierra el browser singleton. Útil en tests o en shutdown del servidor.
 */
/** Navegador propio y desechable (no el de los PDF) para recorrer la web pública de una empresa. */
export async function launchDisposableBrowser(extraArgs: string[] = []): Promise<Browser> {
  const puppeteer = await import("puppeteer-core");
  return puppeteer.default.launch({ executablePath: await getChromiumPath(), args: [...LAUNCH_ARGS, ...extraArgs], headless: true, timeout: 60_000 });
}

/** Variables que hereda el navegador aislado: solo las imprescindibles para arrancar; ninguna de la aplicación. */
const ISOLATED_ENV_KEYS = ["PATH", "SystemRoot", "SystemDrive", "windir", "ProgramFiles", "LANG"] as const;
export function isolatedBrowserEnv(home: string, source: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of ISOLATED_ENV_KEYS) if (source[k]) env[k] = source[k] as string;
  return { ...env, HOME: home, APPDATA: home, LOCALAPPDATA: home, TMPDIR: home, TEMP: home, TMP: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home };
}

const CLOSE_MS = 10_000;

export interface IsolatedLaunchOptions {
  /** Por defecto `true`. Solo `false` para recorrer la web de la propia empresa (ver `guardedBrowser.ts`). */
  sandbox?: boolean;
  timeoutMs?: number;
  protocolTimeoutMs?: number;
}

/**
 * Navegador aislado. Por defecto CON el sandbox de Chromium (si no puede arrancar así, falla: no hay segundo intento sin él),
 * entorno limpio, perfil y carpeta personal desechables, control por tubería y sin los
 * argumentos por defecto que permiten ventanas emergentes. El perfil se borra al cerrar.
 */
export async function launchIsolatedBrowser(extraArgs: string[] = [], options: IsolatedLaunchOptions = {}): Promise<Browser> {
  const sandbox = options.sandbox ?? true;
  if (extraArgs.some((a) => /sandbox|single-process|no-zygote/i.test(a))) throw new Error("Argumento no admitido en el navegador aislado.");
  const [puppeteer, { mkdtemp, rm }, { tmpdir }, { join }] = await Promise.all([import("puppeteer-core"), import("node:fs/promises"), import("node:os"), import("node:path")]);
  const executablePath = await getChromiumPath();
  const home = await mkdtemp(join(tmpdir(), "be-isolated-"));
  const remove = () => rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  try {
    const browser = await puppeteer.default.launch({
      executablePath,
      args: [...(sandbox ? [] : ["--no-sandbox", "--disable-setuid-sandbox"]), "--disable-dev-shm-usage", "--disable-gpu", "--disable-extensions", "--disable-background-networking", "--disable-default-apps", "--disable-sync", "--no-first-run", "--mute-audio", ...extraArgs],
      ignoreDefaultArgs: ["--disable-popup-blocking"],
      env: isolatedBrowserEnv(home),
      userDataDir: join(home, "profile"),
      pipe: true,
      headless: true,
      timeout: options.timeoutMs ?? 15_000,
      protocolTimeout: options.protocolTimeoutMs ?? 20_000,
    });
    const close = browser.close.bind(browser);
    // Cierre acotado: si el navegador no responde se mata su proceso
    browser.close = async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([close(), new Promise<void>((done) => { timer = setTimeout(() => { browser.process?.()?.kill("SIGKILL"); done(); }, CLOSE_MS); })]);
      } finally {
        clearTimeout(timer);
        await remove();
      }
    };
    browser.once("disconnected", () => void remove());
    return browser;
  } catch (e) {
    await remove();
    throw e;
  }
}

export async function closePdfBrowser(): Promise<void> {
  if (_browser) {
    try { await _browser.close(); } catch { /* ignore */ }
    _browser = null;
    _browserPromise = null;
  }
}
