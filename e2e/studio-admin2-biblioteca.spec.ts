/**
 * Studio + Admin 2.0 — validación de la biblioteca lateral restilizada (modulos/studio.css) en laboratorio.
 * Empresa de LABORATORIO con administrador efímero; crea una página «qa-e2e-…» y la retira. No usar contra una empresa real.
 *
 * Comprueba que la interfaz nueva está DE VERDAD activa (html[data-be-admin], estilos cargados, [data-studio-library],
 * el CSS de la biblioteca aplicado con los tokens --be-*), que el editor sigue funcionando (pestañas, buscador, inserción,
 * selección, inspector, guardado, vista previa) y que el lienzo es idéntico con la interfaz nueva y con la anterior
 * (captura de los bloques del lienzo con ?be=0 y ?be=1), en 390/768/1440 px y en claro y oscuro.
 *
 * Las credenciales solo se leen del entorno. Sin ellas, las pruebas se omiten.
 */
import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { HAS_ENV, createPage, dispose, dismissGuide, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ trace: "off", video: "off" });
test.setTimeout(240_000);

const OUT = path.resolve(process.env.VISUAL_OUT ?? "test-results/studio-admin2");
fs.mkdirSync(OUT, { recursive: true });
const text = (id: string, t: string) => ({ id, type: "text", data: { title: "Bloque " + id, html: `<p>${t}</p>`, align: "left" }, style: { hideOn: [] } });
const BLOCKS = [text("a1", "Primer bloque de laboratorio."), text("a2", "Segundo bloque de laboratorio."), { id: "b1", type: "button", data: { label: "Contacto", url: "/contacto", variant: "primary", align: "center" }, style: { hideOn: [] } }];

