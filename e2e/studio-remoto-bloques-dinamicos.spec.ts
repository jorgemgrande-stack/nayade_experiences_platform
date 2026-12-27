/**
 * ST-10 en navegador REMOTO: estados de los bloques dinámicos (Productos y Próximas fechas) en la web PÚBLICA:
 * carga (esqueleto), vacío (mensaje propio), error con «Reintentar» (fallo simulado de getExperiences en la red del
 * navegador), reintento fallido, reintento correcto con retorno del foco, y altura estable entre estados.
 * Página de laboratorio «qa-e2e-dyn-…» publicada y retirada/borrada al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-remoto-bloques-dinamicos.spec.ts
 */
import { test, expect, type BrowserContext, type Page, type Route } from "@playwright/test";
import { BASE, HAS_ENV, dispose, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1280, height: 900 } });
test.setTimeout(300_000);

type Result = "real" | "empty" | "error";

/** Intercepta SOLO la parte getExperiences de las peticiones por lotes de tRPC; el resto de la web sigue real. */
async function controlExperiences(ctx: BrowserContext) {
  const state = { result: "real" as Result, hold: null as Promise<void> | null, calls: 0 };
  await ctx.route(/\/api\/trpc\//, async (route: Route) => {
    const url = new URL(route.request().url());
    const procs = decodeURIComponent(url.pathname.split("/api/trpc/")[1] ?? "").split(",");
    const idx = procs.indexOf("public.getExperiences");
    // Hay varias consultas getExperiences (productos y fechas): se tratan todas igual
    const targets = procs.map((p, i) => (p === "public.getExperiences" ? i : -1)).filter((i) => i >= 0);
    if (idx < 0) return route.continue();
    state.calls++;
    if (state.hold) await state.hold;
    if (state.result === "real") return route.continue();
    const resp = await route.fetch();
    let body: unknown;
    try { body = await resp.json(); } catch { return route.fulfill({ response: resp }); }
    const replace = (i: number) => (state.result === "empty"
      ? { result: { data: { json: [] } } }
      : { error: { json: { message: "QA fallo simulado", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, path: "public.getExperiences" } } } });
    if (Array.isArray(body)) targets.forEach((i) => { body[i] = replace(i); });
    else body = replace(0);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return state;
}

const heights = async (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => Math.round(el.getBoundingClientRect().height));

