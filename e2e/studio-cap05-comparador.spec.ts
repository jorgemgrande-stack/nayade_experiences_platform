/**
 * CAP-05 · Comparador avanzado de Elephant Studio, en una empresa de LABORATORIO con administrador efímero.
 * Crea una página «qa-e2e-…» (4 columnas, grupos, diferencias clave, una fila de precio enlazado) y la retira al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cap05-comparador.spec.ts
 *
 * Afirma con datos propios (texto). Lo enlazado al catálogo se trata como «No disponible» salvo que la compilación lleve
 * VITE_PRICE_SIM=1 (entonces debe verse el precio simulado). Las credenciales solo se leen del entorno.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, openStructure, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const limitRows = Array.from({ length: 10 }, (_, i) => ({ kind: "text", feature: `Límite ${i + 1}`, a: String(i + 1), b: String(i + 2), c: String(i + 3), d: "ilimitado", key: "on" }));
const BLOCKS = [
  {
    id: "cmp1", type: "comparison", style: { hideOn: [] },
    data: {
      title: "Compara los planes", intro: "", plan1: "", plan2: "", plan3: "", startOpen: "open",
      cols: [
        { name: "Básico", summary: "Para empezar" },
        { name: "Pro", summary: "El más elegido", highlighted: "on" },
        { name: "Equipo", summary: "Para varias personas" },
        { name: "Empresa", summary: "Sin límites", priceRefPlan: "plan-pro", priceRefTariff: "monthly", priceRefV: "1", price: "999 €" },
      ],
      rows: [
        { kind: "group", feature: "Uso" },
        ...limitRows,
        { kind: "group", feature: "Seguridad" },
        { kind: "text", feature: "Doble factor", a: "no", b: "sí", c: "sí", d: "sí", key: "on" },
        { kind: "text", feature: "Copia diaria", a: "sí", b: "sí", c: "sí", d: "sí" },
        { kind: "text", feature: "Auditoría", a: "no", b: "parcial", c: "sí", d: "sí" },
        { kind: "price", feature: "Precio del catálogo" },
      ],
    },
  },
  // Bloque «antiguo» de tres planes: sigue funcionando y se normaliza sin perder datos
  { id: "old1", type: "comparison", style: { hideOn: [] }, data: { title: "Antiguo", intro: "", plan1: "Uno", plan2: "Dos", plan3: "Tres", rows: [{ feature: "Soporte antiguo", a: "no", b: "sí", c: "24 horas" }] } },
];

const groups = (p: Page) => p.getByTestId("comparador").first().getByTestId("comparador-grupo");

async function exercise(page: Page, where: string) {
  const root = page.getByTestId("comparador").first();
  await expect(root, where).toBeVisible({ timeout: 60_000 });
  await expect(root.getByTestId("comparador-resumen"), where).toHaveCount(4);
  await expect(root.getByTestId("comparador-resumen").nth(1), where).toContainText("Recomendado");
  // Precio enlazado: nunca el manual; sin fuente conectada, «No disponible»
  await expect(root, where).not.toContainText("999");
  const price = root.getByTestId("comparador-resumen").nth(3).getByTestId("precio-catalogo");
  await expect(price, where).toHaveCount(1);
  const estado = await price.getAttribute("data-estado");
  if (estado === "available") await expect(price).toContainText("€");
  else { await expect(price).toContainText(/No disponible|Consultar precio|Próximamente|En preparación/); }
  // 8 diferencias clave aunque haya 11 marcadas
  await expect(root.getByTestId("comparador-clave").getByRole("link")).toHaveCount(8);
  await expect(groups(page)).toHaveCount(2);
  // Tabla: región enfocable y con nombre
  const region = root.getByTestId("comparador-tabla");
  await expect(region).toHaveAttribute("tabindex", "0");
  await expect(region).toHaveAttribute("role", "region");
  expect(await region.getAttribute("aria-label")).toContain("Tabla comparativa");
  // Abrir / cerrar todo
  await root.getByTestId("comparador-cerrar").click();
  for (const i of [0, 1]) await expect(groups(page).nth(i)).toHaveAttribute("aria-expanded", "false");
  await expect(root.getByRole("row", { name: /Doble factor/ })).toBeHidden();
  await root.getByTestId("comparador-abrir").click();
  for (const i of [0, 1]) await expect(groups(page).nth(i)).toHaveAttribute("aria-expanded", "true");
  await expect(root.getByRole("row", { name: /Doble factor/ })).toBeVisible();
  // Teclado: el grupo se pliega con Intro y el contador es una región viva
  await groups(page).nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(groups(page).nth(1)).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Space");
  await expect(groups(page).nth(1)).toHaveAttribute("aria-expanded", "true");
  const counter = root.getByTestId("comparador-contador");
  await expect(counter).toHaveAttribute("aria-live", "polite");
  await expect(counter).toHaveText(/Mostrando 14 de 14 filas/);
  // Solo diferencias: 10 límites + doble factor + auditoría + precio = 13; «Copia diaria» desaparece
  const only = root.getByTestId("comparador-solo-diferencias");
  await only.focus();
  await page.keyboard.press("Space");
  await expect(only).toBeChecked();
  await expect(counter).toHaveText(/Mostrando solo las 13 filas que difieren/);
  await expect(root.getByRole("row", { name: /Copia diaria/ })).toBeHidden();
  // Ancla de una diferencia clave: abre su grupo, quita el filtro si hace falta y lleva el foco a la fila
  await root.getByTestId("comparador-cerrar").click();
  await root.getByTestId("comparador-clave").getByRole("link", { name: "Límite 3" }).click();
  await expect(groups(page).nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(root.getByRole("row", { name: /Límite 3/ })).toBeVisible();
  await expect(page.locator(":focus")).toContainText("Límite 3");
  expect(page.url()).toMatch(/#cmp-cmp1-f4$/);
  // Valores: icono (sí), ausente (no), parcial y texto
  await only.uncheck();
  await root.getByTestId("comparador-abrir").click();
  const dobleFactor = root.getByRole("row", { name: /Doble factor/ });
  await expect(dobleFactor.getByText("Incluido", { exact: true })).toHaveCount(3);
  await expect(dobleFactor.getByText("No incluido", { exact: true })).toHaveCount(1);
  await expect(root.getByRole("row", { name: /Auditoría/ }).getByText("Parcial", { exact: true })).toHaveCount(1);
  await expect(root.getByRole("row", { name: /Límite 1\b/ })).toContainText("ilimitado");
  // La columna destacada se distingue en la cabecera
  await expect(root.getByRole("columnheader", { name: "Pro" })).toHaveClass(/border-primary/);
}

/** Elementos que se salen de la ventana por la derecha. Se ignora lo que va dentro de una región con desplazamiento propio. */
const offenders = (p: Page, scope: "page" | "block") => p.evaluate((scopeName) => {
  const root = scopeName === "block" ? document.querySelector('[data-testid="comparador"]')! : document.body;
  const out: string[] = [];
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (el.closest('[data-testid="comparador-tabla"]')) continue;
    // El cajón del carrito de la web pública (fijo y fuera de pantalla) no es del comparador
    if (scopeName === "page" && el.closest(".fixed")) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.right > window.innerWidth + 1) out.push(`${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").slice(0, 60)} right=${Math.round(r.right)}`);
    if (out.length >= 6) break;
  }
  return { page: document.documentElement.scrollWidth - window.innerWidth, out };
}, scope);

