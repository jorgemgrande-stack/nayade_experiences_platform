/**
 * Cierre de Studio · incidencia «importar un JSON de 10 bloques da error interno», con documentos SINTÉTICOS válidos, en una
 * empresa de LABORATORIO con administrador efímero. Crea páginas «qa-e2e-imp-…» (la que se publica se retira) y las borra
 * al final. Recorrido por combinación: crear → exportar (`cms.pageExport`, con sello) → previsualizar → importar a página
 * nueva → comparar bloques y datos → reexportar → editar en el editor → reabrir → publicar → ver la web pública.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cierre-importacion-10-bloques.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, las pruebas se omiten. El sello del archivo no se escribe en el registro.
 */
import { test, expect, type Page } from "@playwright/test";
import { BLOCK_TYPES, PAGE_LIMITS, createBlock, type BlockType } from "../shared/pageBlocks";
import { BASE, HAS_ENV, createPage, dismissGuide, dispose, editorBlocks, login, openStructure, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(300_000);

const DATA_REF_KEYS = new Set(["productSlug", "categorySlug", "productId", "categoryId", "sourceId", "dataSourceId", "collectionId"]);
const TITLED: BlockType[] = ["text", "heading", "cta", "hero", "features", "faq", "stats", "columns", "cards", "tabs", "accordion", "timeline", "pricing", "gallery", "carousel", "comparison", "testimonials", "logos"];

/** Bloques completos con los valores iniciales del editor y una marca de texto en el primero que enseña título. */
function build(types: BlockType[], marker: string): any[] {
  const blocks: any[] = types.map((t) => createBlock(t) as any);
  const i = blocks.findIndex((b) => TITLED.includes(b.type) && b.data && "title" in b.data);
  if (i >= 0) blocks[i].data.title = marker;
  const j = blocks.findIndex((b) => b.type === "text");
  if (j >= 0 && i !== j) blocks[j].data.html = `<p>${marker} texto</p>`;
  return blocks;
}
const strip = (v: unknown, dropIds: boolean): unknown => {
  if (Array.isArray(v)) return v.map((x) => strip(x, dropIds));
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (dropIds && k === "id") continue;
      o[k] = DATA_REF_KEYS.has(k) ? (typeof x === "number" ? 0 : "") : strip(x, dropIds);
    }
    return o;
  }
  return v;
};
const shape = (blocks: any[], dropIds = true) => JSON.stringify(strip(blocks.map((b) => ({ type: b.type, data: b.data })), dropIds));
const noSeal = (doc: any) => { const { seal: _s, ...rest } = doc ?? {}; return JSON.stringify(rest); };

const CLEAN: BlockType[] = ["text", "image", "button", "heading", "separator", "spacer", "icon", "html", "video", "button_group"];
const INTERACTIVE: BlockType[] = ["carousel", "tabs", "accordion", "faq", "timeline", "comparison", "before_after", "countdown", "announcement", "podcast"];
const MARKETING: BlockType[] = ["contact_form", "form", "pricing", "cta", "features", "stats", "logos", "testimonials", "newsletter", "site_reviews"];
const DATA: BlockType[] = ["hero", "gallery", "columns", "cards", "slideshow", "products", "blog_posts", "upcoming_dates", "map", "modal"];
const SIMPLE: BlockType[] = ["text", "heading", "cta", "faq", "features", "stats", "button", "separator"];
const cycle = (n: number) => Array.from({ length: n }, (_, i) => SIMPLE[i % SIMPLE.length]);

type Combo = { name: string; make: (marker: string) => any[] };
const combos: Combo[] = [
  { name: "basicos", make: (m) => build(CLEAN, m) },
  { name: "interactivos", make: (m) => build(INTERACTIVE, m) },
  { name: "marketing-y-formularios", make: (m) => build(MARKETING, m) },
  { name: "datos-y-portada", make: (m) => build(DATA, m) },
  {
    name: "anidados-en-secciones",
    make: (m) => {
      const inner = (t: BlockType) => createBlock(t) as any;
      const sec = (cols: BlockType[][]) => { const s: any = createBlock("section"); s.data.layout = cols.length === 1 ? "1" : cols.length === 2 ? "1-1" : "1-1-1"; s.data.columns = cols.map((c) => ({ blocks: c.map(inner) })); return s; };
      const mod: any = createBlock("modal"); mod.data.columns = [{ blocks: [inner("text"), inner("button")] }];
      const list: any[] = [
        sec([["heading", "text"], ["image", "button"]]), sec([["cta"], ["features"], ["stats"]]), sec([["faq"]]), sec([["tabs", "text"], ["accordion"]]),
        sec([["text"], ["text"]]), createBlock("text"), createBlock("heading"), mod, createBlock("button"), createBlock("separator"),
      ];
      const first = list[0].data.columns[0].blocks[0]; first.data.title = m;
      return list;
    },
  },
  {
    name: "mezcla-con-todos-los-tipos",
    make: (m) => {
      // Selección determinista con 10 tipos distintos recorriendo el catálogo completo
      const step = Math.max(1, Math.floor(BLOCK_TYPES.length / 10));
      return build(Array.from({ length: 10 }, (_, i) => BLOCK_TYPES[(i * step + 3) % BLOCK_TYPES.length] as BlockType), m);
    },
  },
];

