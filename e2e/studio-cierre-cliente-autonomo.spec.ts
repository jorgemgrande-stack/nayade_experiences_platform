/**
 * Cierre de Studio · recorrido de una persona NO técnica, solo por la interfaz, en una empresa de LABORATORIO con
 * administrador efímero: crear una página, montarla con bloques, editarla, subir una foto, reordenar, duplicar, eliminar y
 * deshacer, guardar, reabrir, previsualizar, publicar, corregir, volver a publicar y retirar. La API solo se LEE para
 * comprobar que lo hecho en pantalla quedó guardado. La página es «qa-e2e-cli-…» y se borra al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cierre-cliente-autonomo.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { deflateSync } from "node:zlib";
import { test, expect, type Frame, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, dismissGuide, dispose, editorBlocks, login, rnd } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(540_000);

/** PNG de 64×64 con un degradado, generado aquí (sin ficheros ni datos reales). */
function pngMuestra(): Buffer {
  const w = 64, h = 64;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = x * 4; raw[o + 1] = y * 4; raw[o + 2] = 160; }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const inspector = (page: Page) => page.locator("aside[aria-label='Inspector']");
const list = (page: Page) => page.locator("ol[aria-label='Bloques de la página'] > li");

async function serverBlocks(page: Page, slug: string) { return editorBlocks(page, slug); }
const byType = (blocks: any[], type: string) => blocks.find((b) => b.type === type);

/** Pulsa un bloque del lienzo y espera a que el inspector lo muestre. */
async function selectInCanvas(page: Page, id: string): Promise<Frame> {
  const fr = await canvasReady(page, 1);
  await fr.locator(`[data-studio-block="${id}"]`).first().click({ position: { x: 12, y: 12 } });
  await expect(inspector(page)).toBeVisible({ timeout: 20_000 });
  return fr;
}

