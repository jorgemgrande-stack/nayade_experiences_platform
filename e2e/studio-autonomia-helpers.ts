/**
 * Utilidades de los recorridos de autonomía y de formularios (laboratorio con administrador efímero).
 * Complementa a studio-cierre-helpers.ts. Las credenciales solo se leen del entorno.
 */
import { deflateSync } from "node:zlib";
import { expect, test, type Browser, type BrowserContext, type BrowserContextOptions, type Frame, type Page } from "@playwright/test";
import { BASE } from "./studio-cierre-helpers";
import { canvasReady, dismissGuide, trpc } from "./studio-cierre-helpers";

/**
 * Contexto propio de la prueba con tiempos de acción acotados: en un contexto creado a mano no rige `use.actionTimeout`, y una
 * pulsación que no encuentra su botón se quedaría esperando hasta agotar la prueba entera (lo que ocurrió en el primer run).
 */
export async function nuevoContexto(browser: Browser, opciones: BrowserContextOptions = {}): Promise<BrowserContext> {
  const ctx = await browser.newContext({ baseURL: BASE, ...opciones });
  ctx.setDefaultTimeout(12_000);
  ctx.setDefaultNavigationTimeout(45_000);
  return ctx;
}

/** Registro de evidencias: cada paso se anota como OK / FALLA / NOTA y la prueba falla al final si hubo FALLA (así un solo run enseña todo). */
export class Evidencia {
  rows: Array<{ id: string; estado: "OK" | "FALLA" | "NOTA"; detalle: string }> = [];
  constructor(readonly etiqueta: string, private readonly page?: Page) {}
  private push(estado: "OK" | "FALLA" | "NOTA", id: string, detalle: string) {
    const d = detalle.replace(/\x1b\[[0-9;]*m/g, "").replace(/\s+/g, " ").slice(0, 700);
    this.rows.push({ id, estado, detalle: d });
    console.log(`[EV] ${this.etiqueta} | ${estado} | ${id} | ${d}`);
  }
  async paso(id: string, fn: () => Promise<unknown>) {
    try {
      await test.step(id, fn as () => Promise<void>);
      this.push("OK", id, "");
    } catch (e) {
      this.push("FALLA", id, (e as Error).message.split("\n").slice(0, 6).join(" ").slice(0, 900));
      // Un menú o diálogo abierto por el paso fallido no debe arrastrar al siguiente
      await this.page?.keyboard.press("Escape").catch(() => undefined);
      await this.page?.keyboard.press("Escape").catch(() => undefined);
    }
  }
  nota(id: string, detalle: string) { this.push("NOTA", id, detalle); }
  ok(id: string, detalle = "") { this.push("OK", id, detalle); }
  falla(id: string, detalle: string) { this.push("FALLA", id, detalle); }
  resumen() {
    const n = (e: string) => this.rows.filter((r) => r.estado === e).length;
    console.log(`[EV-RESUMEN] ${this.etiqueta} | OK ${n("OK")} | FALLA ${n("FALLA")} | NOTA ${n("NOTA")}`);
  }
  verificar() {
    this.resumen();
    const fallas = this.rows.filter((r) => r.estado === "FALLA").map((r) => `${r.id}: ${r.detalle}`);
    expect(fallas, `Pasos fallidos en ${this.etiqueta}`).toEqual([]);
  }
}

/** PNG de 64×64 sintético con un degradado de color elegido (sin ficheros ni datos reales). */
export function pngMuestra(azul = 160): Buffer {
  const w = 64, h = 64;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = x * 4; raw[o + 1] = y * 4; raw[o + 2] = azul; }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

export const inspector = (page: Page) => page.locator("aside[aria-label='Inspector']");
export const listaEstructura = (page: Page) => page.locator("ol[aria-label='Bloques de la página'] > li");
const estrecho = (page: Page) => (page.viewportSize()?.width ?? 1440) < 1024;

/** En anchos estrechos los paneles son capas sobre el lienzo: se cierran para poder tocar la página. */
export async function cerrarCapas(page: Page) {
  if (!estrecho(page)) return;
  for (const n of ["Ocultar panel izquierdo", "Ocultar inspector"]) {
    const b = page.getByRole("button", { name: n, exact: true });
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => undefined);
  }
}

/** Abre el panel izquierdo (y, si se pide, una de sus pestañas: Añadir / Estructura / Sitio). */
export async function abrirIzquierdo(page: Page, pestana?: "Añadir" | "Estructura" | "Sitio") {
  const t = page.getByRole("tab", { name: "Añadir" });
  if (!(await t.isVisible().catch(() => false))) await page.getByRole("button", { name: "Mostrar panel izquierdo", exact: true }).click({ timeout: 20_000 });
  await expect(t).toBeVisible({ timeout: 20_000 });
  if (pestana) await page.getByRole("tab", { name: pestana }).click();
}

