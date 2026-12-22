/**
 * CAP-09 · Cotizador de Elephant Studio, en una empresa de LABORATORIO con administrador efímero.
 * Crea una página «qa-e2e-…» con el bloque «Cotizador» y la retira al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cap09-cotizador.spec.ts
 *
 * La ruta `/api/public/quote-catalog` se SIMULA con `page.route` y un catálogo SINTÉTICO (importes de prueba, no el catálogo real):
 * el laboratorio no necesita la ruta real conectada. Se comprueba lo que se ve (totales, IVA, estado de contratación, enlaces,
 * dependencias, paquete, estado en la dirección) y que sin catálogo solo se lee «Consultar precio», sin importes.
 * Las credenciales solo se leen del entorno.
 */
import { test, expect, type BrowserContext, type Page, type Request } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, openStructure, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, viewport: { width: 1440, height: 900 } });
test.setTimeout(420_000);

const NOTICE = "Nada se contrata automáticamente: el equipo revisa tu configuración y te confirma por escrito precio y condiciones";

// --- Catálogo sintético (misma forma que sirve la ruta; importes en céntimos, sin IVA) ---
type Item = Record<string, unknown>;
const item = (key: string, name: string, family: string, over: Item = {}): Item => ({
  key, name, family, commercialStatus: "available", planned: false, scope: "company", unit: null, monthlyCents: null, yearlyCents: null, currency: "EUR", taxRateBp: 2100,
  requires: [], bundleOf: [], compatibleWith: [], inherits: null, quotas: [], addonFor: null, ...over,
});
const quotas = (u: number | null, s: number | null, g: number | null) => [{ metric: "users", included: u }, { metric: "sites", included: s }, { metric: "storage_gb", included: g }];
const CATALOG: Item[] = [
  item("essential", "Essential", "core_plan", { monthlyCents: 2900, yearlyCents: 27900, quotas: quotas(3, 1, 5) }),
  item("business", "Business", "core_plan", { monthlyCents: 7900, yearlyCents: 75900, quotas: quotas(15, 5, 50) }),
  item("enterprise", "Enterprise", "core_plan", { monthlyCents: 19900, commercialStatus: "on_request", quotas: quotas(null, null, null) }),
  item("hotel-net-pms", "Hotel Net PMS", "net_module", { scope: "site", monthlyCents: 6900 }),
  item("hotel-net-channel-manager", "Hotel Net Channel Manager", "net_module", { scope: "site", monthlyCents: 4900, requires: ["hotel-net-pms"] }),
  item("hotel-net-housekeeping", "Hotel Net Housekeeping", "net_module", { scope: "site", monthlyCents: 2800, requires: ["hotel-net-pms"] }),
  item("hotel-net-complete", "Hotel Net Completo", "net_bundle", { scope: "site", monthlyCents: 11900, commercialStatus: "on_request", bundleOf: ["hotel-net-pms", "hotel-net-channel-manager", "hotel-net-housekeeping"] }),
  item("connect-tax", "Connect Impuestos", "connect", { monthlyCents: 1900 }),
  item("connect-future", "Connect Futuro", "connect", { monthlyCents: 1000, commercialStatus: "coming_soon" }),
  item("restaurant-net-floor", "Restaurant Net Sala", "net_module", { scope: "site", monthlyCents: 4200 }),
];
const VISIBLE = "hotel-net-pms\nhotel-net-channel-manager\nhotel-net-housekeeping\nhotel-net-complete\nconnect-tax\nconnect-future";

const BLOCKS = [
  {
    id: "cot1", type: "quote", style: { hideOn: [] },
    data: { title: "Calcula tu cuota", intro: "Configura tu plan", defaultPlan: "business", visibleKeys: VISIBLE, notice: NOTICE, requestLabel: "Pedir presupuesto", contractLabel: "Contratar ahora" },
  },
];