/** La web pública no puede desbordar la página; en la vista previa del panel se exige lo mismo del bloque y se informa del resto. */
async function widths(page: Page, where: string, strictPage: boolean) {
  for (const w of [390, 768, 1366, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: 900 });
    await expect(page.getByTestId("comparador").first()).toBeVisible();
    const blk = await offenders(page, "block");
    expect(blk.out, `${where}: el comparador se sale de la ventana a ${w} px`).toEqual([]);
    const pg = await offenders(page, "page");
    if (strictPage) expect(pg.out, `${where}: algo de la página se sale de la ventana a ${w} px`).toEqual([]);
    else if (pg.page > 1) test.info().annotations.push({ type: `desborde-${where}-${w}`, description: `${pg.page}px: ${pg.out.join(" | ")}` });
    if (w === 390) {
      // 4 columnas no caben a 390 px: la tabla se desplaza dentro de su región, no la página
      const scrolls = await page.getByTestId("comparador-tabla").first().evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(scrolls, `${where}: la tabla debería desplazarse dentro de su región`).toBe(true);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("CAP-05: comparador avanzado — editor, vista previa, guardado y web pública", async ({ page }) => {
  await login(page);
  const { slug, save } = await createPage(page, "QA e2e comparador", BLOCKS);
  try {
    expect(save.status, save.error ?? save.raw).toBe(200);

    // Persistencia y retrocompatibilidad: lo guardado conserva columnas, grupos, claves y el bloque antiguo pasa a columnas
    const saved = await editorBlocks(page, slug);
    const cmp = saved.find((b) => b.id === "cmp1").data;
    expect(cmp.cols.map((c: any) => c.name)).toEqual(["Básico", "Pro", "Equipo", "Empresa"]);
    expect(cmp.cols[3]).toMatchObject({ priceRefPlan: "plan-pro", priceRefTariff: "monthly" });
    expect(cmp.cols[3].price).toBeUndefined();
    expect(cmp.rows).toHaveLength(16);
    expect(cmp.rows.filter((r: any) => r.kind === "group").map((r: any) => r.feature)).toEqual(["Uso", "Seguridad"]);
    expect(cmp.rows.find((r: any) => r.feature === "Límite 1")).toMatchObject({ d: "ilimitado", key: "on" });
    const old = saved.find((b) => b.id === "old1").data;
    expect(old.cols.map((c: any) => c.name)).toEqual(["Uno", "Dos", "Tres"]);
    expect(old.rows[0]).toMatchObject({ feature: "Soporte antiguo", a: "no", b: "sí", c: "24 horas" });
    expect([old.plan1, old.plan2, old.plan3]).toEqual(["Uno", "Dos", "Tres"]);

    // Editor: el lienzo se comporta igual y el inspector ofrece grupos, filas y columnas
    await openStructure(page, slug);
    await dismissGuide(page);
    const fr = await canvasReady(page, 2);
    await expect(fr.getByTestId("comparador").first()).toBeVisible({ timeout: 60_000 });
    await expect(fr.getByTestId("comparador").first().getByTestId("comparador-resumen")).toHaveCount(4);
    await fr.getByTestId("comparador").first().getByTestId("comparador-cerrar").click();
    await expect(fr.getByTestId("comparador").first().getByTestId("comparador-grupo").first()).toHaveAttribute("aria-expanded", "false");
    await fr.locator('[data-studio-block="cmp1"]').first().click({ position: { x: 12, y: 12 } });
    const inspector = page.locator("aside[aria-label='Inspector']");
    await expect(inspector).toBeVisible({ timeout: 20_000 });
    await expect(inspector.getByRole("button", { name: "Añadir grupo" })).toBeVisible({ timeout: 30_000 });
    await expect(inspector.getByRole("button", { name: "Añadir columna" })).toBeVisible();
    await expect(inspector.getByRole("button", { name: "Añadir fila de precio del catálogo" })).toBeVisible();

    // Vista previa
    await page.goto(`/admin/cms/paginas/vista-previa/${slug}`, { waitUntil: "domcontentloaded" });
    await exercise(page, "vista previa");
    await widths(page, "vista previa", false);

    // Publicar y ver en la web pública (contexto nuevo, sin sesión)
    expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
    const anon = await page.context().browser()!.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
    try {
      const pub = await anon.newPage();
      await pub.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await exercise(pub, "web pública");
      await widths(pub, "web pública", true);
      // El bloque antiguo se ve con sus tres columnas
      const old1 = pub.getByTestId("comparador").nth(1);
      await expect(old1.getByRole("columnheader")).toHaveCount(4);
      await expect(old1.getByRole("row", { name: /Soporte antiguo/ })).toContainText("24 horas");
      // Un ancla en la dirección abre su grupo al cargar
      await pub.goto(`/${slug}#cmp-cmp1-f13`, { waitUntil: "domcontentloaded" });
      await expect(pub.getByTestId("comparador").first().getByRole("row", { name: /Doble factor/ })).toBeVisible({ timeout: 30_000 });
    } finally { await anon.close(); }
  } finally {
    await dispose(page, slug);
  }
});