/** Pulsa un bloque en el lienzo y espera a que el inspector lo muestre. */
export async function seleccionar(page: Page, id: string): Promise<Frame> {
  await cerrarCapas(page);
  const fr = await canvasReady(page, 1);
  await fr.locator(`[data-studio-block="${id}"]`).first().click({ position: { x: 12, y: 12 } });
  const ins = inspector(page);
  if (!(await ins.isVisible().catch(() => false))) {
    // Con los paneles ocultos (anchos estrechos) seleccionar no abre el inspector: sale el botón flotante «Opciones de «…»»
    const flotante = page.getByRole("button", { name: /^Opciones de «/ });
    if (await flotante.isVisible().catch(() => false)) await flotante.click();
  }
  if (!(await ins.isVisible().catch(() => false))) {
    const b = page.getByRole("button", { name: "Mostrar inspector", exact: true });
    if (await b.isVisible().catch(() => false)) await b.click();
  }
  await expect(ins).toBeVisible({ timeout: 20_000 });
  const contenido = ins.getByRole("tab", { name: "Contenido", exact: true });
  if (await contenido.isVisible().catch(() => false)) await contenido.click();
  return fr;
}

/** Añade un bloque desde la biblioteca y espera a que el borrador lo guarde. Devuelve su id. */
export async function anadirBloque(page: Page, slug: string, consulta: string, nombre: RegExp, tipo: string): Promise<string> {
  const antes = ((await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks ?? []) as Array<{ id: string; type: string }>;
  await abrirIzquierdo(page, "Añadir");
  await page.getByLabel("Buscar en la biblioteca").fill(consulta);
  await page.getByRole("button", { name: nombre }).first().click({ timeout: 20_000 });
  let nuevo = "";
  await expect.poll(async () => {
    const ahora = ((await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks ?? []) as Array<{ id: string; type: string }>;
    const ids = new Set(antes.map((b) => b.id));
    nuevo = ahora.find((b) => !ids.has(b.id) && b.type === tipo)?.id ?? "";
    return nuevo;
  }, { timeout: 30_000, message: `tras añadir «${tipo}» el borrador debe tener un bloque nuevo de ese tipo` }).not.toBe("");
  await page.getByLabel("Buscar en la biblioteca").fill("").catch(() => undefined);
  await cerrarCapas(page);
  return nuevo;
}

export async function bloquesDe(page: Page, slug: string): Promise<any[]> {
  return ((await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks ?? []) as any[];
}

/** Crea una página «En blanco» con el diálogo del panel (Páginas → Nueva página). */
export async function crearPaginaUI(page: Page, titulo: string, slug: string) {
  await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Nueva página" }).first().click({ timeout: 60_000 });
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  await dlg.locator("#np-title").fill(titulo);
  await dlg.locator("#np-slug").fill(slug);
  await dlg.getByRole("radio", { name: /En blanco/ }).click();
  const menu = dlg.getByRole("checkbox", { name: /Añadir al menú/ });
  if ((await menu.getAttribute("aria-checked")) === "true") await menu.click();
  await dlg.getByRole("button", { name: "Crear página" }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/studio/${slug}`), { timeout: 60_000 });
  await dismissGuide(page);
  await expect(page.getByRole("tab", { name: "Añadir" }).or(page.getByRole("button", { name: "Mostrar panel izquierdo", exact: true }))).toBeVisible({ timeout: 60_000 });
  await canvasReady(page, 1);
}

/** Publica con el diálogo (Publicar / Volver a publicar → Publicar ahora). Devuelve el texto del diálogo (avisos incluidos). */
export async function publicarUI(page: Page, etiqueta: RegExp = /^(Volver a publicar|Publicar)$/): Promise<string> {
  await page.getByRole("button", { name: etiqueta }).first().click();
  const dlg = page.getByRole("alertdialog").first();
  await expect(dlg).toBeVisible({ timeout: 20_000 });
  const texto = (await dlg.innerText()).replace(/\s+/g, " ");
  const go = dlg.getByRole("button", { name: /Publicar ahora/ });
  if (!(await go.isEnabled())) throw new Error(`«Publicar ahora» desactivado. Diálogo: ${texto.slice(0, 700)}`);
  await go.click();
  await expect(dlg).toBeHidden({ timeout: 60_000 });
  return texto;
}

/** Pasa al modo profesional (en anchos menores de 1800 px, desde «Más opciones»). */
export async function modoProfesional(page: Page) {
  const radio = page.getByRole("radio", { name: "Profesional" });
  if (await radio.isVisible().catch(() => false)) { await radio.click(); return; }
  await page.getByRole("button", { name: "Más opciones", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pasar al modo profesional" }).click();
}

/** Despliega un elemento de una lista del inspector (plan, columna, campo…) por su nombre visible. */
export async function desplegarItem(page: Page, nombre: string | RegExp) {
  const b = inspector(page).locator("button[aria-expanded]").filter({ hasText: nombre }).first();
  await expect(b).toBeVisible({ timeout: 20_000 });
  if ((await b.getAttribute("aria-expanded")) !== "true") await b.click();
  await expect(b).toHaveAttribute("aria-expanded", "true");
}

/** Elige una opción de un desplegable del inspector por su etiqueta. */
export async function elegir(page: Page, etiqueta: string | RegExp, opcion: string | RegExp) {
  await inspector(page).getByLabel(etiqueta).first().click();
  await page.getByRole("option", { name: opcion }).first().click();
}

/** Opción de un selector de dos o tres botones (Sí/No…). */
export async function segmentado(page: Page, etiqueta: string | RegExp, opcion: string) {
  await inspector(page).getByRole("radiogroup", { name: etiqueta }).getByRole("radio", { name: opcion, exact: true }).click();
}