async function roundTrip(page: Page, name: string, makeBlocks: (m: string) => any[], expectedN: number, opts: { edit: boolean }) {
  const problems: string[] = [];
  const mark = `QA-IMP-${rnd()}`;
  const source = makeBlocks(mark);
  const created: string[] = [];
  const fail = (what: string, r?: { status: number; error?: string; raw?: string }, doc?: unknown) => {
    problems.push(`${what}${r ? ` -> ${r.status} ${r.error ?? r.raw ?? ""}` : ""}`);
    if (doc) console.log(`[importacion] ${name}: JSON del archivo (sin sello) que falla: ${noSeal(doc)}`);
  };
  try {
    const A = await createPage(page, `QA imp ${name} A`, source, "qa-e2e-imp-");
    created.push(A.slug);
    if (A.save.status !== 200) { fail(`guardar el borrador de origen (${name})`, A.save); console.log(`[importacion] ${name}: bloques de origen: ${JSON.stringify(source)}`); return problems; }
    const srcBlocks = await editorBlocks(page, A.slug);
    if (srcBlocks.length !== expectedN) problems.push(`el origen guardó ${srcBlocks.length} bloques, esperados ${expectedN}`);

    // Exportar
    const ex = await trpc(page, "cms.pageExport", { slug: A.slug }, "GET");
    if (ex.status !== 200) { fail("exportar", ex); return problems; }
    const doc = ex.data;
    const file = JSON.stringify(doc);
    console.log(`[importacion] ${name}: exportado ${doc.blocks?.length} bloques, ${file.length} bytes, dependencias: media=${doc.dependencies?.media?.length} páginas=${doc.dependencies?.pages?.length} datos=${doc.dependencies?.dataRefs?.length}`);

    // Previsualizar y validar
    const pv = await trpc(page, "cms.pageImportPreview", { file });
    if (pv.status !== 200) { fail("previsualizar la importación", pv, doc); return problems; }
    if (pv.data?.blockCount !== expectedN) problems.push(`la previsualización cuenta ${pv.data?.blockCount} bloques, esperados ${expectedN}`);

    // Importar a una página nueva
    const slugB = "qa-e2e-imp-" + rnd();
    const im = await trpc(page, "cms.pageImportDraft", { file, title: `QA imp ${name} B`, slug: slugB });
    if (im.status !== 200) { fail("importar a página nueva", im, doc); return problems; }
    created.push(slugB);

    // Mismos bloques, mismo orden, mismos datos
    const dstBlocks = await editorBlocks(page, slugB);
    if (dstBlocks.length !== srcBlocks.length) problems.push(`importada: ${dstBlocks.length} bloques frente a ${srcBlocks.length}`);
    if (dstBlocks.map((b) => b.type).join() !== srcBlocks.map((b) => b.type).join()) problems.push(`orden/tipos distintos: ${dstBlocks.map((b) => b.type).join()} frente a ${srcBlocks.map((b) => b.type).join()}`);
    const sa = shape(srcBlocks), sb = shape(dstBlocks);
    if (sa !== sb) {
      const aa = JSON.parse(sa) as any[], bb = JSON.parse(sb) as any[];
      const bad = aa.map((x, i) => (JSON.stringify(x) === JSON.stringify(bb[i]) ? -1 : i)).filter((i) => i >= 0);
      problems.push(`datos distintos en los bloques ${bad.join(",")} (${bad.map((i) => aa[i]?.type).join(",")})`);
    }
    console.log(`[importacion] ${name}: ids conservados al importar = ${srcBlocks.map((b) => b.id).join() === dstBlocks.map((b) => b.id).join()}`);

    // Reexportar: mismo contenido
    const re = await trpc(page, "cms.pageExport", { slug: slugB }, "GET");
    if (re.status !== 200) fail("reexportar", re); else if (shape(re.data.blocks, true) !== shape(doc.blocks, true)) problems.push("la reexportación no es igual a la primera exportación");

    // Publicar y ver la web pública
    const pub = await trpc(page, "cms.publishPage", { slug: slugB });
    if (pub.status !== 200) fail("publicar la importada", pub);
    else {
      const r = await page.goto("/" + slugB, { waitUntil: "domcontentloaded" });
      if (r?.status() !== 200) problems.push(`web pública de la importada: HTTP ${r?.status()}`);
      else if (!(await expect(page.locator("body")).toContainText(mark, { timeout: 30_000 }).then(() => true, () => false))) problems.push(`la web pública no muestra el texto «${mark}»`);
      await trpc(page, "cms.setPagePublished", { slug: slugB, isPublished: false });
    }

    // Edición posterior en el editor: duplicar un bloque, guardar, reabrir
    if (opts.edit) {
      await openStructure(page, slugB);
      await dismissGuide(page);
      const items = page.locator("ol[aria-label='Bloques de la página'] > li");
      const n0 = dstBlocks.length;
      if ((await items.count()) !== n0) problems.push(`el editor lista ${await items.count()} bloques, esperados ${n0}`);
      await items.first().getByRole("button", { name: "Duplicar bloque" }).click();
      const ok = await expect.poll(async () => (await editorBlocks(page, slugB)).length, { timeout: 30_000 }).toBe(n0 + 1).then(() => true, () => false);
      if (!ok) problems.push("duplicar un bloque en el editor no se guardó");
      else {
        await openStructure(page, slugB);
        const c = await page.locator("ol[aria-label='Bloques de la página'] > li").count();
        if (c !== n0 + 1) problems.push(`al reabrir el editor hay ${c} bloques, esperados ${n0 + 1}`);
      }
    }
  } finally {
    for (const s of created) await dispose(page, s);
  }
  return problems;
}

