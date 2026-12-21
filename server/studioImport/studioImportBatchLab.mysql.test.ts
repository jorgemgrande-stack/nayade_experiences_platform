/**
 * Ensayo de laboratorio del flujo POR LOTES de la importación de Studio con la APLICACIÓN REAL sobre MySQL
 * (opt-in, REGISTRY_TEST_DATABASE_URL). Complementa studioImportBatch.test.ts (puertos en memoria) y studioImportLab.mysql.test.ts
 * (un documento): aquí las funciones de batch.ts (validateBatch, rehearseBatch, applyBatch, batchStatus, verifyBatch,
 * withStudioBatchDeps) se ejecutan con los adaptadores REALES (MysqlImportStore, CoreMediaStorage, StudioPageGateway) dentro del
 * contexto de tenant (`withTenantDb`, la misma composición que usa scripts/studio/importBatch.ts) sobre dos empresas nuevas.
 *
 * De la CLI se ejercen collectInputs / loadState / saveState (lectura de la carpeta, estado JSON en disco). NO se ejerce
 * `runBatchCli` (analiza argv, abre la conexión con `connect`, llama a process.exit) ni `parseBatchArgs` (sus errores llaman a
 * process.exit): quedan sin cubrir.
 *
 * Datos SINTÉTICOS: imágenes servidas por un HTTP local de la propia prueba (downloadMedia con unsafeTestMode); nada real.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { startEssentialApp, data, type EssentialApp, type Co } from "../essentialApp.testkit";
import { withTenantDb } from "../_core/dbRegistry";
import { realImportDeps } from "./adapters";
import { downloadMedia } from "./download";
import type { ImportDeps } from "./engine";
import * as B from "./batch";
import { collectInputs, loadState, saveState } from "../../scripts/studio/importBatch";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (tag: string) => Buffer.concat([SIG, Buffer.from(`imagen-sintetica-${tag}`)]);
const PNG_A = png("a");
const PNG_B = png("b");

const ACTOR = "cli:lote-lab";
const KEYS = [1, 2, 3, 4, 5, 6, 7].map((i) => `ficha-lote-${i}`);

describe.skipIf(!URL_)("Importación de Studio por lotes: laboratorio (adaptadores reales, MySQL, dos empresas nuevas)", () => {
  let ess: EssentialApp;
  let admA: string;
  let admB: string;
  let server: http.Server;
  let base: string;
  let storageDir: string;
  let docsDir: string;
  let stateDir: string;
  let baseSnapA: string;
  let baseSnapB: string;
  let stateFile: string;
  let finalState: B.BatchState;
  let midState: B.BatchState;

  const toLocal = (u: string) => u.replace("https://files.example.test", base);
  const localDownload = (u: string) => downloadMedia(toLocal(u), { unsafeTestMode: true, resolver: async () => ["127.0.0.1"] });
  const mkDeps = (): ImportDeps => ({ ...realImportDeps(), download: localDownload });
  /** Misma composición que `withStudioBatchDeps`, pero con la descarga apuntando al servidor local. */
  const inTenant = <T>(co: Co, fn: (deps: ImportDeps) => Promise<T>): Promise<T> => withTenantDb(ess.ids[co], () => fn(mkDeps()));
  const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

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
  const lotePages = (co: Co = "a") => n(co, "SELECT COUNT(*) c FROM static_pages WHERE slug LIKE 'ficha-lote-%'");

  const snapshot = async (co: Co) =>
    JSON.stringify({
      pages: await ess.sql(co, "SELECT * FROM static_pages WHERE slug NOT LIKE 'ficha-lote-%' ORDER BY id"),
      blocks: await ess.sql(co, "SELECT * FROM page_blocks WHERE pageSlug NOT LIKE '%ficha-lote-%' ORDER BY id"),
      menu: await ess.sql(co, "SELECT * FROM menu_items ORDER BY id"),
      settings: await ess.sql(co, "SELECT `key`, `value` FROM system_settings ORDER BY id"),
      site: await ess.sql(co, "SELECT * FROM site_settings ORDER BY id"),
    });
  const untouched = async () => {
    expect(await snapshot("a")).toBe(baseSnapA);
    expect(await snapshot("b")).toBe(baseSnapB);
  };

  /** Ficha sintética con la estructura de una ficha real: hero, texto, imagen, tarifas enlazadas (price vacío), CTA. */
  const ficha = (slug: string, o: { status?: "draft" | "published"; heroSrc?: string } = {}) => ({
    schemaVersion: 1,
    site: { defaultLocale: "es" },
    media: [
      { id: "hero", sourceUrl: o.heroSrc ?? "https://files.example.test/a.png", originalFilename: "portada.png", alt: "Portada de ejemplo", license: "CC0", credit: "Autor de ejemplo" },
      { id: "foto", sourceUrl: "https://files.example.test/b.png", alt: "Foto de ejemplo" },
    ],
    pages: [
      {
        slug,
        title: `Ficha ${slug}`,
        locale: "es",
        status: o.status ?? "draft",
        seo: { title: `SEO ${slug}`, description: "Descripción SEO de ejemplo para la ficha." },
        blocks: [
          { type: "hero", data: { title: `Titular ${slug}`, subtitle: "Subtítulo de ejemplo", imageUrl: "media:hero", imageAlt: "", buttonLabel: "Prueba gratuita", buttonUrl: "/prueba-gratuita" } },
          { type: "text", data: { title: "Qué incluye", html: "<p>Texto de ejemplo.</p><ul><li>Primera ventaja</li><li>Segunda ventaja</li></ul>", align: "left" } },
          { type: "image", data: { url: "media:foto", alt: "", caption: "Pie de foto de ejemplo" } },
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
  const writeDoc = (key: string, doc: unknown, dir = docsDir) => fs.writeFileSync(path.join(dir, `documento-${key}.json`), JSON.stringify(doc, null, 2));
  const inputs = (dir = docsDir) => collectInputs([dir]);

  const editor = async (slug: string, co: Co = "a") => data(await ess.q(co, "cms.pageEditor", { slug }, co === "a" ? admA : admB));
  const publicPage = async (slug: string, co: Co = "a") => data(await ess.q(co, "public.getTenantPage", { slug })) ?? null;
  const manualPage = async (slug: string) => {
    expect((await ess.m("a", "cms.createSitePage", { title: "Mía", slug, template: "blank", addToMenu: false }, admA)).status).toBe(200);
    const blocks = [{ id: "m1", type: "text", data: { title: "Mía", html: "<p>Hecha a mano</p>", align: "left" } }];
    expect((await ess.m("a", "cms.savePageDraft", { slug, blocks }, admA)).status).toBe(200);
  };
  const docOf = (r: B.BatchReport, key: string) => r.documents.find((d) => d.key === key)!;

  beforeAll(async () => {
    storageDir = fs.mkdtempSync(path.join(os.tmpdir(), "import-lote-lab-st-"));
    docsDir = fs.mkdtempSync(path.join(os.tmpdir(), "import-lote-lab-docs-"));
    stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "import-lote-lab-state-"));
    stateFile = path.join(stateDir, "lote.json");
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
        case "/a.png": return send(200, "image/png", PNG_A);
        case "/b.png": return send(200, "image/png", PNG_B);
        default: return send(404, "text/plain", "no");
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://files.example.test:${(server.address() as AddressInfo).port}`;

    // Siete fichas sintéticas, una por fichero (la 7 viene con status «published» en disco: el lote debe degradarla a borrador)
    for (const k of KEYS) writeDoc(k, ficha(k, { status: k === "ficha-lote-7" ? "published" : "draft" }));

    ess = await startEssentialApp(URL_!, "implote");
    admA = await ess.login("a", "admin");
    admB = await ess.login("b", "admin");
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
    for (const d of [storageDir, docsDir, stateDir]) if (d) fs.rmSync(d, { recursive: true, force: true });
  });

  // ── 1. Validación conjunta ────────────────────────────────────────────────────────────────────────────────────────
  it("1. validate: siete fichas válidas, aviso de «published» degradado y de medios repetidos; sin BD ni escritura", async () => {
    const before = await counts();
    const ins = inputs();
    expect(ins).toHaveLength(7);
    expect(ins.every((i) => !i.readError)).toBe(true);
    const r = B.validateBatch(ins, { tenant: ess.ids.a });
    expect(r.ok).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.documents.map((d) => d.key)).toEqual(KEYS);
    expect(r.warnings.some((w) => w.kind === "published_degraded" && w.key === "ficha-lote-7")).toBe(true);
    expect(r.warnings.some((w) => w.kind === "duplicate_media_source")).toBe(true);
    expect(await counts()).toEqual(before);
    expect(loadState(path.join(stateDir, "no-existe.json"))).toBeNull();
    await untouched();
  });

  it("1b. un conjunto inválido (fichero ilegible, ficha repetida) se señala en validate y apply se niega sin escribir nada", async () => {
    const bad = fs.mkdtempSync(path.join(os.tmpdir(), "import-lote-lab-bad-"));
    try {
      writeDoc("ficha-lote-1", ficha("ficha-lote-1"), bad);
      fs.writeFileSync(path.join(bad, "documento-roto.json"), "{ esto no es json");
      fs.writeFileSync(path.join(bad, "documento-copia.json"), JSON.stringify(ficha("ficha-lote-1")));
      const ins = collectInputs([bad]);
      const v = B.validateBatch(ins, { tenant: ess.ids.a });
      expect(v.ok).toBe(false);
      expect(v.problems.some((p) => p.kind === "unreadable")).toBe(true);
      expect(v.problems.some((p) => p.kind === "duplicate_key")).toBe(true);
      const before = await counts();
      const res = await inTenant("a", (deps) => B.applyBatch(ins, deps, { tenant: ess.ids.a, actor: ACTOR, only: "ficha-lote-1", batchId: "lote-lab-bad" }));
      expect(res.report.ok).toBe(false);
      expect(res.report.refused.length).toBeGreaterThan(0);
      expect(Object.keys(res.state.docs)).toEqual([]);
      expect(await counts()).toEqual(before);
    } finally {
      fs.rmSync(bad, { recursive: true, force: true });
    }
    await untouched();
  });

  // ── 2. Ensayo general ─────────────────────────────────────────────────────────────────────────────────────────────
  it("2. rehearse no escribe nada: conteos intactos, todas las fichas «would_apply»", async () => {
    const before = await counts();
    const r = await inTenant("a", (deps) => B.rehearseBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, batchId: "lote-lab-ensayo" }));
    expect(r.mode).toBe("dry-run");
    expect(r.refused).toEqual([]);
    expect(r.conflicts).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.documents.map((d) => d.status)).toEqual(KEYS.map(() => "would_apply"));
    expect(await counts()).toEqual(before);
    expect(await lotePages()).toBe(0);
    await untouched();
  });

  // ── 3. Conflicto bloqueante y otras negativas ─────────────────────────────────────────────────────────────────────
  it("3. una página creada a mano con el mismo slug bloquea rehearse y apply: no se escribe NADA (ni las otras fichas)", async () => {
    await manualPage("ficha-lote-3");
    const before = await counts();
    const reh = await inTenant("a", (deps) => B.rehearseBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR }));
    expect(reh.ok).toBe(false);
    expect(reh.conflicts.map((c) => [c.key, c.reason])).toEqual([["ficha-lote-3", "exists_not_imported"]]);

    const res = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, requirePilot: false, batchId: "lote-lab-conf" }));
    expect(res.report.ok).toBe(false);
    expect(res.report.conflicts.map((c) => c.key)).toEqual(["ficha-lote-3"]);
    expect(res.report.documents).toEqual([]);
    expect(Object.keys(res.state.docs)).toEqual([]);
    expect(await counts()).toEqual(before);
    expect(await lotePages()).toBe(1);

    // Resolver el conflicto (la página a mano se borra)
    expect((await ess.m("a", "cms.deleteSitePage", { slug: "ficha-lote-3" }, admA)).status).toBe(200);
    expect(await lotePages()).toBe(0);
  });

  it("3b. sin operador, sin piloto o con una ficha inexistente en --only, apply se niega sin escribir", async () => {
    const before = await counts();
    const noActor = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: "  ", only: "ficha-lote-1" }));
    expect(noActor.report.ok).toBe(false);
    expect(noActor.report.refused.join(" ")).toMatch(/operador/);
    const noPilot = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR }));
    expect(noPilot.report.ok).toBe(false);
    expect(noPilot.report.refused.join(" ")).toMatch(/piloto/);
    const noSuch = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, only: "ficha-lote-99" }));
    expect(noSuch.report.ok).toBe(false);
    expect(noSuch.report.refused.join(" ")).toMatch(/ficha-lote-99/);
    expect(await counts()).toEqual(before);
    expect(await lotePages()).toBe(0);
    await untouched();
  });

  // ── 4. Piloto ─────────────────────────────────────────────────────────────────────────────────────────────────────
  it("4. apply del piloto (--only): solo existe esa ficha y es borrador; el estado queda en disco", async () => {
    const res = await inTenant("a", (deps) =>
      B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, only: "ficha-lote-1", batchId: "lote-lab-1", persist: (s) => saveState(stateFile, s) }),
    );
    expect(res.report.refused).toEqual([]);
    expect(res.report.ok).toBe(true);
    const d = docOf(res.report, "ficha-lote-1");
    expect(d.status).toBe("done");
    expect(d.pilot).toBe(true);
    expect(d.pages.map((p) => p.status)).toEqual(["created"]);
    expect(await lotePages()).toBe(1);
    expect(await pageRows("a", "ficha-lote-1")).toBe(1);
    const ed = await editor("ficha-lote-1");
    expect(ed.source).toBe("draft");
    expect(ed.page.isPublished).toBe(false);
    expect(JSON.stringify(ed.blocks)).not.toContain("media:");
    expect(ed.blocks[3].data.plans[0]).toMatchObject({ priceRefPlan: "essential", priceRefTariff: "monthly", priceRefV: "1", price: "" });
    expect(await publicPage("ficha-lote-1")).toBeNull();
    expect(await n("a", "SELECT COUNT(*) c FROM studio_import_media")).toBe(2);

    const onDisk = loadState(stateFile)!;
    expect(onDisk.batchId).toBe("lote-lab-1");
    expect(onDisk.tenant).toBe(ess.ids.a);
    expect(onDisk.actor).toBe(ACTOR);
    expect(onDisk.docs["ficha-lote-1"].status).toBe("done");
    expect(onDisk.docs["ficha-lote-1"].pilot).toBe(true);
    expect(onDisk.docs["ficha-lote-1"].pages[0].writtenHash).toHaveLength(64);
    await untouched();
  });

  // ── 5. Por lotes con batchSize, parada ante error inyectado y reanudación ─────────────────────────────────────────
  it("5. el resto por lotes: batchSize 2 procesa solo 2 fichas; luego una ficha con medio roto detiene la tanda", async () => {
    const s1 = loadState(stateFile)!;
    const r1 = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, batchSize: 2, state: s1, persist: (s) => saveState(stateFile, s) }));
    expect(r1.report.refused).toEqual([]);
    expect(r1.report.documents.filter((d) => d.status === "done").map((d) => d.key)).toEqual(["ficha-lote-1", "ficha-lote-2", "ficha-lote-3"]);
    expect(r1.report.remaining).toEqual(["ficha-lote-4", "ficha-lote-5", "ficha-lote-6", "ficha-lote-7"]);
    expect(await lotePages()).toBe(3);
    expect(await pageRows("a", "ficha-lote-4")).toBe(0);

    // Medio roto inyectado: la imagen de portada de la ficha 5 devuelve 404
    writeDoc("ficha-lote-5", ficha("ficha-lote-5", { heroSrc: "https://files.example.test/roto.png" }));
    const s2 = loadState(stateFile)!;
    const r2 = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, state: s2, persist: (s) => saveState(stateFile, s) }));
    expect(r2.report.ok).toBe(false);
    expect(r2.report.refused.join(" ")).toMatch(/Parada/);
    expect(docOf(r2.report, "ficha-lote-4").status).toBe("done");
    expect(["error", "skipped"]).toContain(docOf(r2.report, "ficha-lote-5").status);
    expect(docOf(r2.report, "ficha-lote-6").status).toBe("pending");
    expect(docOf(r2.report, "ficha-lote-7").status).toBe("pending");
    expect(r2.report.remaining).toEqual(["ficha-lote-5", "ficha-lote-6", "ficha-lote-7"]);
    // No quedan restos: ni la ficha rota ni las posteriores existen
    expect(await pageRows("a", "ficha-lote-5")).toBe(0);
    expect(await pageRows("a", "ficha-lote-6")).toBe(0);
    expect(await pageRows("a", "ficha-lote-7")).toBe(0);
    expect(await lotePages()).toBe(4);
    midState = clone(loadState(stateFile)!);
    expect(["error", "skipped"]).toContain(midState.docs["ficha-lote-5"].status);
    expect(midState.docs["ficha-lote-5"].attempts).toBe(1);
    expect(midState.docs["ficha-lote-6"]).toBeUndefined();
    await untouched();
  });

  it("6. reanudar tras corregir la ficha: solo se hacen 5, 6 y 7; sin duplicados; la 7 (published en disco) queda en borrador", async () => {
    writeDoc("ficha-lote-5", ficha("ficha-lote-5"));
    const before = await counts();
    const prevRunIds = Object.fromEntries(["ficha-lote-1", "ficha-lote-2", "ficha-lote-3", "ficha-lote-4"].map((k) => [k, midState.docs[k].runId]));
    const s = loadState(stateFile)!;
    const r = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, state: s, persist: (x) => saveState(stateFile, x) }));
    expect(r.report.refused).toEqual([]);
    expect(r.report.ok).toBe(true);
    expect(r.report.remaining).toEqual([]);
    expect(r.report.documents.map((d) => d.status)).toEqual(KEYS.map(() => "done"));
    finalState = loadState(stateFile)!;
    for (const [k, runId] of Object.entries(prevRunIds)) expect(finalState.docs[k].runId).toBe(runId); // lo ya hecho no se repite
    expect(finalState.docs["ficha-lote-5"].attempts).toBe(2);
    expect(finalState.docs["ficha-lote-1"].pilot).toBe(true);

    expect(await lotePages()).toBe(7);
    for (const k of KEYS) expect(await pageRows("a", k)).toBe(1);
    const after = await counts();
    expect(after.recs).toBe(before.recs + 3);
    expect(after.pages).toBe(before.pages + 3);
    expect(await n("a", "SELECT COUNT(*) c FROM studio_import_pages WHERE slug LIKE 'ficha-lote-%'")).toBe(7);
    expect(await n("a", "SELECT COUNT(*) c FROM studio_import_media")).toBe(2); // las mismas dos imágenes, reutilizadas
    expect(await n("a", "SELECT COUNT(*) c FROM stored_objects WHERE category = 'import-asset'")).toBe(2);
    for (const k of KEYS) {
      const ed = await editor(k);
      expect(ed.source).toBe("draft");
      expect(ed.page.isPublished).toBe(false);
      expect(await publicPage(k)).toBeNull();
    }
    const sitemap = await ess.call("a", "GET", "/sitemap.xml");
    expect(sitemap.text).not.toContain("ficha-lote-");
    await untouched();
  });

  // ── 7. Estado por ficha ───────────────────────────────────────────────────────────────────────────────────────────
  it("7. status: resultado por ficha (parada intermedia y final) sin tocar la BD", async () => {
    const before = await counts();
    const mid = B.batchStatus(midState);
    expect(mid.ok).toBe(false);
    expect(mid.documents.map((d) => [d.key, d.status === "done"])).toEqual([
      ["ficha-lote-1", true], ["ficha-lote-2", true], ["ficha-lote-3", true], ["ficha-lote-4", true], ["ficha-lote-5", false],
    ]);
    expect(mid.remaining).toEqual(["ficha-lote-5"]);
    expect(B.batchStatus(midState, "ficha-lote-6").refused.join(" ")).toMatch(/ficha-lote-6/);

    const fin = B.batchStatus(finalState);
    expect(fin.ok).toBe(true);
    expect(fin.remaining).toEqual([]);
    expect(fin.documents.map((d) => d.key)).toEqual(KEYS);
    expect(fin.documents.every((d) => d.status === "done" && d.pages.every((p) => p.status === "created"))).toBe(true);
    const one = B.batchStatus(finalState, "ficha-lote-4");
    expect(one.documents).toHaveLength(1);
    expect(one.documents[0].pilot).toBeFalsy();
    expect(await counts()).toEqual(before);
  });

  // ── 8. Idempotencia ───────────────────────────────────────────────────────────────────────────────────────────────
  it("8. idempotencia: con el estado todo «done» no escribe; con estado vacío, el motor devuelve «unchanged» por hash", async () => {
    const before = await counts();
    const same = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, state: clone(finalState) }));
    expect(same.report.ok).toBe(true);
    expect(same.report.documents.map((d) => d.status)).toEqual(KEYS.map(() => "done"));
    expect(await counts()).toEqual(before);

    const tokens: Record<string, unknown> = {};
    for (const k of KEYS) tokens[k] = (await editor(k)).token;
    const fresh = await inTenant("a", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR, requirePilot: false, batchId: "lote-lab-2" }));
    expect(fresh.report.ok).toBe(true);
    expect(fresh.report.summary.pages.unchanged).toBe(7);
    expect(fresh.report.summary.pages.created + fresh.report.summary.pages.updated).toBe(0);
    const after = await counts();
    expect(after.pages).toBe(before.pages);
    expect(after.blocks).toBe(before.blocks);
    expect(after.objects).toBe(before.objects);
    expect(after.media).toBe(before.media);
    expect(after.recs).toBe(before.recs);
    for (const k of KEYS) expect((await editor(k)).token).toBe(tokens[k]);
    await untouched();
  });

  // ── 9. Auditoría ──────────────────────────────────────────────────────────────────────────────────────────────────
  it("9. auditoría: cada ficha aplicada deja su run con la marca común del lote y el actor; ensayos y rechazos, ninguno", async () => {
    const rows = await ess.sql("a", "SELECT run_id, actor, flags FROM studio_import_runs WHERE run_id LIKE 'lote-lab-1-%'");
    expect(rows.length).toBeGreaterThanOrEqual(7);
    for (const r of rows) {
      expect(r.actor).toBe(ACTOR);
      const flags = JSON.parse(r.flags);
      expect(flags.publish).toBeFalsy();
      expect(flags.overwrite).toBeFalsy();
    }
    const ids = new Set(rows.map((r: any) => r.run_id));
    for (const k of KEYS) {
      expect(finalState.docs[k].runId?.startsWith("lote-lab-1-")).toBe(true);
      expect(ids.has(finalState.docs[k].runId)).toBe(true);
    }
    const second = await ess.sql("a", "SELECT actor FROM studio_import_runs WHERE run_id LIKE 'lote-lab-2-%'");
    expect(second).toHaveLength(7);
    expect(second.every((r: any) => r.actor === ACTOR)).toBe(true);
    // Todo run del tenant pertenece a uno de los dos lotes: ni ensayos, ni conflictos, ni rechazos escribieron runs
    expect(await n("a", "SELECT COUNT(*) c FROM studio_import_runs")).toBe(rows.length + second.length);
  });

  // ── 10. Verificación ──────────────────────────────────────────────────────────────────────────────────────────────
  it("10. verify (con withStudioBatchDeps real): limpio tras importar; detecta página editada a mano, borrada y publicada", async () => {
    const before = await counts();
    const ok = await B.withStudioBatchDeps(ess.ids.a, (deps) => B.verifyBatch(finalState, deps, { tenant: ess.ids.a }));
    expect(ok.discrepancies).toEqual([]);
    expect(ok.verified).toBe(7);
    expect(ok.ok).toBe(true);
    expect(await counts()).toEqual(before);

    // Alteraciones a mano: editar la 2, borrar la 4, publicar la 6
    const ed = await editor("ficha-lote-2");
    const blocks = ed.blocks.map((b: any, i: number) => (i === 0 ? { ...b, data: { ...b.data, title: "Editado a mano" } } : b));
    expect((await ess.m("a", "cms.savePageDraft", { slug: "ficha-lote-2", blocks, baseToken: ed.token }, admA)).status).toBe(200);
    expect((await ess.m("a", "cms.deleteSitePage", { slug: "ficha-lote-4" }, admA)).status).toBe(200);
    expect((await ess.m("a", "cms.publishPage", { slug: "ficha-lote-6" }, admA)).status).toBe(200);

    const bad = await B.withStudioBatchDeps(ess.ids.a, (deps) => B.verifyBatch(finalState, deps, { tenant: ess.ids.a }));
    expect(bad.ok).toBe(false);
    const kinds = (slug: string) => bad.discrepancies.filter((d) => d.slug === slug).map((d) => d.kind);
    expect(kinds("ficha-lote-2")).toContain("modified");
    expect(kinds("ficha-lote-4")).toEqual(["missing"]);
    expect(kinds("ficha-lote-6")).toContain("published");
    expect([...new Set(bad.discrepancies.map((d) => d.slug))].sort()).toEqual(["ficha-lote-2", "ficha-lote-4", "ficha-lote-6"]);

    const onlyOne = await B.withStudioBatchDeps(ess.ids.a, (deps) => B.verifyBatch(finalState, deps, { tenant: ess.ids.a, only: "ficha-lote-1" }));
    expect(onlyOne.ok).toBe(true);
    expect(onlyOne.verified).toBe(1);
    const unknown = await B.withStudioBatchDeps(ess.ids.a, (deps) => B.verifyBatch(finalState, deps, { tenant: ess.ids.a, only: "ficha-lote-99" }));
    expect(unknown.ok).toBe(false);

    // Un lote nuevo sobre esos mismos slugs vería la edición a mano como conflicto (y no tocaría nada)
    const reh = await inTenant("a", (deps) => B.rehearseBatch(inputs(), deps, { tenant: ess.ids.a, actor: ACTOR }));
    expect(reh.conflicts.map((c) => [c.key, c.reason])).toEqual([["ficha-lote-2", "edited_by_hand"]]);
    expect(reh.ok).toBe(false);
  });

  // ── 11. Aislamiento entre empresas ────────────────────────────────────────────────────────────────────────────────
  it("11. aislamiento: el lote en B no toca A; B tiene sus propios medios y runs; el estado de otra empresa se rechaza", async () => {
    const countsA = await counts("a");
    expect(await lotePages("b")).toBe(0);
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_runs")).toBe(0);
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_media")).toBe(0);

    const res = await inTenant("b", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.b, actor: ACTOR, requirePilot: false, batchId: "lote-lab-b" }));
    expect(res.report.ok).toBe(true);
    expect(res.state.tenant).toBe(ess.ids.b);
    expect(await counts("a")).toEqual(countsA);
    expect(await lotePages("b")).toBe(7);
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_media")).toBe(2);
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_runs WHERE run_id LIKE 'lote-lab-b-%'")).toBe(7);
    expect(await n("b", "SELECT COUNT(*) c FROM studio_import_runs")).toBe(7);
    expect((await editor("ficha-lote-1", "b")).source).toBe("draft");
    const [ma] = await ess.sql("a", "SELECT url FROM studio_import_media WHERE source_url = 'https://files.example.test/a.png'");
    const [mb] = await ess.sql("b", "SELECT url FROM studio_import_media WHERE source_url = 'https://files.example.test/a.png'");
    expect((await ess.call("b", "GET", mb.url)).status).toBe(200);
    expect((await ess.call("a", "GET", mb.url)).status).toBe(404);
    expect((await ess.call("b", "GET", ma.url)).status).toBe(404);

    // La verificación de B va con su estado y sus puertos (withStudioBatchDeps real)
    const vb = await B.withStudioBatchDeps(ess.ids.b, (deps) => B.verifyBatch(res.state, deps, { tenant: ess.ids.b }));
    expect(vb.ok).toBe(true);
    expect(vb.verified).toBe(7);

    // El estado de otra empresa se rechaza (apply y verify, en ambos sentidos) sin escribir
    const countsB = await counts("b");
    await expect(inTenant("b", (deps) => B.applyBatch(inputs(), deps, { tenant: ess.ids.b, actor: ACTOR, state: clone(finalState) }))).rejects.toThrow(/empresa/);
    await expect(B.withStudioBatchDeps(ess.ids.b, (deps) => B.verifyBatch(finalState, deps, { tenant: ess.ids.b }))).rejects.toThrow(/empresa/);
    await expect(B.withStudioBatchDeps(ess.ids.a, (deps) => B.verifyBatch(res.state, deps, { tenant: ess.ids.a }))).rejects.toThrow(/empresa/);
    expect(await counts("a")).toEqual(countsA);
    expect(await counts("b")).toEqual(countsB);
  });

  // ── 12. No intrusión ──────────────────────────────────────────────────────────────────────────────────────────────
  it("12. no intrusión: inicio, menús, ajustes y demás páginas de ambas empresas idénticos a antes del primer lote", async () => {
    await untouched();
    for (const co of ["a", "b"] as Co[]) {
      expect(await n(co, "SELECT COUNT(*) c FROM menu_items WHERE url LIKE '%ficha-lote-%'")).toBe(0);
    }
  });
});