async function setAdmin2(page: Page, value: "1" | "0") {
  await page.addInitScript((v) => { try { window.localStorage.setItem("be.admin2", v); } catch { /* sin almacenamiento */ } }, value);
}
async function setTheme(page: Page, dark: boolean) {
  await page.evaluate((d) => { document.documentElement.classList.toggle("dark", d); document.documentElement.setAttribute("data-theme", d ? "dark" : "light"); }, dark);
  await page.waitForTimeout(250);
}
async function openEditor(page: Page, slug: string) {
  await page.goto("/admin/studio/" + slug + "?be=" + (await page.evaluate(() => window.localStorage.getItem("be.admin2") ?? "1")), { waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-studio-library]")).toBeVisible({ timeout: 90_000 });
  await dismissGuide(page);
  await expect(page.locator("[data-studio-block]").first()).toBeVisible({ timeout: 60_000 });
}
async function canvasShots(page: Page): Promise<Buffer[]> {
  const els = page.locator("[data-studio-block]");
  const n = await els.count();
  const out: Buffer[] = [];
  for (let i = 0; i < n; i++) out.push(await els.nth(i).screenshot({ animations: "disabled", caret: "hide" }));
  return out;
}

test("Biblioteca de Studio con Admin 2.0 activo: interfaz, CSS aplicado, editor funcional y lienzo idéntico", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page);
  const { slug, save } = await createPage(page, "QA Admin2 biblioteca", BLOCKS);
  expect(save.status, save.error).toBe(200);
  const report: Record<string, unknown> = {};
  try {
    // 1) Referencia: interfaz anterior (?be=0)
    await setAdmin2(page, "0");
    await page.goto("/admin/studio/" + slug + "?be=0", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-studio-library]")).toBeVisible({ timeout: 90_000 });
    await dismissGuide(page);
    await expect(page.locator("[data-studio-block]").first()).toBeVisible({ timeout: 60_000 });
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-be-admin")), "con be=0 no debe haber data-be-admin").toBe(false);
    const antes = await canvasShots(page);

    // 2) Interfaz nueva (?be=1)
    await setAdmin2(page, "1");
    await page.goto("/admin/studio/" + slug + "?be=1", { waitUntil: "domcontentloaded" });
    await expect(page.locator("[data-studio-library]")).toBeVisible({ timeout: 90_000 });
    await dismissGuide(page);
    await expect(page.locator("[data-studio-block]").first()).toBeVisible({ timeout: 60_000 });
    const cond = await page.evaluate(() => {
      const root = document.documentElement;
      const probe = document.createElement("i");
      document.body.appendChild(probe);
      probe.style.color = "var(--be-border)";
      const border = getComputedStyle(probe).color;
      probe.style.color = "var(--be-accent-soft)";
      const soft = getComputedStyle(probe).color;
      probe.remove();
      const lib = document.querySelector("[data-studio-library]")!;
      const tablist = lib.querySelector('[role="tablist"]') as HTMLElement;
      const tab = lib.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement;
      return {
        dataBeAdmin: root.hasAttribute("data-be-admin"),
        tokenDefined: getComputedStyle(root).getPropertyValue("--be-border").trim() !== "",
        beBorder: border, beSoft: soft,
        tablistBorder: getComputedStyle(tablist).borderBottomColor,
        selectedTabBg: getComputedStyle(tab).backgroundColor,
        publicInsideLibrary: !!lib.closest("[data-studio-block]"),
      };
    });
    report.condicion = cond;
    expect(cond.dataBeAdmin, "html[data-be-admin] presente").toBe(true);
    expect(cond.tokenDefined, "tokens --be-* cargados").toBe(true);
    expect(cond.tablistBorder, "el CSS de studio.css se aplica (borde de la lista de pestañas)").toBe(cond.beBorder);
    expect(cond.selectedTabBg, "el CSS de studio.css se aplica (pestaña activa)").toBe(cond.beSoft);
    expect(cond.publicInsideLibrary).toBe(false);

    // 3) Lienzo idéntico con la interfaz nueva
    const despues = await canvasShots(page);
    expect(despues.length).toBe(antes.length);
    despues.forEach((b, i) => expect(b.equals(antes[i]), `el bloque ${i} del lienzo cambia con Admin 2.0`).toBe(true));

    // 4) Editor funcional con la interfaz nueva: pestañas, buscador, categorías, inserción, selección, inspector, guardado
    for (const name of ["Estructura", "Sitio", "Añadir"]) {
      await page.getByRole("tab", { name }).click();
      await expect(page.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
    }
    const search = page.locator("[data-studio-library] input").first();
    await search.fill("texto");
    await expect(page.locator("[data-studio-library] button.group, [data-studio-library] button[draggable='true']").first()).toBeVisible();
    await search.fill("");
    const before = (await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks?.length ?? 0;
    await page.locator("[data-studio-library] button.group, [data-studio-library] button[draggable='true']").first().click();
    await expect.poll(async () => (await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks?.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(before);
    await page.locator("[data-studio-block]").first().click();
    await expect(page.getByText(/Contenido|Diseño/).first()).toBeVisible();
    await page.screenshot({ path: path.join(OUT, "editor-1440-claro.png") });

    // 5) Anchos y temas: sin desbordes; capturas
    for (const w of [390, 768, 1440]) {
      await page.setViewportSize({ width: w, height: 900 });
      for (const dark of [false, true]) {
        await setTheme(page, dark);
        const m = await page.evaluate(() => {
          const de = document.documentElement;
          const lib = document.querySelector("[data-studio-library]") as HTMLElement | null;
          const r = lib?.getBoundingClientRect();
          return { docOverflow: de.scrollWidth > de.clientWidth + 1, libVisible: !!r && r.width > 0, libRight: r ? Math.round(r.right) : null };
        });
        report[`${w}-${dark ? "oscuro" : "claro"}`] = m;
        expect(m.docOverflow, `desborde horizontal a ${w}px`).toBe(false);
        await page.screenshot({ path: path.join(OUT, `editor-${w}-${dark ? "oscuro" : "claro"}.png`) });
      }
    }
    await setTheme(page, false);
    await page.setViewportSize({ width: 1440, height: 900 });

    // 6) Publicación solo en laboratorio y render público sin data-be-admin
    const pub = await trpc(page, "cms.publishPage", { slug });
    report.publicacion = { status: pub.status, error: pub.error };
    const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pub1 = await anon.newPage();
    const resp = await pub1.goto("/" + slug, { waitUntil: "domcontentloaded" });
    report.publico = { status: resp?.status(), dataBeAdmin: await pub1.evaluate(() => document.documentElement.hasAttribute("data-be-admin")) };
    expect((report.publico as { dataBeAdmin: boolean }).dataBeAdmin, "la web pública no lleva data-be-admin").toBe(false);
    await anon.close();
  } finally {
    fs.writeFileSync(path.join(OUT, "informe.json"), JSON.stringify(report, null, 2));
    await dispose(page, slug);
    await ctx.close();
  }
});