test.describe("Studio · importar páginas de 10 bloques (laboratorio)", () => {
  for (const c of combos) {
    test(`10 bloques · ${c.name}`, async ({ page }) => {
      await login(page);
      const probe = c.make("x");
      expect(probe.length).toBe(10);
      const problems = await roundTrip(page, c.name, c.make, 10, { edit: true });
      expect(problems, problems.join("\n")).toEqual([]);
    });
  }

  for (const n of [1, 50, PAGE_LIMITS.blocks]) {
    test(`límite · ${n} bloque(s)`, async ({ page }) => {
      await login(page);
      const problems = await roundTrip(page, `limite-${n}`, (m) => build(cycle(n), m), n, { edit: n < PAGE_LIMITS.blocks });
      expect(problems, problems.join("\n")).toEqual([]);
    });
  }

  test(`límite · ${PAGE_LIMITS.blocks + 1} bloques se rechazan con un aviso claro, nunca con error interno`, async ({ page }) => {
    await login(page);
    const slug = "qa-e2e-imp-" + rnd();
    const c = await trpc(page, "cms.createSitePage", { title: "QA imp 61", slug, template: "blank", addToMenu: false });
    expect(c.status, c.error).toBe(200);
    try {
      const r = await trpc(page, "cms.savePageDraft", { slug, blocks: build(cycle(PAGE_LIMITS.blocks + 1), "QA-61") });
      console.log(`[importacion] 61 bloques: HTTP ${r.status} · ${r.error ?? r.raw ?? "sin mensaje"}`);
      expect(r.status, `61 bloques no debe dar error interno: ${r.error ?? r.raw}`).toBeLessThan(500);
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.error ?? "").toMatch(/\S/);
    } finally { await dispose(page, slug); }
  });

  test("por la interfaz: «Importar página desde archivo» con un JSON de 10 bloques", async ({ page }) => {
    await login(page);
    const mark = `QA-IMP-${rnd()}`;
    const A = await createPage(page, "QA imp interfaz A", build(CLEAN, mark), "qa-e2e-imp-");
    expect(A.save.status, A.save.error).toBe(200);
    let slugB = "";
    try {
      const ex = await trpc(page, "cms.pageExport", { slug: A.slug }, "GET");
      expect(ex.status, ex.error ?? ex.raw).toBe(200);
      const file = JSON.stringify(ex.data);
      const apiErrors: string[] = [];
      page.on("response", (r) => { if (r.status() >= 400 && /\/api\/trpc\/cms\.pageImport/.test(r.url())) apiErrors.push(`${r.status()} ${r.url().replace(/\?.*/, "")}`); });

      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Más opciones", exact: true }).click({ timeout: 60_000 });
      await page.getByRole("menuitem", { name: "Importar página desde archivo" }).click();
      await page.locator("#import-file").setInputFiles({ name: "pagina-10-bloques.json", mimeType: "application/json", buffer: Buffer.from(file) });
      await expect(page.getByText("10 bloques listos para importar."), `alertas: ${apiErrors.join(" | ")}`).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("alert")).toHaveCount(0);
      await page.getByRole("button", { name: "Crear borrador" }).click();
      await expect(page).toHaveURL(/\/admin\/studio\//, { timeout: 60_000 });
      slugB = new URL(page.url()).pathname.split("/").pop()!;
      await dismissGuide(page);
      await page.getByRole("tab", { name: "Estructura" }).click({ timeout: 60_000 });
      await expect(page.locator("ol[aria-label='Bloques de la página'] > li")).toHaveCount(10, { timeout: 60_000 });
      expect(apiErrors, "peticiones de importación con error").toEqual([]);
    } finally {
      await dispose(page, A.slug);
      if (slugB) await dispose(page, slugB);
    }
  });
});
