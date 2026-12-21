/**
 * Utilidades de los recorridos transversales (laboratorio, datos sintéticos, sin tráfico externo).
 * Cada paso registra: escenario, id, esperado, real y veredicto en OUT_DIR/recorridos.ndjson (lo resume el flujo).
 * Un paso fallido NO corta el recorrido: se registra y el test falla al final (cerrar()).
 */
import fs from "node:fs";
import path from "node:path";
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

export type Empresa = { co: "a" | "b"; tenantId: string; origin: string; adminEmail: string; client?: string; lead?: string; page?: string };
export type Pila = { perfil: string; port: number; companies: Empresa[]; supportLab?: { origin: string } };

export const pila = (): Pila => JSON.parse(fs.readFileSync(process.env.STACK_INFO_FILE!, "utf8"));
export const OUT = process.env.OUT_DIR ?? path.resolve("ci-out");
export const PW_A = process.env.LAB_PASSWORD_A ?? "";
export const PW_B = process.env.LAB_PASSWORD_B ?? "";
export const trpc = (origin: string, proc: string, input?: unknown) =>
  `${origin}/api/trpc/${proc}${input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`}`;

/** Contexto con TODO el tráfico no local abortado (como la validación visual). */
export async function ctx(browser: Browser, storageState?: any): Promise<BrowserContext> {
  const c = await browser.newContext({ storageState, viewport: { width: 1366, height: 800 } });
  await c.route(/^https?:\/\/(?![\w-]+\.localhost(:\d+)?\/|127\.0\.0\.1|localhost)/, (r) => r.abort());
  return c;
}
export async function sesion(browser: Browser, e: Empresa, email: string, password: string) {
  const c = await browser.newContext();
  const r = await c.request.post(`${e.origin}/api/auth/login`, { data: { email, password } });
  const status = r.status();
  const st = status < 400 ? await c.storageState() : undefined;
  await c.close();
  return { status, st };
}
/** Texto visible tras dejar asentar la página. */
export async function ver(p: Page, url: string) {
  await p.goto(url, { waitUntil: "load" }).catch(() => {});
  await p.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
  await p.waitForTimeout(500);
  return { url: p.url(), texto: (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").trim() };
}
export async function montadaEspera(p: Page, ms = 15000) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await montada(p)) return true; await p.waitForTimeout(300); } return false; }
export const montada = (p: Page) => p.evaluate(() => { const r = document.getElementById("root"); return !!r && Object.keys(r).some((k) => k.startsWith("__reactContainer")) && r.innerText.trim().length > 0; }).catch(() => false);
/** Errores de página (excepciones no controladas) y respuestas 5xx del propio servidor. */
export function vigilar(p: Page) {
  const errs: string[] = [];
  p.on("pageerror", (e) => errs.push(`pageerror: ${String(e.message).slice(0, 160)}`));
  const LAB = /connect\.catalog|cardTerminalBatches\.getCrmPaymentAlerts|\/_corp\/context|ghl\/inbox\/stream/; // la pila de laboratorio no las monta (como el plan visual)
  p.on("response", (r) => { if (r.status() >= 500 && !LAB.test(r.url())) errs.push(`HTTP ${r.status()} ${r.url().replace(/\?.*/, "").slice(0, 120)}`); });
  return errs;
}

export class Recorrido {
  fallos: string[] = [];
  constructor(public escenario: string) { fs.mkdirSync(OUT, { recursive: true }); }
  private log(o: Record<string, unknown>) { fs.appendFileSync(path.join(OUT, "recorridos.ndjson"), JSON.stringify({ escenario: this.escenario, ...o }) + "\n"); }
  /** fn devuelve la observación real (texto) o lanza si no se cumple lo esperado. */
  async paso(id: string, esperado: string, fn: () => Promise<string | void>) {
    try { const real = (await fn()) ?? "ok"; this.log({ id, esperado, real, veredicto: "ok" }); }
    catch (e: any) { const real = String(e?.message ?? e).split("\n")[0].slice(0, 300); this.fallos.push(`${id}: ${real}`); this.log({ id, esperado, real, veredicto: "FALLA" }); }
  }
  /** Observación sin aserción (comportamiento real documentado, o no medible con motivo). */
  nota(id: string, esperado: string, real: string, veredicto: "observado" | "no-medible" = "observado") { this.log({ id, esperado, real, veredicto }); }
  cerrar() { expect(this.fallos, `pasos fallidos del recorrido ${this.escenario}`).toEqual([]); }
}
export const exige = (cond: unknown, msg: string) => { if (!cond) throw new Error(msg); };
