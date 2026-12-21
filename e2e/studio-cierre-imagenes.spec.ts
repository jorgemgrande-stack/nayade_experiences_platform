/**
 * Cierre de Studio · ST-06 «Imágenes y metadatos» (#1470/#1389), en una empresa de LABORATORIO con administrador efímero.
 * Una imagen conserva su descripción (alt), su pie de foto y su encuadre; al CAMBIAR la imagen se retira lo que era de la
 * anterior, con aviso («Se han quitado …») y recuperable con Ctrl+Z. Se comprueba en un bloque Imagen y en un elemento de
 * carrusel, y se anota qué avisa el revisor antes de publicar una imagen sin descripción. Las páginas son «qa-e2e-img-…».
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cierre-imagenes.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { deflateSync } from "node:zlib";
import { test, expect, type Frame, type Page } from "@playwright/test";
import { createBlock } from "../shared/pageBlocks";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, rnd } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(540_000);

/** PNG de 64×64 con un degradado de un tono dado, generado aquí (sin ficheros ni datos reales). */
function png(tono: number): Buffer {
  const w = 64, h = 64;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 4 + tono) & 255; raw[o + 1] = (y * 4 + tono * 2) & 255; raw[o + 2] = tono; }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t: string, d: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const fileA = () => ({ name: "muestra-a.png", mimeType: "image/png", buffer: png(40) });
const fileB = () => ({ name: "muestra-b.png", mimeType: "image/png", buffer: png(200) });

const inspector = (page: Page) => page.locator("aside[aria-label='Inspector']");

async function selectInCanvas(page: Page, id: string): Promise<Frame> {
  const fr = await canvasReady(page, 1);
  await fr.locator(`[data-studio-block="${id}"]`).first().click({ position: { x: 12, y: 12 } });
  await expect(inspector(page)).toBeVisible({ timeout: 20_000 });
  return fr;
}

async function openStudio(page: Page, slug: string) {
  await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
  await dismissGuide(page);
  await expect(page.getByRole("tab", { name: "Añadir" })).toBeVisible({ timeout: 60_000 });
  await canvasReady(page, 1);
}

/** Ctrl+Z solo actúa con el foco fuera de los campos de texto: se suelta el foco como haría quien pulsa fuera. */
async function undo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press("Control+Z");
}

const imgBlock = (bs: any[]) => bs.find((b) => b.type === "image");
const carBlock = (bs: any[]) => bs.find((b) => b.type === "carousel");

