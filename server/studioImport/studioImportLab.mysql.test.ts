/**
 * Ensayo de laboratorio de la importación de Studio con la APLICACIÓN REAL sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL).
 *
 * A diferencia de studioImport.test.ts (puertos en memoria), aquí el motor se ejecuta con los adaptadores REALES
 * (MysqlImportStore, CoreMediaStorage, StudioPageGateway) dentro del contexto de tenant (`runStudioImport` → `withTenantDb`)
 * sobre dos empresas nuevas desde la baseline, y lo importado se comprueba por las mismas rutas tRPC que usa el CMS
 * (cms.sitePages, cms.pageEditor, cms.savePageDraft, cms.pagePreview, public.getTenantPage, cms.deleteSitePage).
 *
 * Datos SINTÉTICOS: las imágenes las sirve un servidor HTTP local de la propia prueba (downloadMedia con unsafeTestMode y
 * resolutor local); dominios de ejemplo; nada de contenido ni URLs reales.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { startEssentialApp, data, type EssentialApp, type Co } from "../essentialApp.testkit";
import { runStudioImport, type ImportDeps, type ImportReport, type ImportStore, type PageGateway, type StudioImportOptions } from "./index";
import { realImportDeps } from "./adapters";
import { downloadMedia } from "./download";
import { validateImportDocument } from "../../shared/studioImport";
import * as builder from "../pageBuilderDb";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (tag: string) => Buffer.concat([SIG, Buffer.from(`imagen-sintetica-${tag}`)]);
const PNG_A = png("a");
const PNG_B = png("b");
const PNG_C = png("c");
const PNG_D = png("d");

describe.skipIf(!URL_)("Importación de Studio: ensayo de laboratorio (adaptadores reales, MySQL, dos empresas nuevas)", () => {
  let ess: EssentialApp;
  let admA: string;
  let admB: string;
  let server: http.Server;
  let base: string;
  let storageDir: string;
  let baseSnapA: string;
  let baseSnapB: string;
  const seen = { pages: new Set<string>(), media: new Set<string>() };
  const applied: Record<Co, ImportReport[]> = { a: [], b: [] };

  const toLocal = (u: string) => u.replace("https://files.example.test", base);
  const localDownload = (u: string) => downloadMedia(toLocal(u), { unsafeTestMode: true, resolver: async () => ["127.0.0.1"] });

  const removeCalls: string[] = [];
  type Over = { pages?: Partial<PageGateway>; store?: Partial<ImportStore> };
  const mkDeps = (over: Over = {}): ImportDeps => {
    const real = realImportDeps();
    const pages: PageGateway = {
      getState: (s) => real.pages.getState(s),
      create: (i) => real.pages.create(i),
      saveDraft: (i) => real.pages.saveDraft(i),
      publish: (s, a) => real.pages.publish(s, a),
      setInMenu: (s, z) => real.pages.setInMenu(s, z),
      ...over.pages,
      remove: async (s) => {
        removeCalls.push(s);
        return (over.pages?.remove ?? real.pages.remove!)(s);
      },
    };
    const store: ImportStore = {
      findMediaBySha: (s) => real.store.findMediaBySha(s),
      findMediaBySourceUrl: (s) => real.store.findMediaBySourceUrl(s),
      insertMedia: (m) => real.store.insertMedia(m),
      getPageRecord: (s) => real.store.getPageRecord(s),
      upsertPageRecord: (r) => real.store.upsertPageRecord(r),
      insertRun: (r) => real.store.insertRun(r),
      ...over.store,
    };
    return { ...real, pages, store, download: localDownload };
  };

  const imp = async (doc: unknown, o: Partial<StudioImportOptions> = {}, over?: Over, co: Co = "a"): Promise<ImportReport> => {
    const apply = o.apply ?? true;
    const r = await runStudioImport(ess.ids[co], doc, { apply, actor: "cli:laboratorio", ...o, deps: mkDeps(over) });
    r.pages.forEach((p) => seen.pages.add(p.status));
    r.media.forEach((m) => seen.media.add(m.status));
    if (apply && r.schemaVersion > 0) applied[co].push(r);
    return r;
  };

  const n = async (co: Co, q: string, p: unknown[] = []) => Number((await ess.sql(co, q, p))[0].c);
  const counts = async (co: Co = "a") => ({
    pages: await n(co, "SELECT COUNT(*) c FROM static_pages"),
    blocks: await n(co, "SELECT COUNT(*) c FROM page_blocks"),
    objects: await n(co, "SELECT COUNT(*) c FROM stored_objects"),
    runs: await n(co, "SELECT COUNT(*) c FROM studio_import_runs"),
    media: await n(co, "SELECT COUNT(*) c FROM studio_import_media"),
    recs: await n(co, "SELECT COUNT(*) c FROM studio_import_pages"),
  });
  const pageRows = (co: Co, slug: string) => n(co, "SELECT COUNT(*) c FROM static_pages WHERE slug = ?", [slug]);
  const blockRows = (co: Co, slug: string) => n(co, "SELECT COUNT(*) c FROM page_blocks WHERE pageSlug LIKE ?", [`%${slug}`]);

  /** Foto del resto del sitio: todo lo que NO es una página de laboratorio (portada, textos legales, menús, ajustes). */
  const snapshot = async (co: Co) =>
    JSON.stringify({
      pages: await ess.sql(co, "SELECT * FROM static_pages WHERE slug NOT LIKE 'ficha-lab-%' ORDER BY id"),
      blocks: await ess.sql(co, "SELECT * FROM page_blocks WHERE pageSlug NOT LIKE '%ficha-lab-%' ORDER BY id"),
      menu: await ess.sql(co, "SELECT * FROM menu_items ORDER BY id"),
      settings: await ess.sql(co, "SELECT `key`, `value` FROM system_settings ORDER BY id"),
      site: await ess.sql(co, "SELECT * FROM site_settings ORDER BY id"),
    });
  const untouched = async () => {
    expect(await snapshot("a")).toBe(baseSnapA);
    expect(await snapshot("b")).toBe(baseSnapB);
  };

  /** Documento sintético con la estructura de una ficha real: hero, texto con listas, imagen, tarifas enlazadas, CTA. */
  const ficha = (slug: string, o: { heroTitle?: string; title?: string; media?: unknown[]; heroMedia?: string; imgMedia?: string; status?: "draft" | "published" } = {}) => ({
    schemaVersion: 1,
    site: { defaultLocale: "es" },
    media: o.media ?? [
      { id: "hero", sourceUrl: "https://files.example.test/a.png", originalFilename: "portada.png", alt: "Portada de ejemplo", license: "CC0", credit: "Autor de ejemplo" },
      { id: "foto", sourceUrl: "https://files.example.test/b.png", alt: "Foto de ejemplo" },
    ],
    pages: [
      {
        slug,
        title: o.title ?? "Ficha de ejemplo",
        locale: "es",
        status: o.status ?? "draft",
        seo: { title: "Título SEO de ejemplo", description: "Descripción SEO de ejemplo para la ficha." },
        blocks: [
          { type: "hero", data: { title: o.heroTitle ?? "Titular de ejemplo", subtitle: "Subtítulo de ejemplo", imageUrl: `media:${o.heroMedia ?? "hero"}`, imageAlt: "", buttonLabel: "Prueba gratuita", buttonUrl: "/prueba-gratuita" } },
          { type: "text", data: { title: "Qué incluye", html: "<p>Texto de ejemplo.</p><ul><li>Primera ventaja</li><li>Segunda ventaja</li></ul>", align: "left" } },
          { type: "image", data: { url: `media:${o.imgMedia ?? "foto"}`, alt: "", caption: "Pie de foto de ejemplo" } },
          {
            type: "pricing",
            data: {
              title: "Tarifas",
              plans: [{ name: "Essential", priceRefPlan: "essential", priceRefTariff: "monthly", priceRefV: "1", price: "", period: "", description: "Plan de ejemplo", features: "Una\nDos\nTres", buttonLabel: "Contratar", buttonUrl: "/contratacion", button2Label: "Prueba gratuita", button2Url: "/prueba-gratuita", highlighted: "on" }],
            },
          },
          { type: "cta", data: { title: "¿Hablamos?", text: "Texto de ejemplo.", buttonLabel: "Solicitar demostración", buttonUrl: "/solicitar-demostracion", secondaryLabel: "Contratación", secondaryUrl: "/contratacion" } },
        ],
      },
    ],
  });

  const editor = async (slug: string, co: Co = "a") => data(await ess.q(co, "cms.pageEditor", { slug }, co === "a" ? admA : admB));
  const publicPage = async (slug: string, co: Co = "a") => data(await ess.q(co, "public.getTenantPage", { slug })) ?? null;
  const manualPage = async (slug: string, title: string, publish = false) => {
    expect((await ess.m("a", "cms.createSitePage", { title, slug, template: "blank", addToMenu: false }, admA)).status).toBe(200);
    const blocks = [{ id: "m1", type: "text", data: { title, html: "<p>Hecha a mano</p>", align: "left" } }];
    expect((await ess.m("a", "cms.savePageDraft", { slug, blocks }, admA)).status).toBe(200);
    if (publish) expect((await ess.m("a", "cms.publishPage", { slug }, admA)).status).toBe(200);
  };

  beforeAll(async () => {
    storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "import-lab-"));
    for (const k of ["S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET", "BUILT_IN_FORGE_API_URL", "BUILT_IN_FORGE_API_KEY"]) delete process.env[k];
    process.env.LOCAL_STORAGE_PATH = storageDir;
    const backendMod = await import("../_core/files/backend");
    const files = await import("../_core/files/service");
    backendMod.resetBackendCache();
    files.setFileServiceForTests(null);

    server = http.createServer((req, res) => {
      const send = (status: number, type: string, body: Buffer | string) => {
        res.writeHead(status, { "content-type": type });
        res.end(body);
      };
      switch (req.url) {
        case "/a.png": case "/a-copia.png": return send(200, "image/png", PNG_A);
        case "/b.png": return send(200, "image/png", PNG_B);
        case "/c.png": case "/c-copia.png": return send(200, "image/png", PNG_C);
        case "/d.png": return send(200, "image/png", PNG_D);
        case "/disfraz.png": return send(200, "image/png", "<html><script>x</script></html>");
        case "/pagina.html": return send(200, "text/html", "<html></html>");
        default: return send(404, "text/plain", "no");
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://files.example.test:${(server.address() as AddressInfo).port}`;

    ess = await startEssentialApp(URL_!, "implab");
    admA = await ess.login("a", "admin");
    admB = await ess.login("b", "admin");
    // Calentamiento: portada y textos legales iniciales (se crean al abrir la lista o la web pública)
    data(await ess.q("a", "cms.sitePages", undefined, admA));
    data(await ess.q("b", "cms.sitePages", undefined, admB));
    await publicPage("inicio", "a");
    await publicPage("inicio", "b");
    baseSnapA = await snapshot("a");
    baseSnapB = await snapshot("b");
  }, 300_000);

  afterAll(async () => {
    await ess?.close();
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    if (storageDir) fs.rmSync(storageDir, { recursive: true, force: true });
  });

  // ── 1. Validación y ensayo sin escritura ──────────────────────────────────────────────────────────────────────────
  it("1. el documento es válido y el ensayo no escribe nada (ni páginas, ni medios, ni registro)", async () => {
    const doc = ficha("ficha-lab-principal");
    expect(validateImportDocument(doc).ok).toBe(true);
    const before = await counts();
    const r = await imp(doc, { apply: false });
    expect(r.mode).toBe("dry-run");
    expect(r.summary.errors).toBe(0);
    expect(r.summary.pages.created).toBe(1);
    expect(r.summary.media.created).toBe(2);
    expect(await counts()).toEqual(before);
    expect(await pageRows("a", "ficha-lab-principal")).toBe(0);
    expect(await editor("ficha-lab-principal")).toBeNull();
    await untouched();
  });

  // ── 2. Importación efectiva ───────────────────────────────────────────────────────────────────────────────────────
  it("2. la importación crea la página en BORRADOR con imágenes /files/…, alt, SEO y tarifas enlazadas", async () => {
    const before = await counts();
    const r = await imp(ficha("ficha-lab-principal"));
    expect(r.errors).toEqual([]);
    expect(r.summary.pages.created).toBe(1);
    expect(r.summary.media.created).toBe(2);
    expect(r.pages[0].published).toBe(false);
    const after = await counts();
    expect(after.runs).toBe(before.runs + 1);
    expect(after.media).toBe(before.media + 2);
    expect(after.objects).toBe(before.objects + 2);
    expect(after.recs).toBe(before.recs + 1);

    const ed = await editor("ficha-lab-principal");
    expect(ed.source).toBe("draft");
    expect(ed.page).toMatchObject({ isPublished: false, hasDraft: true, metaTitle: "Título SEO de ejemplo", metaDescription: "Descripción SEO de ejemplo para la ficha." });
    expect(ed.blocks.map((b: any) => b.type)).toEqual(["hero", "text", "image", "pricing", "cta"]);
    const [hero, text, image, pricing, cta] = ed.blocks;
    expect(hero.data.imageUrl).toMatch(/^\/files\/[0-9A-Za-z]{26}\//);
    expect(hero.data.imageAlt).toBe("Portada de ejemplo");
    expect(image.data.url).toMatch(/^\/files\/[0-9A-Za-z]{26}\//);
    expect(image.data.alt).toBe("Foto de ejemplo");
    expect(JSON.stringify(ed.blocks)).not.toContain("media:");
    expect(text.data.html).toContain("<li>Segunda ventaja</li>");
    expect(pricing.data.plans[0]).toMatchObject({ name: "Essential", priceRefPlan: "essential", priceRefTariff: "monthly", priceRefV: "1", price: "", period: "" });
    expect(pricing.data.plans[0].buttonUrl).toBe("/contratacion");
    expect(pricing.data.plans[0].button2Url).toBe("/prueba-gratuita");
    expect(hero.data.buttonUrl).toBe("/prueba-gratuita");
    expect(cta.data.buttonUrl).toBe("/solicitar-demostracion");

    // La imagen se sirve de verdad por /files/ en SU empresa (y solo en ella)
    const img = await ess.call("a", "GET", hero.data.imageUrl);
    expect(img.status).toBe(200);
    expect(String(img.headers?.["content-type"])).toContain("image/png");
    expect((await ess.call("b", "GET", hero.data.imageUrl)).status).toBe(404);

    // Manifiesto con trazabilidad
    const [m] = await ess.sql("a", "SELECT * FROM studio_import_media WHERE source_url = ?", ["https://files.example.test/a.png"]);
    expect(m).toMatchObject({ alt: "Portada de ejemplo", license: "CC0", credit: "Autor de ejemplo", content_type: "image/png", original_filename: "portada.png" });
    expect(m.sha256).toHaveLength(64);
    await untouched();
  });

  // ── 4. Idempotencia y actualización ───────────────────────────────────────────────────────────────────────────────
  it("4. repetir lo mismo = «unchanged» sin nuevos objetos; cambiar el contenido = «updated» (sigue en borrador)", async () => {
    const before = await counts();
    const tokenBefore = (await editor("ficha-lab-principal")).token;
    const r = await imp(ficha("ficha-lab-principal"));
    expect(r.summary.pages.unchanged).toBe(1);
    expect(r.summary.media.reused_by_source).toBe(2);
    const mid = await counts();
    expect(mid.objects).toBe(before.objects);
    expect(mid.media).toBe(before.media);
    expect(mid.runs).toBe(before.runs + 1);
    expect((await editor("ficha-lab-principal")).token).toBe(tokenBefore);

    const u = await imp(ficha("ficha-lab-principal", { heroTitle: "Titular cambiado" }));
    expect(u.summary.pages.updated).toBe(1);
    const ed = await editor("ficha-lab-principal");
    expect(ed.blocks[0].data.title).toBe("Titular cambiado");
    expect(ed.page.isPublished).toBe(false);
    expect(ed.token).not.toBe(tokenBefore);
    expect((await imp(ficha("ficha-lab-principal", { heroTitle: "Titular cambiado" }))).summary.pages.unchanged).toBe(1);
    await untouched();
  });

  // ── 3. CMS: listado, editor, guardado, vista previa, nada público ─────────────────────────────────────────────────
  it("3. aparece en el CMS, se abre en el editor, se edita y guarda, la vista previa lee el borrador y la web pública no la ve", async () => {
    const list = data(await ess.q("a", "cms.sitePages", undefined, admA));
    const row = list.find((p: any) => p.slug === "ficha-lab-principal");
    expect(row).toMatchObject({ isPublished: false, hasDraft: true, isHome: false, inHeader: false, inFooter: false });

    const ed = await editor("ficha-lab-principal");
    const blocks = ed.blocks.map((b: any, i: number) => (i === 0 ? { ...b, data: { ...b.data, title: "Editado a mano" } } : b));
    const saved = await ess.m("a", "cms.savePageDraft", { slug: "ficha-lab-principal", blocks, baseToken: ed.token }, admA);
    expect(saved.status).toBe(200);
    const ed2 = await editor("ficha-lab-principal");
    expect(ed2.source).toBe("draft");
    expect(ed2.blocks[0].data.title).toBe("Editado a mano");
    expect(ed2.blocks[3].data.plans[0].priceRefPlan).toBe("essential");

    const preview = data(await ess.q("a", "cms.pagePreview", { slug: "ficha-lab-principal" }, admA));
    expect(preview.blocks[0].data.title).toBe("Editado a mano");
    expect(preview.blocks).toHaveLength(5);

    // Nada visible hasta publicar
    expect(await publicPage("ficha-lab-principal")).toBeNull();
    const sitemap = await ess.call("a", "GET", "/sitemap.xml");
    expect(sitemap.text).not.toContain("ficha-lab-principal");
    await untouched();
  });

  // ── 5. Protección de lo editado a mano ────────────────────────────────────────────────────────────────────────────
  it("5a. una página editada a mano tras importar queda «skipped»; con --overwrite solo se reescribe el borrador", async () => {
    const doc = ficha("ficha-lab-principal", { heroTitle: "Titular importado" });
    const s = await imp(doc);
    expect(s.pages[0].status).toBe("skipped");
    expect(s.pages[0].reason).toMatch(/modificado a mano/);
    expect((await editor("ficha-lab-principal")).blocks[0].data.title).toBe("Editado a mano");

    const o = await imp(doc, { overwrite: true });
    expect(o.pages[0].status).toBe("updated");
    expect(o.pages[0].reason).toMatch(/Reescrita con --overwrite/);
    const ed = await editor("ficha-lab-principal");
    expect(ed.blocks[0].data.title).toBe("Titular importado");
    expect(ed.page.isPublished).toBe(false);
    expect(await publicPage("ficha-lab-principal")).toBeNull();
    expect((await imp(doc)).pages[0].status).toBe("unchanged");
    await untouched();
  });

  it("5b. una página creada a mano con el mismo slug queda «skipped»; con --overwrite se reescribe solo el borrador", async () => {
    await manualPage("ficha-lab-manual", "Mía");
    const doc = ficha("ficha-lab-manual");
    const s = await imp(doc);
    expect(s.pages[0].status).toBe("skipped");
    expect(s.pages[0].reason).toMatch(/no la creó una importación/);
    expect((await editor("ficha-lab-manual")).blocks[0].data.title).toBe("Mía");
    const o = await imp(doc, { overwrite: true });
    expect(o.pages[0].status).toBe("updated");
    const ed = await editor("ficha-lab-manual");
    expect(ed.blocks[0].type).toBe("hero");
    expect(ed.page.isPublished).toBe(false);
  });

  it("5c. sobre una página PUBLICADA, --overwrite reescribe solo el borrador: la web pública no cambia", async () => {
    await manualPage("ficha-lab-publicada", "Publicada a mano", true);
    const pubBefore = await publicPage("ficha-lab-publicada");
    expect(pubBefore.blocks[0].data.title).toBe("Publicada a mano");
    const doc = ficha("ficha-lab-publicada");
    expect((await imp(doc)).pages[0].status).toBe("skipped");
    const o = await imp(doc, { overwrite: true });
    expect(o.pages[0].status).toBe("updated");
    expect(o.pages[0].published).toBe(false);
    const ed = await editor("ficha-lab-publicada");
    expect(ed.source).toBe("draft");
    expect(ed.blocks[0].type).toBe("hero");
    expect(ed.page.isPublished).toBe(true);
    const pubAfter = await publicPage("ficha-lab-publicada");
    expect(pubAfter.blocks[0].data.title).toBe("Publicada a mano");
    // Incluso con --publish, una página sin "status: published" en el documento no se publica
    const p = await imp(ficha("ficha-lab-publicada", { heroTitle: "Otro" }), { overwrite: true, publish: true });
    expect(p.pages[0].published).toBe(false);
    expect((await publicPage("ficha-lab-publicada")).blocks[0].data.title).toBe("Publicada a mano");
  });

  it("5d. solo publica con --publish Y status «published» en el documento; la web pública conserva las tarifas enlazadas", async () => {
    const doc = ficha("ficha-lab-estado", { status: "published" });
    const a = await imp(doc);
    expect(a.pages[0]).toMatchObject({ status: "created", published: false });
    expect(await publicPage("ficha-lab-estado")).toBeNull();
    const b = await imp(doc, { publish: true });
    expect(b.pages[0]).toMatchObject({ status: "updated", published: true });
    const pub = await publicPage("ficha-lab-estado");
    expect(pub.blocks.map((x: any) => x.type)).toEqual(["hero", "text", "image", "pricing", "cta"]);
    expect(pub.blocks[3].data.plans[0]).toMatchObject({ priceRefPlan: "essential", priceRefTariff: "monthly", priceRefV: "1", price: "" });
    expect((await imp(doc, { publish: true })).pages[0].status).toBe("unchanged");
    await untouched();
  });

  // ── 6. Medios duplicados y medios defectuosos ─────────────────────────────────────────────────────────────────────
  it("6a. medios duplicados por hash se reutilizan (en el lote y contra lo ya importado)", async () => {
    const before = await counts();
    const [a1] = await ess.sql("a", "SELECT object_id FROM studio_import_media WHERE source_url = ?", ["https://files.example.test/a.png"]);
    const doc = ficha("ficha-lab-dup", {
      media: [
        { id: "x", sourceUrl: "https://files.example.test/a-copia.png", alt: "Copia de A" },
        { id: "y", sourceUrl: "https://files.example.test/c.png", alt: "C" },
        { id: "z", sourceUrl: "https://files.example.test/c-copia.png", alt: "Copia de C" },
      ],
      heroMedia: "x",
      imgMedia: "z",
    });
    const r = await imp(doc);
    expect(r.errors).toEqual([]);
    const by = Object.fromEntries(r.media.map((m) => [m.id, m]));
    expect(by.x.status).toBe("reused");
    expect(by.x.objectId).toBe(a1.object_id);
    expect(by.y.status).toBe("created");
    expect(by.z.status).toBe("duplicate_in_batch");
    expect(r.duplicates.length).toBeGreaterThanOrEqual(2);
    const after = await counts();
    expect(after.objects).toBe(before.objects + 1);
    expect(after.media).toBe(before.media + 1);
    await untouched();
  });

  it("6b. un medio inexistente, dañado o de tipo no permitido da error en SU página sin romper otras ni dejar páginas a medias", async () => {
    const doc: any = ficha("ficha-lab-sana", {
      media: [
        { id: "ok", sourceUrl: "https://files.example.test/a.png", alt: "Buena" },
        { id: "falta", sourceUrl: "https://files.example.test/no-existe.png" },
        { id: "danado", sourceUrl: "https://files.example.test/disfraz.png" },
        { id: "tipo", sourceUrl: "https://files.example.test/pagina.html" },
      ],
      heroMedia: "ok",
      imgMedia: "ok",
    });
    const mk = (slug: string, ref: string) => ({ ...doc.pages[0], slug, blocks: doc.pages[0].blocks.map((b: any, i: number) => (i === 2 ? { ...b, data: { ...b.data, url: `media:${ref}` } } : b)) });
    doc.pages = [mk("ficha-lab-sana", "ok"), mk("ficha-lab-rota", "falta"), mk("ficha-lab-danada", "danado"), mk("ficha-lab-tipo", "tipo")];
    const before = await counts();
    const r = await imp(doc);
    const st = Object.fromEntries(r.pages.map((p) => [p.slug, p.status]));
    expect(st).toEqual({ "ficha-lab-sana": "created", "ficha-lab-rota": "error", "ficha-lab-danada": "error", "ficha-lab-tipo": "error" });
    expect(r.summary.media.error).toBe(3);
    expect(r.summary.errors).toBeGreaterThanOrEqual(6);
    for (const p of r.pages.filter((x) => x.status === "error")) expect(p.error).toMatch(/Faltan medios/);
    for (const s of ["ficha-lab-rota", "ficha-lab-danada", "ficha-lab-tipo"]) {
      expect(await pageRows("a", s)).toBe(0);
      expect(await blockRows("a", s)).toBe(0);
      expect(await n("a", "SELECT COUNT(*) c FROM studio_import_pages WHERE slug = ?", [s])).toBe(0);
    }
    expect((await editor("ficha-lab-sana")).blocks).toHaveLength(5);
    const after = await counts();
    expect(after.objects).toBe(before.objects);
    expect(after.pages).toBe(before.pages + 1);
    await untouched();
  });

  // ── 7. Documento inválido ─────────────────────────────────────────────────────────────────────────────────────────
  it("7. un documento incompleto o inválido no escribe nada ni deja registro", async () => {
    const good: any = ficha("ficha-lab-invalida");
    const sinVersion = { ...good, schemaVersion: undefined };
    const refSinMedio = ficha("ficha-lab-invalida", { heroMedia: "inexistente" });
    const bloqueRaro = { ...good, pages: [{ ...good.pages[0], blocks: [{ type: "no-existe", data: {} }] }] };
    const http_ = { ...good, media: [{ id: "hero", sourceUrl: "http://files.example.test/a.png" }, good.media[1]] };
    const before = await counts();
    for (const doc of [sinVersion, refSinMedio, bloqueRaro, http_, "no es un objeto"]) {
      const r = await imp(doc);
      expect(r.summary.errors).toBeGreaterThan(0);
      expect(r.pages).toEqual([]);
      expect(r.media).toEqual([]);
    }
    expect(await counts()).toEqual(before);
    expect(await pageRows("a", "ficha-lab-invalida")).toBe(0);
    await untouched();
  });

  // ── 8. Interrupción y reanudación ─────────────────────────────────────────────────────────────────────────────────
  it("8a. fallo tras crear la página: no queda a medias y repetir converge sin duplicados", async () => {
    const doc = ficha("ficha-lab-corte");
    const r = await imp(doc, {}, { pages: { saveDraft: async () => { throw new Error("fallo inyectado"); } } });
    expect(r.pages[0].status).toBe("error");
    expect(r.pages[0].error).toMatch(/fallo inyectado.*retirado/);
    expect(await pageRows("a", "ficha-lab-corte")).toBe(0);
    expect(await blockRows("a", "ficha-lab-corte")).toBe(0);
    expect(await n("a", "SELECT COUNT(*) c FROM studio_import_pages WHERE slug = 'ficha-lab-corte'")).toBe(0);
    expect((await imp(doc)).pages[0].status).toBe("created");
    expect((await imp(doc)).pages[0].status).toBe("unchanged");
    expect(await pageRows("a", "ficha-lab-corte")).toBe(1);
    await untouched();
  });

  it("8b. fallo al anotar el registro: la página nueva se retira y repetir converge", async () => {
    const doc = ficha("ficha-lab-corte2");
    const r = await imp(doc, {}, { store: { upsertPageRecord: async () => { throw new Error("registro caído"); } } });
    expect(r.pages[0].status).toBe("error");
    expect(await pageRows("a", "ficha-lab-corte2")).toBe(0);
    expect((await imp(doc)).pages[0].status).toBe("created");
    expect((await imp(doc)).pages[0].status).toBe("unchanged");
  });

  it("8c. caída total (ni siquiera se puede retirar): la página queda en borrador y se recupera con --overwrite, sin duplicados", async () => {
    const doc = ficha("ficha-lab-corte3");
    const dead = { saveDraft: async () => { throw new Error("caída"); }, remove: async () => { throw new Error("caída"); } };
    const r = await imp(doc, {}, { pages: dead });
    expect(r.pages[0].status).toBe("error");
    expect(await pageRows("a", "ficha-lab-corte3")).toBe(1);
    expect((await editor("ficha-lab-corte3")).page.isPublished).toBe(false);
    // Sin registro de la importación no se pisa sin permiso explícito
    expect((await imp(doc)).pages[0].status).toBe("skipped");
    expect((await imp(doc, { overwrite: true })).pages[0].status).toBe("updated");
    expect((await imp(doc)).pages[0].status).toBe("unchanged");
    expect(await pageRows("a", "ficha-lab-corte3")).toBe(1);
    expect((await editor("ficha-lab-corte3")).blocks).toHaveLength(5);
  });

  it("8d. fallo a mitad de una ACTUALIZACIÓN (ajustes escritos, bloques no): limitación documentada, se recupera con --overwrite", async () => {
    const doc1 = ficha("ficha-lab-corte4");
    expect((await imp(doc1)).pages[0].status).toBe("created");
    const doc2 = ficha("ficha-lab-corte4", { title: "Título cambiado a mitad" });
    const half = {
      saveDraft: async (i: Parameters<PageGateway["saveDraft"]>[0]) => {
        await builder.updatePageSettings({ slug: i.slug, title: i.title, metaTitle: i.metaTitle, metaDescription: i.metaDescription });
        throw new Error("caída a mitad");
      },
    };
    expect((await imp(doc2, {}, { pages: half })).pages[0].status).toBe("error");
    // Ajustes nuevos con bloques antiguos: el motor lo ve como edición manual y no pisa sin --overwrite
    expect((await imp(doc2)).pages[0].status).toBe("skipped");
    expect((await imp(doc2, { overwrite: true })).pages[0].status).toBe("updated");
    expect((await imp(doc2)).pages[0].status).toBe("unchanged");
    expect(await pageRows("a", "ficha-lab-corte4")).toBe(1);
    await untouched();
  });

  it("8e. fallo DESPUÉS de publicar: la página publicada por esa ejecución NO se retira (error claro); repetir converge", async () => {
    const slug = "ficha-lab-corte5";
    const doc = ficha(slug, { status: "published" });
    const r = await imp(doc, { publish: true }, { store: { upsertPageRecord: async () => { throw new Error("registro caído"); } } });
    expect(r.pages[0].status).toBe("error");
    expect(r.pages[0].published).toBe(true);
    expect(r.pages[0].error).toMatch(/registro caído.*ya está publicada/);
    // Sigue en la web, coherente (bloques publicados, sin borrador), y remove no se invocó
    expect(await pageRows("a", slug)).toBe(1);
    expect((await publicPage(slug)).blocks).toHaveLength(5);
    const ed = await editor(slug);
    expect(ed).toMatchObject({ source: "published" });
    expect(ed.page.isPublished).toBe(true);
    expect(removeCalls).not.toContain(slug);
    // Sin huella no se pisa sin permiso; con --overwrite converge sin duplicados y sin despublicar
    expect((await imp(doc, { publish: true })).pages[0].status).toBe("skipped");
    const o = await imp(doc, { publish: true, overwrite: true });
    expect(o.pages[0]).toMatchObject({ status: "updated", published: true });
    expect((await publicPage(slug)).blocks).toHaveLength(5);
    expect((await imp(doc, { publish: true })).pages[0].status).toBe("unchanged");
    expect(await pageRows("a", slug)).toBe(1);
    await untouched();
  });

  it("8f. fallo al enlazar el menú: el error queda en el informe de menú, la página se conserva y no se toca el menú", async () => {
    const slug = "ficha-lab-menu";
    const doc = { ...ficha(slug), menu: { header: [{ pageSlug: slug }] } };
    const r = await imp(doc, {}, { pages: { setInMenu: async () => { throw new Error("menú caído"); } } });
    expect(r.pages[0].status).toBe("created");
    expect(r.menu[0]).toMatchObject({ zone: "header", pageSlug: slug, status: "error" });
    expect(r.summary.errors).toBe(1);
    expect(await pageRows("a", slug)).toBe(1);
    await untouched();
    // Repetir enlaza el menú; el menú del documento se deshace al eliminar la página
    const again = await imp(doc);
    expect(again.pages[0].status).toBe("unchanged");
    expect(again.menu[0].status).toBe("linked");
    expect(await n("a", "SELECT COUNT(*) c FROM menu_items WHERE url = ?", [`/${slug}`])).toBe(1);
    expect((await ess.m("a", "cms.deleteSitePage", { slug }, admA)).status).toBe(200);
    await untouched();
  });

  // ── 9. Importaciones simultáneas ──────────────────────────────────────────────────────────────────────────────────
  it("9. dos importaciones simultáneas del mismo documento no duplican: una crea, la otra falla o se omite limpiamente", async () => {
    const doc = ficha("ficha-lab-carrera", {
      media: [{ id: "hero", sourceUrl: "https://files.example.test/d.png", alt: "D" }, { id: "foto", sourceUrl: "https://files.example.test/b.png", alt: "B" }],
    });
    const [r1, r2] = await Promise.all([imp(doc), imp(doc)]);
    const statuses = [r1.pages[0].status, r2.pages[0].status];
    expect(statuses.filter((s) => s === "created")).toHaveLength(1);
    for (const s of statuses.filter((x) => x !== "created")) expect(["error", "skipped", "unchanged"]).toContain(s);
    expect(await pageRows("a", "ficha-lab-carrera")).toBe(1);
    expect(await n("a", "SELECT COUNT(*) c FROM studio_import_pages WHERE slug = 'ficha-lab-carrera'")).toBe(1);
    // Un único registro de medio por hash (único por empresa)
    const [d] = await ess.sql("a", "SELECT sha256 FROM studio_import_media WHERE source_url = 'https://files.example.test/d.png'");
    expect(await n("a", "SELECT COUNT(*) c FROM studio_import_media WHERE sha256 = ?", [d.sha256])).toBe(1);
    expect((await editor("ficha-lab-carrera")).blocks).toHaveLength(5);
    expect((await imp(doc)).pages[0].status).toBe("unchanged");
    await untouched();
  });

  // ── 11. Auditoría ─────────────────────────────────────────────────────────────────────────────────────────────────
  it("11. cada importación aplicada deja su registro en studio_import_runs (actor, opciones y resumen); el ensayo y lo inválido, no", async () => {
    const rows = await ess.sql("a", "SELECT * FROM studio_import_runs ORDER BY id");
    const valid = applied.a;
    expect(rows).toHaveLength(valid.length);
    for (const rep of valid) {
      const row = rows.find((x: any) => x.run_id === rep.runId);
      expect(row).toBeTruthy();
      expect(row.actor).toBe("cli:laboratorio");
      expect(row.schema_version).toBe(1);
      expect(row.flags).toBe(JSON.stringify(rep.flags));
      expect(JSON.parse(row.summary)).toEqual(rep.summary);
      const full = JSON.parse(row.report);
      expect(full.runId).toBe(rep.runId);
      expect(full.pages.map((p: any) => p.slug)).toEqual(rep.pages.map((p) => p.slug));
      expect(Math.abs(Number(row.created_at) - Date.now())).toBeLessThan(3_600_000);
    }
    expect(rows.some((x: any) => JSON.parse(x.flags).overwrite === true)).toBe(true);
    expect(rows.some((x: any) => JSON.parse(x.flags).publish === true)).toBe(true);
  });

  // ── 10. Aislamiento entre empresas ────────────────────────────────────────────────────────────────────────────────
  it("10. aislamiento: la empresa B no ve nada de A; importar en B no toca A; una empresa inexistente no escribe", async () => {
    expect(await n("b", "SELECT COUNT(*) c FROM static_pages WHERE slug LIKE 'ficha-lab-%'")).toBe(0);
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_media")).toBe(0);
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_runs")).toBe(0);
    expect(await n("b", "SELECT COUNT(*) c FROM stored_objects WHERE category = 'import-asset'")).toBe(0);
    expect(await editor("ficha-lab-principal", "b")).toBeNull();

    const tokenA = (await editor("ficha-lab-estado")).token;
    const countsA = await counts("a");
    const rb = await imp(ficha("ficha-lab-estado"), {}, undefined, "b");
    expect(rb.pages[0].status).toBe("created");
    expect(rb.media.every((m) => m.status === "created")).toBe(true);
    expect(await counts("a")).toEqual(countsA);
    expect((await editor("ficha-lab-estado")).token).toBe(tokenA);
    expect((await editor("ficha-lab-estado", "b")).source).toBe("draft");
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_runs")).toBe(1);
    const [ma] = await ess.sql("a", "SELECT object_id, url FROM studio_import_media WHERE source_url = 'https://files.example.test/a.png'");
    const [mb] = await ess.sql("b", "SELECT object_id, url FROM studio_import_media WHERE source_url = 'https://files.example.test/a.png'");
    expect(mb.object_id).not.toBe(ma.object_id);
    expect((await ess.call("b", "GET", mb.url)).status).toBe(200);
    expect((await ess.call("a", "GET", mb.url)).status).toBe(404);

    // Una empresa que no existe en el registro: rechazada sin escribir
    const ghost = await runStudioImport("empresa-inexistente-lab", ficha("ficha-lab-fantasma"), { apply: true, actor: "cli:laboratorio", deps: mkDeps() }).then(() => "ok", () => "rechazada");
    expect(ghost).toBe("rechazada");
    await untouched();
  });

  // ── 12. No intrusión: portada y secciones protegidas ──────────────────────────────────────────────────────────────
  it("12. una ficha no toca portada, menús ni ajustes; apuntar a «inicio» no la modifica", async () => {
    const doc: any = ficha("inicio");
    const r = await imp(doc);
    expect(r.pages[0]?.status === "skipped" || r.pages[0]?.status === "error" || r.summary.errors > 0).toBe(true);
    await untouched();
    const r2 = await imp(ficha("inicio"), { overwrite: false, publish: true });
    expect(r2.pages[0]?.status).not.toBe("created");
    await untouched();
    expect(await n("a", "SELECT COUNT(*) c FROM menu_items WHERE url LIKE '%ficha-lab-%'")).toBe(0);
  });

  // ── Alcance de «eliminar página» (la reversión) ───────────────────────────────────────────────────────────────────
  it("14b. eliminar una página importada solo borra SU página, borrador, versiones y enlaces de menú; nada compartido ni de otras páginas", async () => {
    const X = "ficha-lab-borrar";
    const Y = "ficha-lab-queda";
    const docX = { ...ficha(X, { status: "published" }), menu: { header: [{ pageSlug: X }], footer: [{ pageSlug: X }] } };
    const docY = { ...ficha(Y), menu: { header: [{ pageSlug: Y }] } };
    expect((await imp(docX, { publish: true })).summary.menuLinks).toBe(2);
    expect((await imp(docY)).summary.menuLinks).toBe(1);
    expect(await blockRows("a", X)).toBeGreaterThanOrEqual(2); // publicada + versión
    expect(await n("a", "SELECT COUNT(*) c FROM menu_items WHERE url = ?", [`/${X}`])).toBe(2);
    const others = async () =>
      JSON.stringify({
        pages: await ess.sql("a", "SELECT * FROM static_pages WHERE slug <> ? ORDER BY id", [X]),
        blocks: await ess.sql("a", "SELECT * FROM page_blocks WHERE pageSlug NOT LIKE ? ORDER BY id", [`%${X}`]),
        menu: await ess.sql("a", "SELECT * FROM menu_items WHERE url <> ? ORDER BY id", [`/${X}`]),
        settings: await ess.sql("a", "SELECT `key`, `value` FROM system_settings ORDER BY id"),
        site: await ess.sql("a", "SELECT * FROM site_settings ORDER BY id"),
        media: await ess.sql("a", "SELECT * FROM studio_import_media ORDER BY id"),
        recs: await ess.sql("a", "SELECT * FROM studio_import_pages WHERE slug <> ? ORDER BY id", [X]),
        runs: await ess.sql("a", "SELECT run_id FROM studio_import_runs ORDER BY id"),
        objects: await ess.sql("a", "SELECT * FROM stored_objects ORDER BY object_id"),
      });
    const before = await others();
    const img = (await editor(Y)).blocks[0].data.imageUrl as string;
    expect((await ess.m("a", "cms.deleteSitePage", { slug: X }, admA)).status).toBe(200);
    expect(await others()).toBe(before);
    expect(await pageRows("a", X)).toBe(0);
    expect(await blockRows("a", X)).toBe(0);
    expect(await n("a", "SELECT COUNT(*) c FROM menu_items WHERE url = ?", [`/${X}`])).toBe(0);
    expect(await publicPage(X)).toBeNull();
    // La otra ficha, su menú y la imagen compartida siguen intactas
    expect((await editor(Y)).blocks).toHaveLength(5);
    expect(await n("a", "SELECT COUNT(*) c FROM menu_items WHERE url = ?", [`/${Y}`])).toBe(1);
    expect((await ess.call("a", "GET", img)).status).toBe(200);
    // Limpieza del laboratorio: el sitio vuelve a la foto inicial
    expect((await ess.m("a", "cms.deleteSitePage", { slug: Y }, admA)).status).toBe(200);
    await untouched();
  });

  // ── 14. Reversión ─────────────────────────────────────────────────────────────────────────────────────────────────
  it("14. deshacer una importación = eliminar la página desde el CMS; el registro queda coherente y se puede reimportar", async () => {
    const slug = "ficha-lab-principal";
    const before = await counts();
    const ed = await editor(slug);
    const img = ed.blocks[0].data.imageUrl as string;
    expect((await ess.m("a", "cms.deleteSitePage", { slug }, admA)).status).toBe(200);
    expect(await pageRows("a", slug)).toBe(0);
    expect(await blockRows("a", slug)).toBe(0);
    expect(await editor(slug)).toBeNull();
    expect(data(await ess.q("a", "cms.sitePages", undefined, admA)).some((p: any) => p.slug === slug)).toBe(false);
    expect(await publicPage(slug)).toBeNull();
    await untouched();
    // Los medios importados se conservan (manifiesto y objetos: otras páginas pueden usarlos); la huella de la página queda
    const mid = await counts();
    expect(mid.objects).toBe(before.objects);
    expect(mid.media).toBe(before.media);
    expect(mid.recs).toBe(before.recs);
    expect((await ess.call("a", "GET", img)).status).toBe(200);
    // Coherencia: con la huella obsoleta y sin página, reimportar la CREA de nuevo y después queda sin cambios
    const re = await imp(ficha(slug, { heroTitle: "Titular importado" }));
    expect(re.pages[0].status).toBe("created");
    expect(re.summary.media.reused_by_source).toBe(2);
    expect((await imp(ficha(slug, { heroTitle: "Titular importado" }))).pages[0].status).toBe("unchanged");
    expect((await counts()).objects).toBe(before.objects);
    expect((await editor(slug)).page.isPublished).toBe(false);
    await untouched();
  });

  // ── 13. Los cinco estados ─────────────────────────────────────────────────────────────────────────────────────────
  it("13. los cinco estados de página y los estados de medio aparecen en casos comprobados", () => {
    expect(Array.from(seen.pages).sort()).toEqual(["created", "error", "skipped", "unchanged", "updated"]);
    // remove solo se invocó sobre páginas que esa misma ejecución acababa de crear (nunca sobre una existente ni publicada)
    expect(Array.from(new Set(removeCalls)).sort()).toEqual(["ficha-lab-corte", "ficha-lab-corte2", "ficha-lab-corte3"]);
    for (const s of ["created", "reused", "reused_by_source", "duplicate_in_batch", "error"]) expect(seen.media.has(s)).toBe(true);
  });
});