test("cliente autónomo: de una página vacía a publicada, corregida y retirada, solo con la interfaz", async ({ page, context }) => {
  const token = rnd();
  const title = `QA cliente ${token}`;
  const slug = `qa-e2e-cli-${token}`;
  const marker = `Hola desde el laboratorio ${token}`;
  const corrected = `Texto corregido ${token}`;
  let created = false;

  try {
    await login(page);

    await test.step("1. Crear una página nueva desde el panel (Páginas → Nueva página)", async () => {
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Nueva página" }).first().click({ timeout: 60_000 });
      const dlg = page.getByRole("dialog");
      await expect(dlg).toBeVisible();
      await dlg.locator("#np-title").fill(title);
      await dlg.locator("#np-slug").fill(slug);
      await dlg.getByRole("radio", { name: /En blanco/ }).click();
      const menu = dlg.getByRole("checkbox", { name: /Añadir al menú/ });
      if ((await menu.getAttribute("aria-checked")) === "true") await menu.click();
      await dlg.getByRole("button", { name: "Crear página" }).click();
      created = true;
      await expect(page).toHaveURL(new RegExp(`/admin/studio/${slug}`), { timeout: 60_000 });
    });

    await test.step("2. Abrir Studio: el lienzo y el panel cargan", async () => {
      await dismissGuide(page);
      await expect(page.getByRole("tab", { name: "Añadir" })).toBeVisible({ timeout: 60_000 });
      await canvasReady(page, 1);
    });

    const base = (await serverBlocks(page, slug)).length;
    console.log(`[cliente] la plantilla «En blanco» trae ${base} bloque(s)`);

    await test.step("3. Añadir bloques desde la pestaña Añadir (texto, imagen, botón, carrusel, pestañas, formulario, precios)", async () => {
      await page.getByRole("tab", { name: "Añadir" }).click();
      const wanted: Array<[string, string, RegExp]> = [
        ["text", "Texto", /^Texto enriquecido: /], ["image", "Imagen", /^Imagen: /], ["button", "Botón", /^Botón: /],
        ["carousel", "Carrusel", /^Carrusel de imágenes: /], ["tabs", "Pestañas", /^Pestañas: /], ["form", "Formulario a medida", /^Formulario a medida: /], ["pricing", "Tabla de precios", /^Tabla de precios: /],
      ];
      let n = base;
      for (const [type, query, name] of wanted) {
        await page.getByLabel("Buscar en la biblioteca").fill(query);
        await page.getByRole("button", { name }).first().click({ timeout: 20_000 });
        n++;
        await expect.poll(async () => (await serverBlocks(page, slug)).length, { timeout: 30_000, message: `tras añadir «${type}» el borrador debe tener ${n} bloques` }).toBe(n);
        expect(byType(await serverBlocks(page, slug), type), `bloque «${type}» guardado`).toBeTruthy();
      }
      await page.getByLabel("Buscar en la biblioteca").fill("");
    });

    await test.step("4. Editar el texto directamente en el lienzo", async () => {
      const t = byType(await serverBlocks(page, slug), "text");
      const fr = await selectInCanvas(page, t.id);
      const ed = fr.locator(`[data-studio-block="${t.id}"] .studio-editable[data-placeholder="Escribe aquí el texto"]`).first();
      await expect(ed, "el texto del bloque seleccionado se puede editar en el lienzo").toBeVisible({ timeout: 20_000 });
      await ed.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type(marker);
      await page.getByRole("tab", { name: "Añadir" }).click(); // sacar el foco confirma el cambio
      await expect.poll(async () => JSON.stringify(byType(await serverBlocks(page, slug), "text")?.data?.html ?? ""), { timeout: 30_000 }).toContain(marker);
      await expect(fr.locator("body")).toContainText(marker);
    });

    await test.step("5. Configurar el botón con un enlace", async () => {
      const b = byType(await serverBlocks(page, slug), "button");
      await selectInCanvas(page, b.id);
      await inspector(page).getByLabel("Texto del botón").fill("Contáctanos");
      await inspector(page).getByRole("combobox", { name: "A dónde lleva" }).click();
      await page.getByRole("option", { name: /^Otra dirección/ }).click();
      await inspector(page).getByLabel("Dirección del enlace").fill("/contacto");
      await expect.poll(async () => byType(await serverBlocks(page, slug), "button")?.data, { timeout: 30_000 }).toMatchObject({ label: "Contáctanos", url: expect.stringContaining("contacto") });
    });

    await test.step("6. Subir una foto de muestra en el bloque de imagen", async () => {
      const im = byType(await serverBlocks(page, slug), "image");
      await selectInCanvas(page, im.id);
      await inspector(page).locator('input[type="file"]').first().setInputFiles({ name: "muestra-qa.png", mimeType: "image/png", buffer: pngMuestra() });
      await expect.poll(async () => byType(await serverBlocks(page, slug), "image")?.data?.url ?? "", { timeout: 60_000, message: "la foto subida debe quedar en el bloque" }).not.toBe("");
      const url = byType(await serverBlocks(page, slug), "image").data.url as string;
      console.log(`[cliente] foto subida: ${url.replace(/[?#].*/, "").slice(0, 80)}`);
      const alt = inspector(page).getByLabel(/Descripción de la imagen|Texto alternativo|Descripción/i).first();
      if (await alt.isVisible().catch(() => false)) await alt.fill("Foto de muestra del laboratorio");
    });

    await test.step("7. Reordenar con «Mover a…»", async () => {
      const before = (await serverBlocks(page, slug)).map((b) => b.type);
      const p = byType(await serverBlocks(page, slug), "pricing");
      await selectInCanvas(page, p.id);
      await inspector(page).getByRole("button", { name: "Mover a…" }).click();
      const items = page.getByRole("menuitem");
      await expect(items.first()).toBeVisible();
      const labels = await items.allInnerTexts();
      console.log(`[cliente] opciones de «Mover a…»: ${labels.join(" | ")}`);
      await items.first().click();
      await expect.poll(async () => (await serverBlocks(page, slug)).map((b) => b.type).join(), { timeout: 30_000, message: "el orden debe cambiar y guardarse" }).not.toBe(before.join());
      expect((await serverBlocks(page, slug)).length).toBe(before.length);
    });

    await test.step("8. Duplicar un bloque, eliminarlo y deshacerlo", async () => {
      await page.getByRole("tab", { name: "Estructura" }).click();
      const blocks = await serverBlocks(page, slug);
      const n0 = blocks.length;
      const idx = blocks.findIndex((b) => b.type === "text");
      await list(page).nth(idx).getByRole("button", { name: "Duplicar bloque" }).click();
      await expect(list(page)).toHaveCount(n0 + 1);
      await expect.poll(async () => (await serverBlocks(page, slug)).length, { timeout: 30_000 }).toBe(n0 + 1);
      await list(page).nth(idx + 1).getByRole("button", { name: "Eliminar bloque" }).click();
      await expect(list(page)).toHaveCount(n0);
      await page.getByRole("button", { name: "Deshacer", exact: true }).first().click();
      await expect(list(page), "Deshacer devuelve el bloque eliminado").toHaveCount(n0 + 1);
      await expect.poll(async () => (await serverBlocks(page, slug)).length, { timeout: 30_000 }).toBe(n0 + 1);
      // Se quita la copia otra vez y se deja la página como estaba
      await list(page).nth(idx + 1).getByRole("button", { name: "Eliminar bloque" }).click();
      await expect(list(page)).toHaveCount(n0);
      await expect.poll(async () => (await serverBlocks(page, slug)).length, { timeout: 30_000 }).toBe(n0);
    });

    await test.step("9. Guardar, cerrar y reabrir: todo sigue ahí", async () => {
      const save = page.getByRole("button", { name: "Guardar", exact: true });
      if (await save.isEnabled().catch(() => false)) await save.click();
      await expect.poll(async () => (await serverBlocks(page, slug)).length).toBe(base + 7);
      const snapshot = JSON.stringify((await serverBlocks(page, slug)).map((b) => b.type));
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      await page.getByRole("tab", { name: "Estructura" }).click({ timeout: 60_000 });
      await expect(list(page)).toHaveCount(base + 7, { timeout: 60_000 });
      expect(JSON.stringify((await serverBlocks(page, slug)).map((b) => b.type))).toBe(snapshot);
      const fr = await canvasReady(page, base + 7);
      await expect(fr.locator("body")).toContainText(marker);
    });

    await test.step("10. Vista previa del borrador", async () => {
      const [pv] = await Promise.all([context.waitForEvent("page"), page.getByRole("button", { name: "Vista previa", exact: true }).click()]);
      await pv.waitForLoadState("domcontentloaded");
      await expect(pv.locator("body")).toContainText(marker, { timeout: 60_000 });
      await pv.close();
    });

    const publish = async (label: RegExp) => {
      await page.getByRole("button", { name: label }).first().click();
      const dlg = page.getByRole("alertdialog").first();
      await expect(dlg).toBeVisible({ timeout: 20_000 });
      const go = dlg.getByRole("button", { name: /Publicar ahora/ });
      if (!(await go.isEnabled())) {
        const text = (await dlg.innerText()).replace(/\s+/g, " ");
        throw new Error(`«Publicar ahora» está desactivado para una persona que ha seguido el recorrido normal. Lo que dice el diálogo: ${text.slice(0, 900)}`);
      }
      await go.click();
      await expect(dlg).toBeHidden({ timeout: 60_000 });
    };

    await test.step("11. Publicar en el laboratorio (Publicar → Publicar ahora)", async () => {
      await publish(/^Publicar$/);
    });

    await test.step("12. Comprobar la página pública", async () => {
      const r = await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      expect(r?.status()).toBe(200);
      await expect(page.locator("body")).toContainText(marker, { timeout: 60_000 });
      await expect(page.getByRole("link", { name: "Contáctanos" }).first()).toHaveAttribute("href", /contacto/);
      await expect(page.locator("main img, body img").first()).toBeAttached();
    });

    await test.step("13. Corregir un texto después y volver a publicar", async () => {
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      const t = byType(await serverBlocks(page, slug), "text");
      const fr = await selectInCanvas(page, t.id);
      const ed = fr.locator(`[data-studio-block="${t.id}"] .studio-editable[data-placeholder="Escribe aquí el texto"]`).first();
      await ed.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type(corrected);
      await page.getByRole("tab", { name: "Añadir" }).click();
      await expect.poll(async () => JSON.stringify(byType(await serverBlocks(page, slug), "text")?.data?.html ?? ""), { timeout: 30_000 }).toContain(corrected);
      await publish(/^Volver a publicar$/);
      await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect(page.locator("body")).toContainText(corrected, { timeout: 60_000 });
      await expect(page.locator("body")).not.toContainText(marker);
    });

    await test.step("14. Retirar la página de la web desde Páginas", async () => {
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await page.getByLabel("Buscar páginas").fill(token);
      await page.getByRole("button", { name: new RegExp(`^Más opciones: .*${token}`) }).click({ timeout: 60_000 });
      await page.getByRole("menuitem", { name: "Retirar de la web" }).click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg).toBeVisible();
      await dlg.getByRole("button", { name: "Retirar de la web" }).click();
      await expect(dlg).toBeHidden({ timeout: 30_000 });
      await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect.poll(async () => (await page.locator("body").innerText()).includes(corrected), { timeout: 30_000, message: "la página retirada ya no debe verse" }).toBe(false);
    });
  } finally {
    if (created) await dispose(page, slug);
  }
});