test("ST-06: la imagen conserva su descripción, pie y encuadre; al cambiarla se retiran con aviso y Ctrl+Z los recupera", async ({ page }) => {
  const token = rnd();
  const slugs: string[] = [];
  const alt = `Descripción QA ${token}`;
  const caption = `Pie de foto QA ${token}`;
  const altCar = `Descripción carrusel QA ${token}`;
  let urlA = "";

  try {
    await login(page);
    const main = await createPage(page, `QA imagenes ${token}`, [createBlock("image"), createBlock("carousel")], "qa-e2e-img-");
    slugs.push(main.slug);
    expect(main.save.status, main.save.error ?? main.save.raw).toBe(200);
    const slug = main.slug;
    let imageId = imgBlock(await editorBlocks(page, slug)).id as string;
    const carouselId = carBlock(await editorBlocks(page, slug)).id as string;

    await test.step("1a. Bloque Imagen: subir una foto, escribir descripción y pie, elegir un encuadre", async () => {
      await openStudio(page, slug);
      await selectInCanvas(page, imageId);
      await inspector(page).locator('input[type="file"]').first().setInputFiles(fileA());
      await expect.poll(async () => imgBlock(await editorBlocks(page, slug))?.data?.url ?? "", { timeout: 60_000 }).not.toBe("");
      urlA = imgBlock(await editorBlocks(page, slug)).data.url;
      await inspector(page).getByLabel("Descripción de la imagen", { exact: true }).fill(alt);
      await inspector(page).getByLabel("Pie de foto (opcional)", { exact: true }).fill(caption);
      const focal = inspector(page).locator('button[aria-label^="Punto focal:"]').first();
      await expect(focal, "el encuadre aparece al haber foto").toBeVisible({ timeout: 20_000 });
      await focal.focus();
      await page.keyboard.press("Shift+ArrowRight");
      await page.keyboard.press("Shift+ArrowRight");
      await expect.poll(async () => JSON.stringify(imgBlock(await editorBlocks(page, slug))?.data?.framing ?? null), { timeout: 30_000, message: "el encuadre debe guardarse" }).not.toBe("null");
      await expect.poll(async () => { const d = imgBlock(await editorBlocks(page, slug))?.data; return `${d?.alt}|${d?.caption}`; }, { timeout: 30_000 }).toBe(`${alt}|${caption}`);
      const d = imgBlock(await editorBlocks(page, slug)).data;
      console.log(`[imagenes] guardado: framing=${JSON.stringify(d.framing)} focusX=${d.focusX} focusY=${d.focusY}`);
      const save = page.getByRole("button", { name: "Guardar", exact: true });
      if (await save.isEnabled().catch(() => false)) await save.click();
    });

    await test.step("1b. Guardar, cerrar y reabrir: cms.pageEditor y el inspector conservan descripción, pie y encuadre", async () => {
      const before = imgBlock(await editorBlocks(page, slug)).data;
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      const after = imgBlock(await editorBlocks(page, slug)).data;
      expect(after.alt).toBe(alt);
      expect(after.caption).toBe(caption);
      expect(after.url).toBe(urlA);
      expect(after.framing).toEqual(before.framing);
      expect(after.framing, "el encuadre elegido sigue guardado").toBeTruthy();
      await openStudio(page, slug);
      await selectInCanvas(page, imageId);
      await expect(inspector(page).getByLabel("Descripción de la imagen", { exact: true })).toHaveValue(alt);
      await expect(inspector(page).getByLabel("Pie de foto (opcional)", { exact: true })).toHaveValue(caption);
      const focal = inspector(page).locator('button[aria-label^="Punto focal:"]').first();
      await expect(focal).toBeVisible();
      const label = (await focal.getAttribute("aria-label")) ?? "";
      console.log(`[imagenes] tras reabrir: ${label}`);
      expect(label, "el punto focal reabierto no es el de serie 50/50").not.toMatch(/50 % horizontal y 50 % vertical/);
    });

    await test.step("1c. Publicar y comprobar la web pública: alt del <img>, figcaption y la imagen carga", async () => {
      await page.getByRole("button", { name: /^Publicar$/ }).first().click();
      const dlg = page.getByRole("alertdialog").first();
      await expect(dlg).toBeVisible({ timeout: 20_000 });
      const go = dlg.getByRole("button", { name: /Publicar ahora/ });
      if (!(await go.isEnabled())) throw new Error(`«Publicar ahora» desactivado: ${(await dlg.innerText()).replace(/\s+/g, " ").slice(0, 600)}`);
      await go.click();
      await expect(dlg).toBeHidden({ timeout: 60_000 });
      const r = await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      expect(r?.status()).toBe(200);
      const img = page.locator("figure img").first();
      await expect(img).toHaveAttribute("alt", alt, { timeout: 60_000 });
      await expect(page.locator("figure figcaption").first()).toHaveText(caption);
      await img.scrollIntoViewIfNeeded();
      await expect.poll(async () => img.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 30_000, message: "la imagen publicada debe cargar (naturalWidth>0)" }).toBeGreaterThan(0);
      const w = await img.evaluate((el: HTMLImageElement) => el.naturalWidth);
      console.log(`[imagenes] web pública: alt correcto, figcaption correcto, naturalWidth=${w}, objectPosition=${await img.evaluate((el) => getComputedStyle(el).objectPosition)}`);
    });

    await test.step("2. Cambiar la imagen: se retiran descripción, pie y encuadre, aparece el aviso y Ctrl+Z los recupera", async () => {
      await openStudio(page, slug);
      await selectInCanvas(page, imageId);
      await inspector(page).locator('input[type="file"]').first().setInputFiles(fileB());
      await expect.poll(async () => imgBlock(await editorBlocks(page, slug))?.data?.url ?? "", { timeout: 60_000 }).not.toBe(urlA);
      const toast = page.getByText(/Se han quitado .* de la imagen anterior/).first();
      await expect(toast, "aviso de lo retirado").toBeVisible({ timeout: 20_000 });
      const msg = (await toast.innerText()).replace(/\s+/g, " ");
      console.log(`[imagenes] aviso: ${msg}`);
      expect(msg).toContain("la descripción");
      expect(msg).toContain("el pie de foto");
      expect(msg).toContain("el encuadre");
      expect(msg).toContain("Ctrl+Z");
      await expect.poll(async () => { const d = imgBlock(await editorBlocks(page, slug))?.data; return `${d?.alt ?? ""}|${d?.caption ?? ""}|${d?.framing ? "con" : "sin"}`; }, { timeout: 30_000, message: "lo de la imagen anterior debe haberse retirado" }).toBe("||sin");
      await expect(inspector(page).getByLabel("Descripción de la imagen", { exact: true })).toHaveValue("");
      await undo(page);
      await expect.poll(async () => { const d = imgBlock(await editorBlocks(page, slug))?.data; return `${d?.url === urlA}|${d?.alt}|${d?.caption}|${d?.framing ? "con" : "sin"}`; }, { timeout: 30_000, message: "Ctrl+Z debe devolver imagen, descripción, pie y encuadre" }).toBe(`true|${alt}|${caption}|con`);
    });

    await test.step("3. Elemento de carrusel: foto y descripción; cambiar la foto retira la descripción, avisa y Ctrl+Z la recupera", async () => {
      await selectInCanvas(page, carouselId);
      await inspector(page).getByRole("button", { name: "Añadir imagen" }).first().click();
      await inspector(page).locator('input[type="file"]').first().setInputFiles(fileA());
      await expect.poll(async () => carBlock(await editorBlocks(page, slug))?.data?.images?.[0]?.url ?? "", { timeout: 60_000 }).not.toBe("");
      const urlC = carBlock(await editorBlocks(page, slug)).data.images[0].url;
      await inspector(page).getByLabel("Descripción de la imagen 1", { exact: true }).fill(altCar);
      await expect.poll(async () => carBlock(await editorBlocks(page, slug))?.data?.images?.[0]?.alt, { timeout: 30_000 }).toBe(altCar);
      await inspector(page).locator('input[type="file"]').first().setInputFiles(fileB());
      await expect.poll(async () => carBlock(await editorBlocks(page, slug))?.data?.images?.[0]?.url ?? "", { timeout: 60_000 }).not.toBe(urlC);
      const toast = page.getByText(/Se han quitado .* de la imagen anterior/).first();
      await expect(toast).toBeVisible({ timeout: 20_000 });
      const msg = (await toast.innerText()).replace(/\s+/g, " ");
      console.log(`[imagenes] aviso carrusel: ${msg}`);
      expect(msg).toContain("la descripción");
      await expect.poll(async () => carBlock(await editorBlocks(page, slug))?.data?.images?.[0]?.alt ?? "", { timeout: 30_000, message: "la descripción del elemento anterior debe retirarse" }).toBe("");
      await undo(page);
      await expect.poll(async () => { const i = carBlock(await editorBlocks(page, slug))?.data?.images?.[0]; return `${i?.url === urlC}|${i?.alt}`; }, { timeout: 30_000, message: "Ctrl+Z debe devolver foto y descripción" }).toBe(`true|${altCar}`);
    });

    await test.step("4. Imagen sin descripción: qué avisa el revisor antes de publicar (observación, no fallo)", async () => {
      const second = await createPage(page, `QA imagen sin alt ${token}`, [{ ...createBlock("image"), data: { ...createBlock("image").data, url: urlA, alt: "", caption: "" } }], "qa-e2e-img-");
      slugs.push(second.slug);
      expect(second.save.status, second.save.error ?? second.save.raw).toBe(200);
      await openStudio(page, second.slug);
      await page.getByRole("button", { name: /^Publicar$/ }).first().click();
      const dlg = page.getByRole("alertdialog").first();
      await expect(dlg).toBeVisible({ timeout: 20_000 });
      const review = dlg.getByRole("region", { name: "Cosas que conviene revisar" });
      const hasReview = await review.isVisible().catch(() => false);
      const text = hasReview ? (await review.innerText()).replace(/\s+/g, " ") : "";
      console.log(`[imagenes] OBSERVACION revisor con imagen sin descripcion: ${hasReview ? `avisa: ${text}` : "NO muestra «Conviene revisar»; no hay aviso por falta de descripción"}`);
      console.log(`[imagenes] OBSERVACION menciona descripcion: ${/descripci/i.test(text)}`);
      await dlg.getByRole("button", { name: "Seguir editando" }).click();
    });
  } finally {
    for (const s of slugs) await dispose(page, s);
  }
});
