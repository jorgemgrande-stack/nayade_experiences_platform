/**
 * CAP-06 · Lista filtrable de Elephant Studio, en una empresa de LABORATORIO con administrador efímero.
 * Crea una página «qa-e2e-…» con 62 elementos SINTÉTICOS en 6 grupos (y un segundo bloque cerrado con anclas) y la retira al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cap06-filtro.spec.ts
 *
 * Datos inventados para la prueba; ninguno procede de un catálogo real. Las credenciales solo se leen del entorno.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, openStructure, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const GROUPS = ["Grupo A", "Grupo B", "Grupo C", "Grupo D", "Grupo E", "Grupo F"];
const TYPES = ["Módulo", "Servicio", "Curso"];
const MODES = ["Incluido", "Opcional"];
// 62 elementos: i % 6 reparte los grupos (11, 11, 10, 10, 10, 10). Dos llevan texto propio para probar la búsqueda sin tildes.
const ITEMS = Array.from({ length: 62 }, (_, i) => ({
  group: GROUPS[i % 6],
  title: i === 7 ? "Gestión de pedidos" : i === 20 ? "Año nuevo" : `Elemento ${i}`,
  text: i === 7 ? "Texto de prueba" : "",
  type: TYPES[i % 3],
  mode: MODES[i % 2],
  tags: i === 7 ? "etiqueta-siete, otra" : "",
  linkUrl: i === 0 ? "/contacto" : "",
  linkLabel: i === 0 ? "Ver elemento cero" : "",
}));
const BLOCKS = [
  { id: "fl1", type: "filter_list", style: { hideOn: [] }, data: { title: "Lista de laboratorio", intro: "", typeLabel: "Tipo", modeLabel: "Modalidad", layout: "grid", showIndex: "on", startOpen: "open", anchorPrefix: "productos-", items: ITEMS } },
  {
    id: "fl2", type: "filter_list", style: { hideOn: [] },
    data: {
      title: "Segunda lista", intro: "", typeLabel: "Tipo", modeLabel: "Modalidad", layout: "list", showIndex: "off", startOpen: "closed", anchorPrefix: "impl-productos-",
      items: [
        { group: "Implantación A", title: "Alfa uno", text: "", type: "", mode: "", tags: "", linkUrl: "", linkLabel: "" },
        { group: "Implantación A", title: "Alfa dos", text: "", type: "", mode: "", tags: "", linkUrl: "", linkLabel: "" },
        { group: "Implantación B", title: "Beta uno", text: "", type: "", mode: "", tags: "", linkUrl: "", linkLabel: "" },
      ],
    },
  },
];

const list = (p: Page) => p.getByTestId("lista-filtrable").first();
const counter = (p: Page) => list(p).getByTestId("lista-contador");
const cards = (p: Page) => list(p).getByTestId("lista-elemento");

async function exercise(page: Page, where: string, withUrl: boolean) {
  const root = list(page);
  await expect(root, where).toBeVisible({ timeout: 60_000 });
  await expect(cards(page), where).toHaveCount(62);
  await expect(root.getByTestId("lista-grupo"), where).toHaveCount(6);
  await expect(counter(page)).toHaveText("Mostrando 62 de 62");
  await expect(counter(page)).toHaveAttribute("aria-live", "polite");
  await expect(root.getByTestId("lista-grupo-contador").first()).toHaveText("11");
  await expect(root.getByTestId("lista-grupo-contador").nth(2)).toHaveText("10");
  await expect(root.getByTestId("lista-indice-enlace")).toHaveCount(6);
  await expect(root.getByRole("link", { name: "Ver elemento cero", exact: true })).toBeVisible();

  // Búsqueda sin tildes ni mayúsculas
  const q = root.getByTestId("lista-buscar");
  await q.fill("gestion");
  await expect(counter(page)).toHaveText("Mostrando 1 de 62");
  await q.fill("GESTIÓN PEDIDOS");
  await expect(counter(page)).toHaveText("Mostrando 1 de 62");
  await q.fill("etiqueta-siete");
  await expect(counter(page)).toHaveText("Mostrando 1 de 62");
  await q.fill("ano");
  await expect(counter(page)).toHaveText("Mostrando 1 de 62");
  await expect(cards(page).first()).toContainText("Año nuevo");
  if (withUrl) expect(page.url()).toContain("q=ano");
  // Estado vacío con acción «limpiar filtros»
  await q.fill("zzzz");
  await expect(root.getByTestId("lista-vacia")).toBeVisible();
  await expect(counter(page)).toHaveText("Mostrando 0 de 62");
  await root.getByTestId("lista-limpiar-vacia").click();
  await expect(cards(page)).toHaveCount(62);
  await expect(q).toHaveValue("");
  if (withUrl) expect(page.url()).not.toContain("q=");

  // Filtros por tipo y modalidad (desplegables nativos con etiqueta)
  await root.getByLabel("Tipo", { exact: true }).selectOption("Módulo");
  await expect(counter(page)).toHaveText("Mostrando 21 de 62");
  await root.getByLabel("Modalidad", { exact: true }).selectOption("Incluido");
  await expect(counter(page)).toHaveText("Mostrando 11 de 62");
  await expect(root.getByTestId("lista-grupo-contador").first()).toHaveText("11 de 11");
  if (withUrl) {
    const u = new URL(page.url());
    expect(u.searchParams.get("tipo")).toBe("Módulo");
    expect(u.searchParams.get("modalidad")).toBe("Incluido");
  }
  await root.getByTestId("lista-limpiar").click();
  await expect(counter(page)).toHaveText("Mostrando 62 de 62");
  if (withUrl) expect(page.url()).not.toMatch(/tipo=|modalidad=/);
}

/** Elementos que se salen de la ventana por la derecha (se ignora el cajón fijo del carrito de la web pública) */
const offenders = (p: Page, scope: "page" | "block") => p.evaluate((scopeName) => {
  const root = scopeName === "block" ? document.querySelector('[data-testid="lista-filtrable"]')! : document.body;
  const out: string[] = [];
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (scopeName === "page" && el.closest(".fixed")) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > window.innerWidth + 1) out.push(`${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").slice(0, 60)} right=${Math.round(r.right)}`);
    if (out.length >= 6) break;
  }
  return { page: document.documentElement.scrollWidth - window.innerWidth, out };
}, scope);

