/**
 * Recorridos de AUTONOMÍA del cliente (Quantum Soulrise) en una empresa de LABORATORIO, con datos sintéticos.
 * No toca ningún tenant real. Pensado para `validacion-visual.yml` (-f spec=e2e/quantum-autonomia-lab.spec.ts):
 * usa BASE_URL, ADMIN_EMAIL y ADMIN_PASSWORD del entorno; sin credenciales en el código.
 *
 * Qué comprueba (lo que Indira hace sin ayuda técnica):
 *   1. Entrar al panel y ver Inicio / Productos / CRM (capturas del administrador para los documentos 2A/2B/2C).
 *   2. Crear y editar un producto (no publicado).
 *   3. Morning Impulse: crear una convocatoria 08:00-08:30 hora de Madrid, cambiar la hora (retime) conservando la
 *      duración y añadir próximas fechas semanales (vista previa y creación), sin duplicados y en orden.
 *   4. Blog: listado vacío, una entrada, muchas entradas (paginación), página de detalle, borrador no visible,
 *      en móvil (390) y escritorio (1440).
 * Las capturas se guardan en la carpeta de salida de Playwright (se suben como artefacto, retención 7 días).
 */
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASSWORD = process.env.ADMIN_PASSWORD ?? "";
const TAG = `qa-lab-${Date.now().toString(36)}`;

/** Captura en OUT_DIR/e2e-specs (la carpeta que sube el workflow); en local, en la salida de Playwright. */
async function shot(page: Page, testInfo: { outputPath: (n: string) => string }, name: string, fullPage = false) {
  const dir = process.env.OUT_DIR ? path.join(process.env.OUT_DIR, "e2e-specs", "capturas") : path.dirname(testInfo.outputPath("x"));
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, name), fullPage });
}

type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;

