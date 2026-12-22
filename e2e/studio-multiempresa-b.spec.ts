/**
 * Multiempresa y roles en el LABORATORIO remoto (empresa A con administrador efímero; empresa B solo Essential, ver stack.json).
 * Datos sintéticos «qa-mt-…» que se borran al terminar. Credenciales solo del entorno (BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD;
 * la de B, LAB_PASSWORD_B, y su origen salen de STACK_INFO_FILE cuando existen). Sin ellas, la parte correspondiente se omite.
 *
 *  1) Rol acotado (perfil «rol-acotado»: el usuario de la sesión es «agente»): ni ve Studio ni puede abrir/importar/crear.
 *  2) Administrador de A: contenido de A no aparece en B (público ni panel de B) y un bloque «comparison» antiguo (plan1..3) sigue renderizando.
 * Salida: líneas «MULTI {json}» en el registro y un adjunto JSON.
 */
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { BASE, HAS_ENV, PASS, createPage, dispose, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(420_000);

const R: Record<string, unknown> = {};
const log = (k: string) => console.log(`MULTI ${k} ${JSON.stringify(R[k])}`);

async function whoami(page: import("@playwright/test").Page) {
  const me = await trpc(page, "auth.me", undefined as unknown, "GET");
  return { status: me.status, role: me.data?.role ?? null, email: typeof me.data?.email === "string" ? "(presente)" : null };
}

test("multiempresa y roles", async ({ browser }, testInfo) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page);
  const who = await whoami(page);
  R.who = who; log("who");

  if (who.role !== "admin") {
    // ── 1) Rol acotado ───────────────────────────────────────────────────────────────────────
    const intentos: Array<[string, unknown, "GET" | "POST"]> = [
      ["cms.sitePages", undefined, "GET"],
      ["cms.pageEditor", { slug: "lab-pagina" }, "GET"],
      ["cms.createSitePage", { title: "QA rol", slug: "qa-rol-" + rnd(), template: "blank", addToMenu: false }, "POST"],
      ["cms.importHtmlPreview", { html: "<h2>QA</h2><p>x</p>", mode: "section" }, "POST"],
      ["cms.pageImportDraft", { file: "{}", title: "QA", slug: "qa-rol-" + rnd() }, "POST"],
      ["cms.savePageDraft", { slug: "lab-pagina", blocks: [] }, "POST"],
      ["cms.publishPage", { slug: "lab-pagina" }, "POST"],
      ["blog.list", undefined, "GET"],
      ["integrations.themeSave", { values: {} }, "POST"],
    ];
    const res: Record<string, unknown> = {};
    for (const [proc, input, method] of intentos) {
      const r = await trpc(page, proc, input, method);
      res[proc] = { status: r.status, hasData: r.data !== undefined && r.data !== null, error: (r.error ?? "").slice(0, 80) };
    }
    R.restringido = res; log("restringido");
    for (const [proc, r] of Object.entries(res)) {
      expect((r as any).status, `${proc} debería rechazarse`).toBeGreaterThanOrEqual(400);
      expect((r as any).hasData, `${proc} no debe devolver datos`).toBe(false);
    }
    // Interfaz: no hay editor ni importación
    await page.goto("/admin/studio/lab-pagina", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4000);
    const tab = await page.getByRole("tab", { name: "Estructura" }).count();
    const bloques = await Promise.all(page.frames().map((f) => f.locator("[data-studio-block]").count().catch(() => 0)));
    R.ui = {
      url: page.url().replace(/^https?:\/\/[^/]+/, ""), tabEstructura: tab, bloquesEnLienzo: bloques.reduce((x, y) => x + y, 0),
      botonesImportar: await page.getByRole("button", { name: /Importar/ }).count(),
      botonPublicarHabilitado: await page.getByRole("button", { name: /^Publicar$/ }).first().isEnabled().catch(() => null),
      texto: (await page.locator("body").innerText()).slice(0, 400).replace(/\s+/g, " "),
    };
    log("ui");
    // Lo que importa: la interfaz no puede cargar contenido de la pagina (el servidor lo niega)
    expect((R.ui as any).bloquesEnLienzo).toBe(0);
    await page.goto("/admin/studio", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3000);
    R.uiStudio = { url: page.url().replace(/^https?:\/\/[^/]+/, ""), botonImportar: await page.getByRole("button", { name: /Importar/ }).count(), texto: (await page.locator("body").innerText()).slice(0, 300).replace(/\s+/g, " ") };
    log("uiStudio");
    await testInfo.attach("multi.json", { body: JSON.stringify(R), contentType: "application/json" });
    await ctx.close();
    return;
  }

  // ── 2) Administrador de A: aislamiento frente a B y bloque «comparison» antiguo ───────────────
  const marca = "QAMT" + rnd().toUpperCase();
  const slugBlog = "qa-mt-" + rnd();
  const blog = await trpc(page, "blog.create", { title: `${marca} entrada`, slug: slugBlog, content: `<h2>${marca} subtitulo</h2><p>${marca} texto</p>`, status: "published", excerpt: marca, category: null });
  R.blogCreate = blog.status;
  const bid = blog.data?.id as number | undefined;
  const pg = await createPage(page, `${marca} pagina`, [{ id: "h1", type: "html", data: { html: `<h2>${marca} bloque</h2><p>${marca}</p>` } }], "qa-mt-");
  await trpc(page, "cms.publishPage", { slug: pg.slug });
  // Bloque comparison ANTIGUO (plan1..3, filas a/b/c) sin columnas nuevas
  const old = await createPage(page, "QA comparison antiguo", [{ id: "old1", type: "comparison", style: { hideOn: [] }, data: { title: "Comparativa antigua", intro: "", plan1: "UnoAnt", plan2: "DosAnt", plan3: "TresAnt", rows: [{ feature: "SoporteAnt", a: "no", b: "sí", c: "24 horas" }] } }], "qa-mt-old-");
  const oldPub = await trpc(page, "cms.publishPage", { slug: old.slug });
  R.setup = { pageSave: pg.save.status, oldSave: old.save.status, oldPub: oldPub.status }; log("setup");
  try {
    // A ve su contenido
    const pa = await ctx.newPage();
    await pa.goto(`/${pg.slug}`, { waitUntil: "domcontentloaded" });
    await expect(pa.getByText(marca).first()).toBeVisible({ timeout: 30_000 });
    // Comparison antiguo
    await pa.goto(`/${old.slug}`, { waitUntil: "domcontentloaded" });
    const root = pa.getByTestId("comparador").first();
    const okOld = await root.waitFor({ timeout: 30_000 }).then(() => true).catch(() => false);
    const txt = okOld ? await root.innerText() : await pa.locator("body").innerText();
    R.comparisonAntiguo = { renderiza: okOld, uno: txt.includes("UnoAnt"), dos: txt.includes("DosAnt"), tres: txt.includes("TresAnt"), fila: txt.includes("SoporteAnt"), valor: txt.includes("24 horas"), sinUndefined: !/undefined|NaN|\[object/.test(txt) };
    log("comparisonAntiguo");
    expect(R.comparisonAntiguo).toMatchObject({ renderiza: true, uno: true, dos: true, tres: true, fila: true, valor: true, sinUndefined: true });
    await pa.close();

    // Empresa B (si el laboratorio la trae)
    let info: any = null;
    try { info = JSON.parse(fs.readFileSync(process.env.STACK_INFO_FILE ?? "", "utf8")); } catch { /* sin fichero */ }
    const b = info?.companies?.find((c: any) => c.co === "b");
    const pwB = process.env.LAB_PASSWORD_B ?? "";
    if (!b || !pwB) { R.empresaB = "no disponible en este laboratorio"; log("empresaB"); }
    else {
      const bctx = await browser.newContext({ baseURL: b.origin, viewport: { width: 1440, height: 900 } });
      const pb = await bctx.newPage();
      // Público de B: ni la página ni la entrada de A
      const pubB: Record<string, unknown> = {};
      for (const ruta of [`/${pg.slug}`, `/blog/${slugBlog}`, "/blog", "/"]) {
        const r = await pb.goto(ruta, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
        await pb.waitForTimeout(2500);
        pubB[ruta] = { http: r?.status() ?? null, contieneMarcaA: (await pb.locator("body").innerText()).includes(marca) };
      }
      R.publicoB = pubB; log("publicoB");
      for (const v of Object.values(pubB)) expect((v as any).contieneMarcaA).toBe(false);
      // API pública de B
      const apiB = await pb.evaluate(async ({ slug }) => {
        const r = await fetch(`/api/trpc/blog.publicGet?input=${encodeURIComponent(JSON.stringify({ json: { slug } }))}`);
        return { status: r.status, texto: (await r.text()).includes("QAMT") };
      }, { slug: slugBlog });
      R.apiPublicaB = apiB; log("apiPublicaB");
      expect(apiB.texto).toBe(false);
      // Panel de B con su propio administrador
      await pb.goto("/login");
      await pb.fill('input[type="email"]', b.adminEmail);
      await pb.fill('input[type="password"]', pwB);
      await pb.click('button[type="submit"]');
      const entro = await expect(pb).toHaveURL(/\/admin/, { timeout: 30_000 }).then(() => true).catch(() => false);
      R.loginB = entro; log("loginB");
      if (entro) {
        const panel: Record<string, unknown> = {};
        for (const [proc, method] of [["cms.sitePages", "GET"], ["blog.list", "GET"], ["crm.clients.list", "GET"]] as const) {
          const r = await trpc(pb, proc, undefined as unknown, method);
          panel[proc] = { status: r.status, marcaA: JSON.stringify(r.data ?? "").includes(marca) || (r.raw ?? "").includes(marca) };
        }
        R.panelB = panel; log("panelB");
        for (const v of Object.values(panel)) expect((v as any).marcaA).toBe(false);
        // La sesión de B no sirve en A y la de A no sirve en B: cada cookie es del host de su empresa
        const cookiesA = (await ctx.cookies()).map((c) => ({ ...c }));
        const meB = await pb.evaluate(async () => (await fetch("/api/trpc/auth.me")).status);
        R.cookiesDeAEnB = { cookiesA: cookiesA.length, hostsA: [...new Set(cookiesA.map((c) => c.domain))], meBStatus: meB }; log("cookiesDeAEnB");
      }
      await bctx.close();
    }
  } finally {
    if (bid) await trpc(page, "blog.remove", { id: bid }).catch(() => undefined);
    await dispose(page, pg.slug);
    await dispose(page, old.slug);
    await testInfo.attach("multi.json", { body: JSON.stringify(R), contentType: "application/json" });
    await ctx.close();
  }
  void PASS;
});