test("ST-10: Productos y Próximas fechas — carga, vacío, error, reintento fallido y reintento correcto (web pública)", async ({ page, browser }) => {
  const token = rnd();
  const slug = `qa-e2e-dyn-${token}`;
  const EMPTY_P = `Sin productos ${token}`;
  const EMPTY_D = `Sin fechas ${token}`;
  const vctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1280, height: 900 } });
  try {
    await login(page);
    const c = await trpc(page, "cms.createSitePage", { title: `QA dinámicos ${token}`, slug, template: "blank", addToMenu: false });
    expect(c.status, c.error ?? c.raw).toBe(200);
    const blocks = [
      { id: "t1", type: "text", data: { title: "", html: "<p>Introducción QA</p>", align: "left" }, style: { hideOn: [] } },
      { id: "p1", type: "products", data: { title: `Productos ${token}`, intro: "", categorySlug: "", limit: "4", buttonLabel: "", layout: "grid", cardLabel: "", requestLabel: "", firstSlugs: "", emptyText: EMPTY_P }, style: { hideOn: [] } },
      { id: "d1", type: "upcoming_dates", data: { title: `Fechas ${token}`, intro: "", productSlug: "", categorySlug: "", limit: "6", emptyText: EMPTY_D, layout: "classic" }, style: { hideOn: [] } },
    ];
    expect((await trpc(page, "cms.savePageDraft", { slug, blocks })).status).toBe(200);
    const pub = await trpc(page, "cms.publishPage", { slug });
    expect(pub.status, pub.error ?? pub.raw).toBe(200);

    const v = await vctx.newPage();
    const ctl = await controlExperiences(vctx);
    const productos = v.locator("section[data-testid='bloque-productos']");
    const fechas = v.locator("section").filter({ has: v.getByRole("heading", { name: `Fechas ${token}` }) });

    await test.step("1. CARGA: con la respuesta retenida se ve el esqueleto accesible (aria-busy + «Cargando…») y luego el mensaje de vacío", async () => {
      let release!: () => void;
      ctl.hold = new Promise<void>((r) => { release = r; });
      ctl.result = "empty";
      await v.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect(productos.locator("[aria-busy='true']")).toBeVisible({ timeout: 45_000 });
      await expect(productos.getByRole("status")).toHaveText("Cargando…");
      const hLoad = await heights(v, "section[data-testid='bloque-productos'] [aria-busy='true']");
      release();
      await expect(productos.getByTestId("bloque-vacio")).toHaveText(EMPTY_P, { timeout: 45_000 });
      await expect(productos.locator("[aria-busy='true']")).toHaveCount(0);
      await expect(fechas).toContainText(EMPTY_D, { timeout: 30_000 });
      const hEmpty = await heights(v, "[data-testid='bloque-vacio']");
      console.log(`[ST-10] altura esqueleto=${hLoad}px, vacío=${hEmpty}px`);
      expect(Math.abs(hLoad - hEmpty), "el esqueleto y el vacío reservan casi la misma altura (sin salto de diseño)").toBeLessThanOrEqual(16);
      expect(await v.getByTestId("bloque-error").count()).toBe(0);
      ctl.hold = null;
    });

    await test.step("2. ERROR: ambos bloques muestran «No se ha podido cargar esta sección.» con «Reintentar» (alerta), no el vacío", async () => {
      ctl.result = "error";
      await v.goto("/" + slug, { waitUntil: "domcontentloaded" });
      const err = v.getByTestId("bloque-error");
      await expect(err).toHaveCount(2, { timeout: 60_000 });
      for (const e of await err.all()) {
        await expect(e).toHaveAttribute("role", "alert");
        await expect(e.getByText("No se ha podido cargar esta sección.")).toBeVisible();
        await expect(e.getByRole("button", { name: "Reintentar", exact: true })).toBeVisible();
      }
      await expect(v.getByTestId("bloque-vacio"), "un error no se disfraza de vacío").toHaveCount(0);
      await expect(v.getByText(EMPTY_P)).toHaveCount(0);
      const hErr = await heights(v, "section[data-testid='bloque-productos'] [data-testid='bloque-error']");
      console.log(`[ST-10] altura error productos=${hErr}px`);
      expect(hErr).toBeGreaterThanOrEqual(240);
    });

    await test.step("3. REINTENTO FALLIDO: sigue el error, sin bucle ni pantalla en blanco", async () => {
      const before = ctl.calls;
      await productos.getByRole("button", { name: "Reintentar", exact: true }).click();
      await expect.poll(() => ctl.calls, { timeout: 30_000 }).toBeGreaterThan(before);
      await expect(productos.getByTestId("bloque-error")).toBeVisible();
      const after = ctl.calls;
      await v.waitForTimeout(3000);
      expect(ctl.calls - after, "no hay reintentos automáticos sin parar").toBeLessThanOrEqual(2);
    });

    await test.step("4. REINTENTO CORRECTO: desaparece el error, aparece el vacío y el foco vuelve a la sección (no se pierde en <body>)", async () => {
      ctl.result = "empty";
      await productos.getByRole("button", { name: "Reintentar", exact: true }).click();
      await expect(productos.getByTestId("bloque-error")).toHaveCount(0, { timeout: 30_000 });
      await expect(productos.getByTestId("bloque-vacio")).toHaveText(EMPTY_P);
      await expect.poll(() => v.evaluate(() => document.activeElement?.tagName ?? ""), { timeout: 10_000, message: "el foco no debe quedarse en <body>" }).not.toBe("BODY");
      const hAfter = await heights(v, "[data-testid='bloque-vacio']");
      console.log(`[ST-10] altura vacío tras reintento=${hAfter}px`);
      // Próximas fechas: su propio reintento
      await expect(v.getByTestId("bloque-error")).toHaveCount(1);
      await fechas.getByRole("button", { name: "Reintentar", exact: true }).click();
      await expect(v.getByTestId("bloque-error")).toHaveCount(0, { timeout: 30_000 });
      await expect(fechas).toContainText(EMPTY_D);
    });

    await test.step("5. Con la red real (sin interceptar) la página no muestra errores ni esqueletos persistentes", async () => {
      ctl.result = "real";
      await v.goto("/" + slug, { waitUntil: "domcontentloaded" });
      await expect(v.locator("body")).toContainText("Introducción QA", { timeout: 45_000 });
      await expect.poll(async () => await v.locator("[aria-busy='true']").count(), { timeout: 45_000 }).toBe(0);
      await expect(v.getByTestId("bloque-error")).toHaveCount(0);
    });
  } finally {
    await vctx.close().catch(() => undefined);
    await dispose(page, slug);
  }
});