async function widths(page: Page, where: string, strictPage: boolean) {
  for (const w of [390, 768, 1366, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: 900 });
    await expect(list(page)).toBeVisible();
    const blk = await offenders(page, "block");
    expect(blk.out, `${where}: la lista se sale de la ventana a ${w} px`).toEqual([]);
    const pg = await offenders(page, "page");
    if (strictPage) expect(pg.out, `${where}: algo de la página se sale de la ventana a ${w} px`).toEqual([]);
    else if (pg.page > 1) test.info().annotations.push({ type: `desborde-${where}-${w}`, description: `${pg.page}px: ${pg.out.join(" | ")}` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("CAP-06: lista filtrable — editor, vista previa, guardado y web pública", async ({ page }) => {
  await login(page);
  const { slug, save } = await createPage(page, "QA e2e lista filtrable", BLOCKS);
  try {
    expect(save.status, save.error ?? save.raw).toBe(200);

    // Persistencia: 62 elementos, 6 grupos y el prefijo de anclas tal como se escribieron
    const saved = await editorBlocks(page, slug);
    const fl = saved.find((b) => b.id === "fl1").data;
    expect(fl.items).toHaveLength(62);
    expect(new Set(fl.items.map((i: any) => i.group)).size).toBe(6);
    expect(fl.anchorPrefix).toBe("productos-");
    expect(fl.items[7]).toMatchObject({ title: "Gestión de pedidos", type: "Servicio", mode: "Opcional" });
    expect(saved.find((b) => b.id === "fl2").data.startOpen).toBe("closed");

    // Editor: el lienzo se comporta igual y el inspector permite editar elementos
    await openStructure(page, slug);
    await dismissGuide(page);
    const fr = await canvasReady(page, 2);
    const canvasList = fr.getByTestId("lista-filtrable").first();
    await expect(canvasList).toBeVisible({ timeout: 60_000 });
    await expect(canvasList.getByTestId("lista-elemento")).toHaveCount(62);
    await canvasList.getByTestId("lista-buscar").fill("gestion");
    await expect(canvasList.getByTestId("lista-contador")).toHaveText("Mostrando 1 de 62");
    await canvasList.getByTestId("lista-buscar").fill("");
    await fr.locator('[data-studio-block="fl1"]').first().click({ position: { x: 12, y: 12 } });
    const inspector = page.locator("aside[aria-label='Inspector']");
    await expect(inspector).toBeVisible({ timeout: 20_000 });
    await expect(inspector.getByRole("button", { name: "Añadir elemento" })).toBeVisible({ timeout: 30_000 });

    // Vista previa
    await page.goto(`/admin/cms/paginas/vista-previa/${slug}`, { waitUntil: "domcontentloaded" });
    await exercise(page, "vista previa", true);
    await widths(page, "vista previa", false);

    // Publicar y ver en la web pública (contexto nuevo, sin sesión)
    expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
    const anon = await page.context().browser()!.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
    try {
      const pub = await anon.newPage();
      await pub.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await exercise(pub, "web pública", true);
      await widths(pub, "web pública", true);

      // Estado en la dirección: se aplica al cargar (sin tildes ni mayúsculas) y se puede compartir
      await pub.goto(`/${slug}?tipo=modulo&modalidad=INCLUIDO&q=elemento`, { waitUntil: "domcontentloaded" });
      await expect(counter(pub)).toHaveText("Mostrando 11 de 62", { timeout: 30_000 });
      await expect(list(pub).getByLabel("Tipo", { exact: true })).toHaveValue("Módulo");
      await expect(list(pub).getByLabel("Modalidad", { exact: true })).toHaveValue("Incluido");
      await expect(list(pub).getByTestId("lista-buscar")).toHaveValue("elemento");
      // Opciones que no existen se ignoran
      await pub.goto(`/${slug}?tipo=inventado`, { waitUntil: "domcontentloaded" });
      await expect(counter(pub)).toHaveText("Mostrando 62 de 62", { timeout: 30_000 });

      // Teclado: el grupo se pliega con Intro y Espacio
      await pub.goto("/" + slug, { waitUntil: "domcontentloaded" });
      const gbtn = list(pub).getByTestId("lista-grupo-boton");
      await gbtn.nth(1).focus();
      await pub.keyboard.press("Enter");
      await expect(gbtn.nth(1)).toHaveAttribute("aria-expanded", "false");
      await pub.keyboard.press("Space");
      await expect(gbtn.nth(1)).toHaveAttribute("aria-expanded", "true");

      // Índice lateral: abre el grupo plegado, cambia la ancla y lleva el foco al grupo
      await gbtn.nth(2).click();
      await expect(gbtn.nth(2)).toHaveAttribute("aria-expanded", "false");
      await list(pub).getByTestId("lista-indice-enlace").nth(2).click();
      await expect(gbtn.nth(2)).toHaveAttribute("aria-expanded", "true");
      expect(pub.url()).toMatch(/#productos-grupo-c$/);
      await expect(pub.locator(":focus")).toHaveAttribute("id", "productos-grupo-c");

      // Ancla en la dirección: el grupo plegado se abre al cargar; el otro grupo sigue cerrado
      await pub.goto(`/${slug}#impl-productos-implantacion-b`, { waitUntil: "domcontentloaded" });
      const second = pub.getByTestId("lista-filtrable").nth(1);
      await expect(second).toBeVisible({ timeout: 30_000 });
      await expect(second.getByTestId("lista-grupo-boton").nth(1)).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
      await expect(second.getByTestId("lista-grupo-boton").nth(0)).toHaveAttribute("aria-expanded", "false");
      await expect(second.getByText("Beta uno", { exact: true })).toBeVisible();
      await expect(second.getByText("Alfa uno", { exact: true })).toBeHidden();
      await expect(pub.locator(":focus")).toHaveAttribute("id", "impl-productos-implantacion-b");
    } finally { await anon.close(); }
  } finally {
    await dispose(page, slug);
  }
});
