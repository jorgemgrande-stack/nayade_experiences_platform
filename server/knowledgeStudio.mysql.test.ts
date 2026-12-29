/**
 * Studio como fuente principal de Elephant Knowledge sobre MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): páginas y bloques
 * SINTÉTICOS insertados en la base de una empresa nueva. Verifica borradores/versiones/puntos, despublicadas, bloques ocultos y
 * fuera de vigencia, sincronización incremental, ediciones manuales y que todo lo nuevo nace pendiente y sin clasificar.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Elephant Knowledge · Studio sobre MySQL", () => {
  let ess: EssentialApp;
  let ad: string;
  const m = (proc: string, input?: unknown) => ess.m("a" as Co, `knowledge.${proc}`, input, ad);
  const q = (proc: string, input?: unknown) => ess.q("a" as Co, `knowledge.${proc}`, input, ad);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => { const r = await p; if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`); return data(r); };
  const sql = (s: string, p: unknown[] = []) => ess.sql("a" as Co, s, p);
  const block = (slug: string, type: string, d: unknown, visible = 1) => sql("INSERT INTO page_blocks (pageSlug, blockType, sortOrder, data, isVisible) VALUES (?, ?, 1, ?, ?)", [slug, type, JSON.stringify(d), visible]);
  const entries = async () => (await ok(q("list", { source: "studio" }))) as any[];

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "knowledge-studio");
    // Knowledge va incluido con las funciones de IA: estas empresas de prueba las tienen contratadas
    for (const co of ["a", "b"] as const) for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
    ad = await ess.login("a", "admin");
    await sql("INSERT INTO static_pages (slug, title, isPublished) VALUES ('servicios','Servicios',1), ('secreta','Secreta',0), ('reservado','Reservado',1)");
    await block("servicios", "text", { title: "Qué hacemos", html: "<p>Alquiler de kayaks SYNTH-VISIBLE-1.</p>" });
    await block("servicios", "text", { title: "", html: "<p>SYNTH-OCULTO-2</p>" }, 0);
    await block("servicios", "text", { title: "", html: "<p>SYNTH-CADUCADO-3</p>", style: { showUntil: "2020-01-01" } });
    await block("servicios", "text", { title: "", html: "<p>SYNTH-HIDEON-4</p>", style: { hideOn: ["desktop", "tablet", "mobile"] } });
    await block("servicios", "faq", { title: "", items: [{ question: "¿Hay parking?", answer: "Sí, gratuito SYNTH-FAQ-5." }] });
    await block("borrador:servicios", "text", { title: "", html: "<p>SYNTH-BORRADOR-6</p>" });
    await block("version:servicios:2", "text", { title: "", html: "<p>SYNTH-VERSION-7</p>" });
    await block("punto:servicios", "text", { title: "", html: "<p>SYNTH-PUNTO-8</p>" });
    await block("secreta", "text", { title: "", html: "<p>SYNTH-NOPUBLICADA-9</p>" });
    await sql("INSERT INTO site_settings (`key`, value) VALUES ('company_name','Demo S.L.'), ('ghl_api_token','tok_SYNTH_SECRETO'), ('bank_iban','ES00SYNTHIBAN')");
  }, 300_000);

  it("la vista previa lee solo lo publicado y visible, y no escribe nada", async () => {
    const prev = await ok(m("previewStudio"));
    expect(prev.counts.create).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(prev)).not.toMatch(/SYNTH-(OCULTO|CADUCADO|HIDEON|BORRADOR|VERSION|PUNTO|NOPUBLICADA)|SECRETO|SYNTHIBAN/);
    expect(await entries()).toHaveLength(0);
  });

  it("al sincronizar, todo lo nuevo nace pendiente de revisión y sin clasificar, y nada de lo excluido entra", async () => {
    await ok(m("setSource", { source: "studio", enabled: true }));
    const r = await ok(m("syncStudio"));
    expect(r.applied).toBe(true);
    const rows = await entries();
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const e of rows) expect(e).toMatchObject({ status: "pending_review", level: null, origin: "imported" });
    const all = JSON.stringify(rows);
    expect(all).toContain("SYNTH-VISIBLE-1"); expect(all).toContain("SYNTH-FAQ-5");
    expect(all).not.toMatch(/SYNTH-(OCULTO|CADUCADO|HIDEON|BORRADOR|VERSION|PUNTO|NOPUBLICADA)|SECRETO|SYNTHIBAN/);
    // Sin clasificar y sin publicar: el probador de WhatsApp no recupera nada.
    const sim = await ok(q("simulate", { query: "kayaks parking", channel: "whatsapp" }));
    expect(sim.hits).toHaveLength(0);
  });

  it("segunda sincronización: nada cambia; un cambio puntual solo actualiza esa entrada y la devuelve a revisión", async () => {
    const before = await entries();
    const again = await ok(m("syncStudio"));
    expect(again.counts.update + again.counts.create + again.counts.obsolete).toBe(0);
    await sql("UPDATE page_blocks SET data = JSON_SET(data, '$.html', '<p>Alquiler de kayaks SYNTH-CAMBIO-10.</p>') WHERE pageSlug = 'servicios' AND blockType = 'text' AND sortOrder = 1 AND isVisible = 1 AND JSON_EXTRACT(data,'$.title') = 'Qué hacemos'");
    const chg = await ok(m("syncStudio"));
    expect(chg.counts.update).toBe(1);
    const after = await entries();
    expect(after).toHaveLength(before.length);
    expect(JSON.stringify(after)).toContain("SYNTH-CAMBIO-10");
  });

  it("una corrección manual se conserva, queda marcada y la despublicación de la página retira la entrada", async () => {
    const page = (await entries()).find((e) => e.sourceRef?.startsWith("page:") && !e.sourceRef.includes(":block:"))!;
    await ok(m("update", { id: Number(String(page.id).replace("k:", "")), kind: page.kind, title: page.title, content: "TEXTO-MANUAL-SYNTH", tags: [] }));
    await sql("UPDATE page_blocks SET data = JSON_SET(data, '$.html', '<p>Otra versión SYNTH-11.</p>') WHERE pageSlug = 'servicios' AND JSON_EXTRACT(data,'$.title') = 'Qué hacemos'");
    const r = await ok(m("syncStudio"));
    expect(r.counts.keepManualReview).toBe(1);
    const kept = (await entries()).find((e) => e.id === page.id);
    expect(kept.content).toBe("TEXTO-MANUAL-SYNTH");
    expect(kept.tags).toContain("fuente-cambiada");
    const prov = await ok(q("provenance", { id: page.id }));
    expect(prov).toMatchObject({ source: "studio", manualOverride: true, changedAtSource: true, sourceEnabled: true });
    await sql("UPDATE static_pages SET isPublished = 0 WHERE slug = 'servicios'");
    const gone = await ok(m("syncStudio"));
    expect(gone.counts.obsolete).toBeGreaterThanOrEqual(1);
    expect((await entries()).find((e) => e.id === page.id).status).toBe("obsolete");
  });

  it("las fuentes informan de sus recuentos y la procedencia de una entrada desconocida da 404", async () => {
    const src = await ok(q("sources"));
    const studio = src.find((s: any) => s.source === "studio");
    expect(studio.counts.total).toBeGreaterThan(0);
    expect(src.map((s: any) => s.source)).toEqual(expect.arrayContaining(["studio", "catalog", "company"]));
    const bad = await q("provenance", { id: "k:999999" });
    expect(bad.status).not.toBe(200);
  });
});