type Mode = "ok" | "unavailable" | "abort" | "error500";
async function mockCatalog(ctx: BrowserContext, mode: { current: Mode }) {
  await ctx.route("**/api/public/quote-catalog", async (route) => {
    if (mode.current === "abort") return route.abort();
    if (mode.current === "error500") return route.fulfill({ status: 500, body: "x" });
    const body = mode.current === "ok" ? { state: "available", version: "v-e2e-1", items: CATALOG } : { state: "unavailable" };
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify(body) });
  });
}

/** Peticiones de escritura que no son del propio panel ni de telemetría de la web: no debe haber ninguna. */
const writes = (r: Request) => ["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) && !/\/api\/trpc|\/api\/auth|\/__|analytics|track|collect|beacon|consent|pixel|stats|visit|vitals|log/i.test(r.url());
const root = (p: Page) => p.getByTestId("cotizador").first();
const total = (p: Page, id: "mensual" | "anual" | "anualizado") => root(p).getByTestId(`cotizador-total-${id}`);
const iva = (p: Page, id: "mensual" | "anual" | "anualizado") => root(p).getByTestId(`cotizador-iva-${id}`);
const estado = (p: Page) => root(p).getByTestId("cotizador-contratacion");
const item$ = (p: Page, key: string) => root(p).getByTestId(`cotizador-item-${key}`);

/** Todo el recorrido de cálculo (c01–c05, dependencias, paquete, estados) sobre la misma página. */
async function calculos(page: Page, where: string, posts: string[]) {
  await expect(root(page), where).toBeVisible({ timeout: 60_000 });
  await expect(root(page).getByTestId("cotizador-plan"), where).toBeVisible({ timeout: 30_000 });
  // El plan por defecto del bloque sale de sus opciones
  await expect(root(page).getByTestId("cotizador-plan"), where).toHaveValue("business");
  // Solo los productos visibles que el editor eligió
  await expect(root(page).locator('[data-testid^="cotizador-item-"]'), where).toHaveCount(6);
  await expect(item$(page, "restaurant-net-floor"), where).toHaveCount(0);
  await expect(root(page).getByTestId("cotizador-aviso"), where).toHaveText(NOTICE);

  // c01 Essential mensual
  await root(page).getByTestId("cotizador-plan").selectOption("essential");
  await expect(total(page, "mensual"), where).toHaveText(/29,00\s€/);
  await expect(iva(page, "mensual"), where).toContainText(/6,09\s€/);
  await expect(iva(page, "mensual"), where).toContainText("IVA (21 %)");
  await expect(estado(page), where).toHaveAttribute("data-estado", "self_service");
  const contratar = root(page).locator('a[data-testid="cotizador-enlace-contratar"], [data-testid="cotizador-enlace-contratar"] a').first();
  await expect(contratar, where).toBeVisible();
  await expect(contratar, where).toHaveAttribute("href", /\/contratacion\?plan=essential&periodo=mensual$/);
  await expect(contratar, where).toContainText("Contratar ahora");
  // IVA aparte: el total mostrado es «sin IVA»
  await expect(root(page).getByTestId("cotizador-totales"), where).toContainText("sin IVA");
  await expect(root(page).getByTestId("cotizador-totales"), where).toHaveAttribute("aria-live", "polite");

  // c02 Essential anual: 279 €, IVA 58,59 €, ahorro 69 € frente a 12 mensualidades
  await root(page).getByTestId("cotizador-periodo-anual").check();
  await expect(total(page, "anual"), where).toHaveText(/279,00\s€/);
  await expect(iva(page, "anual"), where).toContainText(/58,59\s€/);
  await expect(root(page).getByTestId("cotizador-ahorros"), where).toContainText(/69,00\s€/);
  await expect(contratar, where).toHaveAttribute("href", /\/contratacion\?plan=essential&periodo=anual$/);

  // c03/c04 Business
  await root(page).getByTestId("cotizador-plan").selectOption("business");
  await expect(total(page, "anual"), where).toHaveText(/759,00\s€/);
  await expect(iva(page, "anual"), where).toContainText(/159,39\s€/);
  await expect(root(page).getByTestId("cotizador-ahorros"), where).toContainText(/189,00\s€/);
  await root(page).getByTestId("cotizador-periodo-mensual").check();
  await expect(total(page, "mensual"), where).toHaveText(/79,00\s€/);
  await expect(iva(page, "mensual"), where).toContainText(/16,59\s€/);

  // c05 Enterprise: «desde», asesoramiento, solo por solicitud (nunca contratación directa)
  await root(page).getByTestId("cotizador-plan").selectOption("enterprise");
  await expect(total(page, "mensual"), where).toHaveText(/Desde\s199,00\s€/);
  await expect(root(page).getByTestId("cotizador-asesoramiento"), where).toContainText("Enterprise se fija por contrato");
  await expect(estado(page), where).toHaveAttribute("data-estado", "request");
  await expect(root(page).getByTestId("cotizador-enlace-contratar"), where).toHaveCount(0);
  const solicitud = root(page).locator('a[data-testid="cotizador-enlace-solicitud"], [data-testid="cotizador-enlace-solicitud"] a').first();
  await expect(solicitud, where).toHaveAttribute("href", /\/contratacion\?plan=enterprise&periodo=mensual&solicitud=presupuesto$/);
  await expect(solicitud, where).toContainText("Pedir presupuesto");

  // Dependencias: «Channel Manager» requiere «PMS»
  await root(page).getByTestId("cotizador-plan").selectOption("essential");
  await expect(root(page).getByText("Requiere: Hotel Net PMS").first(), where).toBeVisible();
  await item$(page, "hotel-net-channel-manager").check();
  await expect(root(page).getByTestId("cotizador-errores"), where).toContainText("«Hotel Net Channel Manager» requiere «Hotel Net PMS»");
  await expect(root(page).getByTestId("cotizador-sin-total"), where).toHaveText("Consultar precio");
  await expect(estado(page), where).toHaveAttribute("data-estado", "not_available");
  await expect(root(page).locator('[data-testid="cotizador-enlace-contratar"], [data-testid="cotizador-enlace-solicitud"]'), where).toHaveCount(0);
  await item$(page, "hotel-net-pms").check();
  await expect(root(page).getByTestId("cotizador-errores"), where).toHaveCount(0);
  await expect(total(page, "mensual"), where).toHaveText(/147,00\s€/);
  await expect(iva(page, "mensual"), where).toContainText(/30,87\s€/);

  // Sugerencia de paquete y paquete que bloquea sus componentes
  await item$(page, "hotel-net-housekeeping").check();
  await expect(root(page).getByTestId("cotizador-sugerencia"), where).toContainText(/27,00\s€/);
  await root(page).getByRole("button", { name: "Elegir Hotel Net Completo" }).click();
  for (const k of ["hotel-net-pms", "hotel-net-channel-manager", "hotel-net-housekeeping"]) {
    await expect(item$(page, k), where).toBeChecked();
    await expect(item$(page, k), where).toBeDisabled();
  }
  await expect(root(page).getByText("Incluido en Hotel Net Completo").first(), where).toBeVisible();
  await expect(total(page, "mensual"), where).toHaveText(/148,00\s€/);
  await expect(iva(page, "mensual"), where).toContainText(/31,08\s€/);
  await expect(estado(page), where).toHaveAttribute("data-estado", "request");
  await item$(page, "hotel-net-complete").uncheck();
  await expect(item$(page, "hotel-net-pms"), where).toBeEnabled();
  for (const k of ["hotel-net-housekeeping", "hotel-net-channel-manager", "hotel-net-pms"]) await item$(page, k).uncheck();

  // Producto que todavía no se puede contratar
  await item$(page, "connect-future").check();
  await expect(root(page).getByTestId("cotizador-bloqueo"), where).toContainText("Todavía no disponible: Connect Futuro");
  await expect(estado(page), where).toHaveAttribute("data-estado", "not_available");
  await item$(page, "connect-future").uncheck();

  // Cantidad por sede: Business incluye 5 sedes; 2 sedes y el PMS en las 2 = 79 + 2 × 69
  await root(page).getByTestId("cotizador-plan").selectOption("business");
  await root(page).getByTestId("cotizador-sedes").fill("2");
  await item$(page, "hotel-net-pms").check();
  await root(page).getByTestId("cotizador-cantidad-hotel-net-pms").fill("2");
  await expect(total(page, "mensual"), where).toHaveText(/217,00\s€/);
  await expect(iva(page, "mensual"), where).toContainText(/45,57\s€/);
  await root(page).getByTestId("cotizador-cantidad-hotel-net-pms").fill("3");
  await expect(root(page).getByTestId("cotizador-errores"), where).toContainText("se activa en 3 sedes pero la configuración tiene 2");
  await root(page).getByTestId("cotizador-cantidad-hotel-net-pms").fill("1");
  await expect(root(page).getByTestId("cotizador-errores"), where).toHaveCount(0);

  // Nada se envía ni se crea: ninguna petición POST/PUT/PATCH durante todo el recorrido
  expect(posts, `${where}: no debe haber peticiones de escritura`).toEqual([]);
}

/** Desbordes y tamaños táctiles del bloque en tres anchos. */
async function responsive(page: Page, where: string, strictPage: boolean) {
  for (const w of [390, 768, 1440]) {
    await page.setViewportSize({ width: w, height: 900 });
    await expect(root(page), where).toBeVisible();
    const res = await page.evaluate(() => {
      const r = document.querySelector('[data-testid="cotizador"]')!;
      const out: string[] = [];
      for (const el of Array.from(r.querySelectorAll("*"))) {
        const b = el.getBoundingClientRect();
        if (b.width > 0 && b.right > window.innerWidth + 1) out.push(`${el.tagName.toLowerCase()} right=${Math.round(b.right)}`);
        if (out.length >= 6) break;
      }
      const h = (sel: string) => Math.round(document.querySelector(sel)?.getBoundingClientRect().height ?? 0);
      return {
        out, page: document.documentElement.scrollWidth - window.innerWidth,
        plan: h('[data-testid="cotizador-plan"]'), users: h('[data-testid="cotizador-usuarios"]'),
        radio: h('label:has([data-testid="cotizador-periodo-anual"])'), item: h('label:has([data-testid="cotizador-item-hotel-net-pms"])'),
        link: h('[data-testid="cotizador-enlace-solicitud"] a, a[data-testid="cotizador-enlace-solicitud"], a[data-testid="cotizador-enlace-contratar"], [data-testid="cotizador-enlace-contratar"] a'),
      };
    });
    expect(res.out, `${where}: el cotizador se sale de la ventana a ${w} px`).toEqual([]);
    if (strictPage) expect(res.page, `${where}: la página desborda a ${w} px`).toBeLessThanOrEqual(1);
    else if (res.page > 1) test.info().annotations.push({ type: `desborde-${where}-${w}`, description: `${res.page}px` });
    for (const [n, v] of Object.entries({ plan: res.plan, users: res.users, radio: res.radio, item: res.item })) expect(v, `${where}: «${n}» mide ${v}px a ${w} px (mínimo 44)`).toBeGreaterThanOrEqual(44);
    if (res.link) expect(res.link, `${where}: el enlace mide ${res.link}px`).toBeGreaterThanOrEqual(44);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function teclado(page: Page, where: string) {
  const plan = root(page).getByTestId("cotizador-plan");
  await page.keyboard.press("Tab"); // modalidad de teclado: el foco visible solo aparece con teclado
  await plan.focus();
  const ring = await plan.evaluate((el) => { const s = getComputedStyle(el); return `${s.boxShadow}|${s.outlineStyle}`; });
  expect(ring, `${where}: el plan debe mostrar el foco`).not.toMatch(/^none\|none$/);
  await page.keyboard.press("Tab");
  await expect(root(page).getByTestId("cotizador-periodo-mensual").or(root(page).getByTestId("cotizador-periodo-anual")).first(), where).toBeFocused();
  // Cada campo tiene etiqueta accesible
  for (const id of ["cotizador-plan", "cotizador-usuarios", "cotizador-sedes", "cotizador-almacenamiento"]) {
    await expect(root(page).getByTestId(id), where).toHaveAccessibleName(/\S/);
  }
}

test("CAP-09: cotizador — editor, vista previa, guardado y web pública (catálogo simulado)", async ({ page }) => {
  const mode = { current: "ok" as Mode };
  const posts: string[] = [];
  page.on("request", (r) => { if (writes(r)) posts.push(`${r.method()} ${r.url()}`); });
  await mockCatalog(page.context(), mode);
  await login(page);
  const { slug, save } = await createPage(page, "QA e2e cotizador", BLOCKS);
  try {
    expect(save.status, save.error ?? save.raw).toBe(200);

    // Persistencia: las opciones del bloque se guardan normalizadas
    const saved = (await editorBlocks(page, slug)).find((b) => b.id === "cot1").data;
    expect(saved).toMatchObject({ title: "Calcula tu cuota", intro: "Configura tu plan", defaultPlan: "business", visibleKeys: VISIBLE, notice: NOTICE, requestLabel: "Pedir presupuesto", contractLabel: "Contratar ahora" });

    // Editor: el mismo componente en el lienzo; el inspector ofrece las opciones; la dirección de la página no cambia
    await openStructure(page, slug);
    await dismissGuide(page);
    const fr = await canvasReady(page, 1);
    const cv = fr.getByTestId("cotizador").first();
    await expect(cv).toBeVisible({ timeout: 60_000 });
    await expect(cv.getByTestId("cotizador-plan")).toBeVisible({ timeout: 30_000 });
    const urlAntes = page.url();
    await cv.getByTestId("cotizador-plan").selectOption("essential");
    await expect(cv.getByTestId("cotizador-total-mensual")).toHaveText(/29,00\s€/);
    expect(page.url(), "el editor no debe escribir en la dirección").toBe(urlAntes);
    await fr.locator('[data-studio-block="cot1"]').first().click({ position: { x: 12, y: 12 } });
    const inspector = page.locator("aside[aria-label='Inspector']");
    await expect(inspector).toBeVisible({ timeout: 20_000 });
    await expect(inspector.getByText("Plan que aparece elegido")).toBeVisible({ timeout: 30_000 });
    await expect(inspector.getByText("Productos que se pueden elegir")).toBeVisible();
    await expect(inspector.getByText("Mensaje bajo el resultado")).toBeVisible();

    // Editor sin catálogo: «Consultar precio» y ningún importe
    mode.current = "unavailable";
    await page.reload({ waitUntil: "domcontentloaded" });
    await dismissGuide(page);
    const fr2 = await canvasReady(page, 1);
    await expect(fr2.getByTestId("cotizador-consultar").first()).toContainText("Consultar precio", { timeout: 60_000 });
    mode.current = "ok";

    // Vista previa
    await page.goto(`/admin/cms/paginas/vista-previa/${slug}`, { waitUntil: "domcontentloaded" });
    await calculos(page, "vista previa", posts);
    await responsive(page, "vista previa", false);

    // Publicar y ver en la web pública (contexto nuevo, sin sesión)
    expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
    const anon = await page.context().browser()!.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
    const anonPosts: string[] = [];
    try {
      await mockCatalog(anon, mode);
      const pub = await anon.newPage();
      pub.on("request", (r) => { if (writes(r)) anonPosts.push(`${r.method()} ${r.url()}`); });
      await pub.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await calculos(pub, "web pública", anonPosts);
      await teclado(pub, "web pública");
      await pub.emulateMedia({ reducedMotion: "reduce" });
      await responsive(pub, "web pública", true);

      // Estado en la dirección: se aplica al cargar y se mantiene al cambiar, conservando los demás parámetros
      await pub.goto(`/${slug}?utm_campaign=qa&plan=business&interval=year&items=hotel-net-pms:2,connect-tax&users=10&sites=2`, { waitUntil: "domcontentloaded" });
      await expect(root(pub).getByTestId("cotizador-plan")).toHaveValue("business", { timeout: 60_000 });
      await expect(root(pub).getByTestId("cotizador-periodo-anual")).toBeChecked();
      await expect(item$(pub, "hotel-net-pms")).toBeChecked();
      await expect(root(pub).getByTestId("cotizador-cantidad-hotel-net-pms")).toHaveValue("2");
      await expect(item$(pub, "connect-tax")).toBeChecked();
      await expect(root(pub).getByTestId("cotizador-usuarios")).toHaveValue("10");
      await expect(root(pub).getByTestId("cotizador-sedes")).toHaveValue("2");
      // Anual: 759 € (plan) ; sin tarifa anual de los módulos, se factura al mes: 2 × 69 + 19 = 157 €
      await expect(total(pub, "anual")).toHaveText(/759,00\s€/);
      await expect(total(pub, "mensual")).toHaveText(/157,00\s€/);
      await expect(total(pub, "anualizado")).toHaveText(/2643,00\s€|2\.643,00\s€/);
      await root(pub).getByTestId("cotizador-periodo-mensual").check();
      await expect.poll(() => new URL(pub.url()).searchParams.get("interval")).toBe("month");
      const q = new URL(pub.url()).searchParams;
      expect(q.get("utm_campaign")).toBe("qa");
      expect(q.get("plan")).toBe("business");
      expect(q.get("items")).toBe("hotel-net-pms:2,connect-tax");
      expect(q.get("users")).toBe("10");
      // Valores no válidos en la dirección se descartan (no se interpretan a medias)
      await pub.goto(`/${slug}?plan=%3Cx%3E&interval=semana&users=-4`, { waitUntil: "domcontentloaded" });
      await expect(root(pub).getByTestId("cotizador-plan")).toHaveValue("business", { timeout: 60_000 });
      await expect(root(pub).getByTestId("cotizador-periodo-mensual")).toBeChecked();
      await expect(root(pub).getByTestId("cotizador-usuarios")).toHaveValue("");
      // Plan inexistente: se usa el plan por defecto y se avisa
      await pub.goto(`/${slug}?plan=inventado`, { waitUntil: "domcontentloaded" });
      await expect(root(pub).getByTestId("cotizador-plan")).toHaveValue("business", { timeout: 60_000 });

      // Sin catálogo (no disponible, error del servidor o red caída): «Consultar precio» y ningún importe
      for (const m of ["unavailable", "error500", "abort"] as const) {
        mode.current = m;
        await pub.goto("/" + slug, { waitUntil: "domcontentloaded" });
        const c = root(pub).getByTestId("cotizador-consultar");
        await expect(c, m).toContainText("Consultar precio", { timeout: 30_000 });
        await expect(c, m).toHaveAttribute("data-estado", "unavailable");
        const txt = (await root(pub).innerText()).replace(/\s+/g, " ");
        expect(txt, `${m}: no debe mostrar importes`).not.toMatch(/\d+[.,]\d{2}\s?€/);
        await expect(root(pub).getByTestId("cotizador-aviso").or(c)).toContainText("Nada se contrata automáticamente");
        await expect(root(pub).locator('[data-testid="cotizador-enlace-contratar"], [data-testid="cotizador-enlace-solicitud"]')).toHaveCount(0);
      }
      mode.current = "ok";
      expect(anonPosts, "la web pública no debe escribir nada").toEqual([]);
    } finally { await anon.close(); }
  } finally {
    await dispose(page, slug);
  }
});