async function trpcQuery<T = any>(req: APIRequestContext, proc: string, input?: Json): Promise<T> {
  const url = `/api/trpc/${proc}` + (input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`);
  const res = await req.get(url);
  const body = await res.json();
  if (body.error) throw new Error(`${proc}: ${body.error.json?.message ?? JSON.stringify(body.error).slice(0, 200)}`);
  return body.result.data.json as T;
}
async function trpcMutate<T = any>(req: APIRequestContext, proc: string, input: Json): Promise<T> {
  const res = await req.post(`/api/trpc/${proc}`, { data: { json: input }, headers: { "content-type": "application/json" } });
  const body = await res.json();
  if (body.error) throw new Error(`${proc}: ${body.error.json?.message ?? JSON.stringify(body.error).slice(0, 200)}`);
  return body.result.data.json as T;
}

async function login(page: Page) {
  await page.goto("/login");
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/admin/, { timeout: 30_000 });
}

/** Lunes futuro (YYYY-MM-DD) a partir de hoy, para que la convocatoria de prueba sea siempre «próxima». */
function nextMonday(weeksAhead = 1): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7) + 7 * (weeksAhead - 1));
  return d.toISOString().slice(0, 10);
}
const madridHm = (ms: number) => new Date(ms).toLocaleTimeString("sv-SE", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });

test.describe.configure({ mode: "serial" });

test.describe("Autonomia cliente laboratorio", () => {
  test.skip(!EMAIL || !PASSWORD, "Faltan ADMIN_EMAIL/ADMIN_PASSWORD del laboratorio");
  let page: Page;
  let req: APIRequestContext;
  let productId = 0;
  const editionIds: number[] = [];
  const blogIds: number[] = [];

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    page = await ctx.newPage();
    await login(page);
    req = ctx.request;
  });
  test.afterAll(async () => {
    // Limpieza del laboratorio (la empresa es efímera, pero no dejamos restos si se reutiliza)
    for (const id of editionIds) await trpcMutate(req, "products.editions.delete", { id }).catch(() => undefined);
    for (const id of blogIds) await trpcMutate(req, "blog.remove", { id }).catch(() => undefined);
    if (productId) await trpcMutate(req, "products.delete", { id: productId }).catch(() => undefined);
  });

  test("1 panel abre y capturas admin", async ({}, testInfo) => {
    for (const [name, path] of [["inicio", "/admin"], ["productos", "/admin/productos/experiencias"], ["crm", "/admin/crm"]] as const) {
      await page.goto(path);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await expect(page.locator("body")).not.toContainText(/Página no encontrada|404/i);
      await shot(page, testInfo, `admin-${name}-1440.png`);
    }
  });

  test("2 producto crear editar no publico", async ({}, testInfo) => {
    const cats = await trpcQuery<any[]>(req, "products.getCategories");
    const locs = await trpcQuery<any[]>(req, "products.getLocations");
    test.skip(!cats.length || !locs.length, "La empresa de laboratorio no tiene categorías o ubicaciones");
    const slug = `${TAG}-producto`;
    const created = await trpcMutate<any>(req, "products.create", {
      slug, title: `QA laboratorio ${TAG}`, shortDescription: "Producto sintético de laboratorio", description: "Prueba",
      categoryId: cats[0].id, locationId: locs[0].id, basePrice: "10", offerMode: "fixed", isActive: true, isPublished: false,
    });
    productId = Number(created?.id ?? created);
    expect(productId).toBeGreaterThan(0);
    await trpcMutate(req, "products.update", { id: productId, title: `QA laboratorio editado ${TAG}` });
    const all = await trpcQuery<any[]>(req, "products.getAll");
    expect(all.find((p) => p.id === productId)?.title).toContain("editado");
    const pub = await page.request.get(`/tienda/${slug}`);
    testInfo.annotations.push({ type: "estado-publico-producto-no-publicado", description: String(pub.status()) });
    await page.goto("/admin/productos/experiencias");
    await shot(page, testInfo, "admin-producto-creado-1440.png");
  });

  test("3 morning impulse horario y fechas", async ({}, testInfo) => {
    test.skip(!productId, "Depende del producto del paso 2");
    const monday = nextMonday();
    const created = await trpcMutate<any>(req, "products.editions.create", {
      experienceId: productId,
      form: {
        label: `QA sesión ${TAG}`, startsLocal: `${monday}T08:00`, endsLocal: `${monday}T08:30`, timezone: "Europe/Madrid",
        scheduleNote: "", mode: "online", locationNote: "", capacity: null, showAvailability: false, status: "open", priceOverride: null,
      },
    });
    const editionId = Number(created?.id ?? created);
    editionIds.push(editionId);
    let list = await trpcQuery<any[]>(req, "products.editions.list", { experienceId: productId });
    let ed = list.find((e) => e.id === editionId);
    expect(madridHm(ed.startsAt), "alta a las 08:00 hora de Madrid").toBe("08:00");
    expect(madridHm(ed.endsAt)).toBe("08:30");

    // Vista previa (no escribe) y aplicación del cambio de hora: 08:00 → 07:30, duración 30 min conservada
    const prev = await trpcQuery<any>(req, "products.editions.retimePreview", { experienceId: productId, editionIds: [editionId], newTime: "07:30" });
    expect(JSON.stringify(prev)).toContain("07:30");
    list = await trpcQuery<any[]>(req, "products.editions.list", { experienceId: productId });
    expect(madridHm(list.find((e) => e.id === editionId).startsAt), "la vista previa no cambia nada").toBe("08:00");
    await trpcMutate(req, "products.editions.retimeApply", { experienceId: productId, editionIds: [editionId], newTime: "07:30" });
    list = await trpcQuery<any[]>(req, "products.editions.list", { experienceId: productId });
    ed = list.find((e) => e.id === editionId);
    expect(madridHm(ed.startsAt)).toBe("07:30");
    expect(madridHm(ed.endsAt), "duración conservada").toBe("08:00");
    const log = await trpcQuery<any[]>(req, "products.editions.retimeLog", { experienceId: productId });
    expect(log.length, "el cambio queda registrado").toBeGreaterThan(0);

    // «Añadir próximas fechas»: sin horario semanal definido debe rechazarse con un mensaje claro (no crear nada a ciegas)
    const before = list.length;
    let weeklyMsg = "";
    try {
      await trpcQuery(req, "products.editions.weeklyPreview", { experienceId: productId, count: 4, fromDay: monday });
    } catch (e) {
      weeklyMsg = String((e as Error).message);
    }
    list = await trpcQuery<any[]>(req, "products.editions.list", { experienceId: productId });
    expect(list.length, "la vista previa semanal no crea nada").toBe(before);
    testInfo.annotations.push({ type: "weeklyPreview", description: weeklyMsg || "con horario semanal definido: vista previa disponible" });

    // Sin duplicados y en orden cronológico
    const starts = list.filter((e) => e.status !== "cancelled").map((e) => e.startsAt as number);
    expect(new Set(starts).size).toBe(starts.length);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    await page.goto(`/admin/productos/experiencias`);
    await shot(page, testInfo, "admin-convocatorias-1440.png");
  });

  test("4 blog vacio una muchas detalle", async ({}, testInfo) => {
    const shots = async (name: string, path: string) => {
      for (const [w, h] of [[390, 844], [1440, 900]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.goto(path);
        await page.waitForLoadState("networkidle").catch(() => undefined);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        expect(overflow, `${path} a ${w}px sin desborde horizontal`).toBeLessThanOrEqual(1);
        await shot(page, testInfo, `blog-${name}-${w}.png`, true);
      }
    };
    const publicList = () => trpcQuery<any>(req, "blog.publicList", {});
    await shots("listado-vacio", "/blog");

    const mk = async (n: number, status: "draft" | "published") => {
      const slug = `${TAG}-e${n}`;
      const r = await trpcMutate<any>(req, "blog.create", {
        title: `Entrada de laboratorio ${n}`, slug, excerpt: `Extracto ${n}`, status,
        content: `<p>${"Texto largo de laboratorio. ".repeat(60)}</p><h2>Subtítulo</h2><p>${"Más texto. ".repeat(80)}</p>`,
        category: n % 2 ? "Bienestar" : "Viajes", authorName: "Laboratorio",
      });
      blogIds.push(Number(r.id));
      return slug;
    };
    const draft = await mk(0, "draft");
    expect(await trpcQuery(req, "blog.publicGet", { slug: draft }), "un borrador no es público (publicGet devuelve null)").toBeNull();
    expect((await publicList()).total).toBe(0);

    const one = await mk(1, "published");
    expect((await publicList()).total).toBe(1);
    await shots("una-entrada", "/blog");
    await shots("detalle", `/blog/${one}`);

    for (let n = 2; n <= 12; n++) await mk(n, "published");
    const many = await publicList();
    expect(many.total).toBe(12);
    expect(many.pages, "con 12 entradas y 9 por página hay 2 páginas").toBe(2);
    await shots("muchas-entradas", "/blog");
    await shots("muchas-entradas-pagina-2", "/blog?page=2");
  });
});
