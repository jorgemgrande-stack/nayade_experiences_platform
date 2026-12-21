/**
 * ST-16 en navegador REMOTO: el inspector del campo de formulario muestra solo lo que corresponde a su tipo
 * (Opciones solo en desplegable/una opción/varias; Valor fijo solo en oculto; ajustes de archivo solo en archivo),
 * también al CAMBIAR el tipo, y lo escrito se guarda. Modo sencillo (sin «pro»). Página «qa-e2e-…» propia.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-remoto-formulario-inspector.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, rnd } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1568, height: 1000 } });
test.setTimeout(300_000);

const inspector = (page: Page) => page.locator("aside[aria-label='Inspector']");
const f = (kind: string, label: string, extra: Record<string, unknown> = {}) => ({ kind, label, placeholder: "", options: "", required: "off", role: "none", width: "full", value: "", showIf: "", showValue: "", help: "", accept: "pdf,jpg", maxMb: "5", widthTablet: "auto", widthMobile: "auto", ...extra });

const OPCIONES = "Opciones (una por línea)";
const VALOR = "Valor fijo (solo campos ocultos)";

test("ST-16: inspector contextual del campo (por tipo, al cambiar el tipo y guardado)", async ({ page }) => {
  const token = rnd();
  let slug = "";
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA inspector ${token}`, [{
      id: "f1", type: "form", style: { hideOn: [] },
      data: { title: "Contacto", intro: "", submitLabel: "Enviar", successMessage: "Gracias", redirectUrl: "", consent: "on",
        fields: [f("text", "Nombre"), f("select", "Tema", { options: "A\nB" }), f("hidden", "Origen", { value: "web" }), f("file", "Adjunto")] },
    }]));
    await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
    await dismissGuide(page);
    const fr = await canvasReady(page, 1);
    await fr.locator('[data-studio-block="f1"]').first().click({ position: { x: 12, y: 12 } });
    const ins = inspector(page);
    await expect(ins).toBeVisible({ timeout: 30_000 });
    const header = (name: string) => ins.getByRole("button", { name, exact: true });
    const count = (label: string) => ins.getByText(label, { exact: true }).count();
    const open = async (name: string) => {
      const h = header(name);
      await expect(h).toBeVisible({ timeout: 20_000 });
      if ((await h.getAttribute("aria-expanded")) !== "true") await h.click();
      await expect(h).toHaveAttribute("aria-expanded", "true");
    };

    await test.step("Texto corto: tipo, etiqueta y CRM sí; Opciones, Valor fijo y ajustes de archivo no", async () => {
      await open("Nombre");
      await expect(ins.getByLabel("Tipo de campo")).toBeVisible();
      await expect(ins.getByLabel("Pregunta o etiqueta")).toHaveValue("Nombre");
      await expect(ins.getByLabel("Dato del contacto para el CRM")).toBeVisible();
      expect(await count(OPCIONES)).toBe(0);
      expect(await count(VALOR)).toBe(0);
      expect(await count("Formatos permitidos")).toBe(0);
    });
    await test.step("Desplegable: «Opciones (una por línea)» sí, con sus opciones; Valor fijo no", async () => {
      await open("Tema");
      expect(await count(OPCIONES)).toBeGreaterThanOrEqual(1);
      await expect(ins.getByLabel(OPCIONES)).toHaveValue("A\nB");
      expect(await count(VALOR)).toBe(0);
    });
    await test.step("Oculto: «Valor fijo (solo campos ocultos)» sí (modo sencillo), Opciones no", async () => {
      await open("Origen");
      expect(await count(VALOR), "el valor fijo debe verse en modo sencillo").toBeGreaterThanOrEqual(1);
      await expect(ins.getByLabel(VALOR)).toHaveValue("web");
      expect(await count(OPCIONES)).toBe(0);
    });
    await test.step("Archivo: formatos y tamaño sí; Opciones, Valor fijo, CRM y texto de ayuda interno no", async () => {
      await open("Adjunto");
      expect(await count("Formatos permitidos")).toBeGreaterThanOrEqual(1);
      expect(await count("Tamaño máximo por archivo")).toBeGreaterThanOrEqual(1);
      expect(await count(OPCIONES)).toBe(0);
      expect(await count(VALOR)).toBe(0);
      expect(await count("Dato del contacto para el CRM")).toBe(0);
    });
    await test.step("Cambiar el tipo en vivo: Texto corto → Desplegable muestra Opciones; → Oculto muestra Valor fijo y quita Opciones; → Texto corto quita ambos", async () => {
      await open("Nombre");
      const kind = ins.getByLabel("Tipo de campo");
      const choose = async (name: string) => { await kind.click(); await page.getByRole("option", { name, exact: true }).click(); };
      await choose("Desplegable");
      await expect(ins.getByLabel(OPCIONES)).toBeVisible();
      expect(await count(VALOR)).toBe(0);
      await choose("Una opción (botones)");
      await expect(ins.getByLabel(OPCIONES)).toBeVisible();
      await choose("Varias opciones");
      await expect(ins.getByLabel(OPCIONES)).toBeVisible();
      await choose("Oculto (dato fijo)");
      await expect(ins.getByLabel(VALOR)).toBeVisible();
      await expect(ins.getByText(OPCIONES, { exact: true })).toHaveCount(0);
      await choose("Texto corto");
      await expect(ins.getByText(VALOR, { exact: true })).toHaveCount(0);
      await expect(ins.getByText(OPCIONES, { exact: true })).toHaveCount(0);
      for (const t of ["Texto largo", "Correo electrónico", "Teléfono", "Número", "Fecha", "Hora", "Casilla de sí/no"]) {
        await choose(t);
        await expect(ins.getByText(OPCIONES, { exact: true }), `«${t}» no lleva Opciones`).toHaveCount(0);
        await expect(ins.getByText(VALOR, { exact: true }), `«${t}» no lleva Valor fijo`).toHaveCount(0);
      }
    });
    await test.step("Lo escrito se guarda: las opciones del desplegable y el valor fijo llegan al servidor", async () => {
      await open("Tema");
      await ins.getByLabel(OPCIONES).fill("A\nB\nC");
      await open("Origen");
      await ins.getByLabel(VALOR).fill("landing-qa");
      await expect.poll(async () => {
        const fields = ((await editorBlocks(page, slug)).find((b) => b.id === "f1")?.data?.fields ?? []) as Array<{ label: string; options: string; value: string }>;
        return JSON.stringify({ o: fields.find((x) => x.label === "Tema")?.options, v: fields.find((x) => x.label === "Origen")?.value });
      }, { timeout: 45_000 }).toBe(JSON.stringify({ o: "A\nB\nC", v: "landing-qa" }));
    });
  } finally {
    if (slug) await dispose(page, slug);
  }
});

test("ST-16 (lienzo): pulsar un campo en el formulario del lienzo abre ese campo en el inspector", async ({ page }) => {
  const token = rnd();
  let slug = "";
  try {
    await login(page);
    ({ slug } = await createPage(page, `QA inspector lienzo ${token}`, [{
      id: "f1", type: "form", style: { hideOn: [] },
      data: { title: "Contacto", intro: "", submitLabel: "Enviar", successMessage: "Gracias", redirectUrl: "", consent: "on", fields: [f("text", "Nombre"), f("select", `Tema ${token}`, { options: "A\nB" })] },
    }]));
    await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
    await dismissGuide(page);
    const fr = await canvasReady(page, 1);
    await fr.getByText(`Tema ${token}`, { exact: true }).first().click({ force: true });
    const ins = inspector(page);
    await expect(ins).toBeVisible({ timeout: 30_000 });
    await expect(ins.getByRole("button", { name: `Tema ${token}`, exact: true })).toHaveAttribute("aria-expanded", "true", { timeout: 20_000 });
    await expect(ins.getByLabel(OPCIONES)).toBeVisible();
  } finally {
    if (slug) await dispose(page, slug);
  }
});
