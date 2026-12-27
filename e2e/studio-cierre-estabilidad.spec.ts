/**
 * Cierre de Studio · estabilidad, en una empresa de LABORATORIO con administrador efímero. Mide (en laboratorio, no con
 * usuarios reales) la carga del panel, la apertura del editor, el guardado, LCP/CLS y una interacción, y recoge errores
 * de consola y de red. Crea páginas «qa-e2e-estab-…»; la que publica la retira y todas se borran al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cierre-estabilidad.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { test, expect, type Frame, type Page } from "@playwright/test";
import { createBlock } from "../shared/pageBlocks";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const OBSERVER = `(() => {
  const m = (window.__qa = { lcp: 0, cls: 0 });
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) m.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) m.cls += e.value; }).observe({ type: "layout-shift", buffered: true }); } catch {}
})();`;

const ms = (n: number) => Math.round(n);
const rows: string[] = [];
function note(name: string, value: number | string) {
  const v = typeof value === "number" ? `${ms(value)} ms` : value;
  rows.push(`${name}=${v}`);
  console.log(`[estabilidad] ${name} = ${v}`);
  test.info().annotations.push({ type: name, description: String(v) });
}
async function vitals(fr: Frame): Promise<{ lcp: number; cls: number } | null> {
  return fr.evaluate(() => (window as any).__qa ?? null).catch(() => null);
}
const blocksFor = (tag: string) => {
  const t = (id: string, html: string) => ({ ...createBlock("text"), id, data: { title: "", html: `<p>${html}</p>`, align: "left" } });
  return [
    t("e1", `${tag} uno`), t("e2", `${tag} dos`),
    { ...createBlock("heading"), id: "e3", data: { ...createBlock("heading").data, title: `${tag} titular` } },
    createBlock("cta"), createBlock("features"), createBlock("faq"), createBlock("stats"), createBlock("pricing"),
    createBlock("button"), createBlock("tabs"), createBlock("accordion"), createBlock("timeline"),
  ];
};

test("estabilidad: panel, editor, cambio de página, guardado, vista previa, LCP/CLS e interacción", async ({ page, context }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const badResponses: string[] = [];
  const watch = (p: Page) => {
    p.on("console", (m) => { if (m.type() === "error") consoleErrors.push(`${m.text().slice(0, 200)} @ ${m.location().url.replace(/\?.*/, "")}`); });
    p.on("pageerror", (e) => pageErrors.push(String(e.message).slice(0, 300)));
    p.on("response", (r) => { if (r.status() >= 400 && !/\/_corp\/context/.test(r.url())) badResponses.push(`${r.status()} ${r.request().method()} ${r.url().replace(/\?.*/, "").slice(0, 160)}`); });
  };
  watch(page);
  context.on("page", watch);
  await context.addInitScript(OBSERVER);
  const tag = "QA estab " + Math.random().toString(36).slice(2, 6);
  const slugs: string[] = [];

  try {
    await login(page);

    // 1. Panel: contenido real, no login ni pantalla vacía
    let t0 = performance.now();
    await page.goto("/admin", { waitUntil: "domcontentloaded" });
    await expect.poll(async () => (await page.locator("body").innerText()).trim().length, { timeout: 60_000 }).toBeGreaterThan(200);
    note("carga_admin", performance.now() - t0);
    expect(new URL(page.url()).pathname, "no debe redirigir a /login").not.toMatch(/\/login/);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);

    // 2. /admin/studio/seguridad
    t0 = performance.now();
    await page.goto("/admin/studio/seguridad", { waitUntil: "domcontentloaded" });
    await expect.poll(async () => (await page.locator("body").innerText()).trim().length, { timeout: 60_000 }).toBeGreaterThan(100);
    note("carga_studio_seguridad", performance.now() - t0);
    expect(new URL(page.url()).pathname).not.toMatch(/\/login/);
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    note("studio_seguridad_texto", (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 120));

    // 3. Dos páginas con contenido
    const A = await createPage(page, `${tag} A`, blocksFor(`${tag} A`), "qa-e2e-estab-");
    const B = await createPage(page, `${tag} B`, blocksFor(`${tag} B`), "qa-e2e-estab-");
    slugs.push(A.slug, B.slug);
    expect(A.save.status, A.save.error).toBe(200);
    expect(B.save.status, B.save.error).toBe(200);

    // 4. Apertura del editor
    t0 = performance.now();
    await page.goto("/admin/studio/" + A.slug, { waitUntil: "domcontentloaded" });
    await dismissGuide(page);
    await expect(page.getByRole("tab", { name: "Estructura" })).toBeVisible({ timeout: 60_000 });
    note("editor_panel_visible", performance.now() - t0);
    const fr = await canvasReady(page, 5);
    note("editor_lienzo_con_bloques", performance.now() - t0);
    await page.getByRole("tab", { name: "Estructura" }).click();
    await expect(page.locator("ol[aria-label='Bloques de la página'] > li").first()).toBeVisible();
    note("editor_listo_para_editar", performance.now() - t0);
    await page.waitForTimeout(3000);
    const cv = await vitals(fr);
    note("lienzo_LCP", cv ? `${ms(cv.lcp)} ms` : "no disponible");
    note("lienzo_CLS", cv ? cv.cls.toFixed(4) : "no disponible");

    // 5. Interacción representativa: clic en un bloque del lienzo → inspector visible
    const first = (await editorBlocks(page, A.slug))[0];
    t0 = performance.now();
    await fr.locator(`[data-studio-block="${first.id}"]`).click({ position: { x: 20, y: 10 } });
    await expect(page.locator("aside[aria-label='Inspector']")).toBeVisible({ timeout: 20_000 });
    note("interaccion_clic_bloque_a_inspector", performance.now() - t0);

    // 6. Autoguardado: duplicar un bloque y esperar a que el servidor lo tenga
    const before = (await editorBlocks(page, A.slug)).length;
    t0 = performance.now();
    await page.getByRole("tab", { name: "Estructura" }).click();
    await page.locator("ol[aria-label='Bloques de la página'] > li").first().getByRole("button", { name: "Duplicar bloque" }).click();
    await expect.poll(async () => (await editorBlocks(page, A.slug)).length, { timeout: 30_000, intervals: [250, 500, 1000] }).toBe(before + 1);
    note("autoguardado_hasta_persistir", performance.now() - t0);

    // 7. Cambiar a otra página desde «Sitio» y volver
    t0 = performance.now();
    await page.getByRole("tab", { name: "Sitio" }).click();
    await page.getByRole("button", { name: new RegExp(`^${tag} B`) }).first().click();
    await expect.poll(async () => {
      const f = page.frames().find((x) => x !== page.mainFrame());
      return f ? (await f.locator("body").innerText().catch(() => "")).includes(`${tag} B uno`) : false;
    }, { timeout: 60_000 }).toBe(true);
    note("cambio_de_pagina_a_B", performance.now() - t0);
    await page.getByRole("tab", { name: "Sitio" }).click();
    t0 = performance.now();
    await page.getByRole("button", { name: new RegExp(`^${tag} A`) }).first().click();
    await expect.poll(async () => {
      const f = page.frames().find((x) => x !== page.mainFrame());
      return f ? (await f.locator("body").innerText().catch(() => "")).includes(`${tag} A uno`) : false;
    }, { timeout: 60_000 }).toBe(true);
    note("cambio_de_pagina_a_A", performance.now() - t0);
    expect((await editorBlocks(page, A.slug)).length, "al volver a A sigue con su duplicado").toBe(before + 1);

    // 8. Vista previa del administrador
    t0 = performance.now();
    const pv = await context.newPage();
    watch(pv);
    const resp = await pv.goto(`/admin/cms/paginas/vista-previa/${A.slug}`, { waitUntil: "domcontentloaded" });
    expect(resp?.status()).toBe(200);
    await expect(pv.locator("body")).toContainText(`${tag} A uno`, { timeout: 60_000 });
    note("vista_previa_visible", performance.now() - t0);
    await pv.close();

    // 9. Página pública: LCP y CLS
    const pub = await trpc(page, "cms.publishPage", { slug: B.slug });
    expect(pub.status, pub.error ?? pub.raw).toBe(200);
    const pp = await context.newPage();
    watch(pp);
    t0 = performance.now();
    const pr = await pp.goto("/" + B.slug, { waitUntil: "domcontentloaded" });
    expect(pr?.status()).toBe(200);
    await expect(pp.locator("body")).toContainText(`${tag} B uno`, { timeout: 60_000 });
    note("publica_texto_visible", performance.now() - t0);
    await pp.waitForTimeout(3000);
    const pubv = await vitals(pp.mainFrame());
    note("publica_LCP", pubv ? `${ms(pubv.lcp)} ms` : "no disponible");
    note("publica_CLS", pubv ? pubv.cls.toFixed(4) : "no disponible");
    await pp.close();
  } finally {
    for (const s of slugs) await dispose(page, s);
    note("errores_consola", String(consoleErrors.length));
    note("errores_pagina", String(pageErrors.length));
    note("respuestas_>=400", String(badResponses.length));
    for (const e of [...new Set(consoleErrors)].slice(0, 25)) console.log(`[estabilidad] consola: ${e}`);
    for (const e of [...new Set(pageErrors)].slice(0, 25)) console.log(`[estabilidad] pageerror: ${e}`);
    for (const e of [...new Set(badResponses)].slice(0, 40)) console.log(`[estabilidad] red: ${e}`);
    console.log("[estabilidad] RESUMEN " + rows.join(" | "));
  }
  expect(pageErrors, "excepciones no capturadas en la página").toEqual([]);
  expect(badResponses.filter((r) => /^5\d\d /.test(r)), "respuestas 5xx").toEqual([]);
});
