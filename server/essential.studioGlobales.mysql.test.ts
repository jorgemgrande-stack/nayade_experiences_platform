/**
 * CAP-20 (opt-in, REGISTRY_TEST_DATABASE_URL; se ejecuta en CI, no en local): bloques globales con dos empresas reales y MySQL.
 * Cubre: ciclo borrador → publicado, alcance y confirmación, reflejo en páginas ya publicadas, página que no se publica con un global sin
 * publicar, global retirado que no rompe la página, desvincular en todas, aislamiento entre empresas, permisos y «Mis diseños» intacto.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const text = (id: string, title: string) => ({ id, type: "text", data: { title, html: `<p>${title}</p>`, align: "left" } });
const ref = (id: string, key: string, accent = "auto") => ({ id, type: "global_ref", data: { globalKey: key, accent } });

describe.skipIf(!URL_)("Studio — bloques globales (CAP-20)", () => {
  let ess: EssentialApp;
  let admA: string;
  let admB: string;
  let agente: string;
  let key = "";
  let gid = 0;

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "globales1");
    admA = await ess.login("a", "admin");
    admB = await ess.login("b", "admin");
    agente = await ess.login("a", "agente");
    await ess.q("a", "cms.sitePages", undefined, admA);
    await ess.q("b", "cms.sitePages", undefined, admB);
  }, 300_000);
  afterAll(async () => { await ess?.close(); });

  it("crea un global en borrador: no se ve en la web y aparece en la biblioteca de SU empresa", async () => {
    const r = await ess.m("a", "studioGlobalBlocks.create", { name: "CTA de cierre", category: "cta", blocks: [text("t1", "Habla con nosotros")] }, admA);
    expect(r.status).toBe(200);
    ({ key, id: gid } = data(r) as { key: string; id: number });
    expect(key).toBe("cta-de-cierre");
    const list = data(await ess.q("a", "studioGlobalBlocks.list", undefined, admA)) as Array<{ key: string; status: string }>;
    expect(list.map((g) => [g.key, g.status])).toEqual([["cta-de-cierre", "draft"]]);
    expect(data(await ess.q("b", "studioGlobalBlocks.list", undefined, admB))).toEqual([]);
  });

  it("una página no se publica apuntando a un global sin publicar (se explica qué hacer)", async () => {
    await ess.m("a", "cms.createSitePage", { title: "Servicios", slug: "servicios", template: "blank", addToMenu: false }, admA);
    await ess.m("a", "cms.savePageDraft", { slug: "servicios", blocks: [text("p1", "Servicios"), ref("r1", key)] }, admA);
    const r = await ess.m("a", "cms.publishPage", { slug: "servicios" }, admA);
    expect(r.status).toBe(400);
    expect(JSON.stringify(data(r) ?? r.text)).toMatch(/no está publicado/);
  });

  it("publicar sin usos no pide confirmación; la web de la página ve el contenido PUBLICADO del global y no su borrador", async () => {
    const pub = await ess.m("a", "studioGlobalBlocks.publish", { id: gid }, admA);
    expect(pub.status).toBe(200);
    expect((await ess.m("a", "cms.publishPage", { slug: "servicios" }, admA)).status).toBe(200);
    const page = data(await ess.q("a", "public.getTenantPage", { slug: "servicios" })) as { blocks: Array<{ type: string; data: { title?: string } }> };
    expect(page.blocks.map((b) => b.type)).toEqual(["text", "text"]);
    expect(page.blocks[1].data.title).toBe("Habla con nosotros");
    // El borrador del global no se ve hasta publicar
    const g = data(await ess.q("a", "studioGlobalBlocks.get", { id: gid }, admA)) as { version: number };
    await ess.m("a", "studioGlobalBlocks.saveDraft", { id: gid, expectedVersion: g.version, blocks: [text("t1", "Texto nuevo")] }, admA);
    const still = data(await ess.q("a", "public.getTenantPage", { slug: "servicios" })) as { blocks: Array<{ data: { title?: string } }> };
    expect(still.blocks[1].data.title).toBe("Habla con nosotros");
  });

  it("el alcance lista la página y publicar exige confirmarlo; con la confirmación, la página publicada muestra el cambio y su resumen en HTML", async () => {
    const scope = data(await ess.q("a", "studioGlobalBlocks.scope", { id: gid }, admA)) as { livePages: Array<{ slug: string }> };
    expect(scope.livePages.map((p) => p.slug)).toEqual(["servicios"]);
    expect((await ess.m("a", "studioGlobalBlocks.publish", { id: gid }, admA)).status).toBe(412);
    expect((await ess.m("a", "studioGlobalBlocks.publish", { id: gid, confirmLivePages: 5 }, admA)).status).toBe(412);
    expect((await ess.m("a", "studioGlobalBlocks.publish", { id: gid, confirmLivePages: 1, note: "Texto nuevo" }, admA)).status).toBe(200);
    const page = data(await ess.q("a", "public.getTenantPage", { slug: "servicios" })) as { blocks: Array<{ data: { title?: string } }> };
    expect(page.blocks[1].data.title).toBe("Texto nuevo");
    const [row] = await ess.sql("a", "SELECT content FROM static_pages WHERE slug = 'servicios'", []);
    expect(String((row as { content: string }).content)).toContain("Texto nuevo");
    const versions = data(await ess.q("a", "studioGlobalBlocks.versions", { id: gid }, admA)) as Array<{ versionNumber: number; affected: Array<{ slug: string }> }>;
    expect(versions[0].affected.map((a) => a.slug)).toEqual(["servicios"]);
  });

  it("revertir deja la versión anterior como borrador y no cambia la web hasta publicar", async () => {
    expect((await ess.m("a", "studioGlobalBlocks.revert", { id: gid, versionNumber: 1 }, admA)).status).toBe(200);
    const page = data(await ess.q("a", "public.getTenantPage", { slug: "servicios" })) as { blocks: Array<{ data: { title?: string } }> };
    expect(page.blocks[1].data.title).toBe("Texto nuevo");
  });

  it("retirado, la página sigue entera sin el bloque; «Desvincular» devuelve una copia", async () => {
    expect((await ess.m("a", "studioGlobalBlocks.unpublish", { id: gid, confirmLivePages: 1 }, admA)).status).toBe(200);
    const page = data(await ess.q("a", "public.getTenantPage", { slug: "servicios" })) as { blocks: Array<{ type: string }> };
    expect(page.blocks.map((b) => b.type)).toEqual(["text"]);
    const copy = data(await ess.m("a", "studioGlobalBlocks.unlinkCopy", { key, accent: "dark" }, admA)) as Array<{ type: string; style?: { background: string } }>;
    expect(copy[0].type).toBe("text");
    expect(copy[0].style?.background).toBe("dark");
  });

  it("aislamiento: la empresa B no ve, no resuelve ni publica referencias a un global de A, aunque la clave coincida", async () => {
    await ess.m("b", "cms.createSitePage", { title: "Servicios", slug: "servicios", template: "blank", addToMenu: false }, admB);
    await ess.m("b", "cms.savePageDraft", { slug: "servicios", blocks: [text("p1", "Servicios B"), ref("r1", key)] }, admB);
    expect((await ess.m("b", "cms.publishPage", { slug: "servicios" }, admB)).status).toBe(400);
    expect((await ess.q("b", "studioGlobalBlocks.get", { id: gid }, admB)).status).toBe(404);
    expect((await ess.m("b", "studioGlobalBlocks.publish", { id: gid }, admB)).status).toBe(404);
    expect((await ess.m("b", "studioGlobalBlocks.remove", { id: gid }, admB)).status).toBe(404);
    expect((await ess.m("b", "studioGlobalBlocks.unlinkCopy", { key }, admB)).status).toBe(404);
  });

  it("exportar una página con global lleva su contenido como copia y al importar nunca se conservan referencias", async () => {
    await ess.m("a", "studioGlobalBlocks.publish", { id: gid, confirmLivePages: 1 }, admA);
    const doc = data(await ess.q("a", "cms.pageExport", { slug: "servicios" }, admA)) as { blocks: Array<{ type: string }> };
    expect(JSON.stringify(doc.blocks)).not.toContain("global_ref");
    const file = JSON.stringify(doc);
    const r = await ess.m("a", "cms.pageImportDraft", { file, title: "Copia", slug: "copia" }, admA);
    expect(r.status).toBe(200);
  });

  it("no se elimina un global en uso; desvinculando en todas, las páginas conservan su contenido", async () => {
    expect((await ess.m("a", "studioGlobalBlocks.remove", { id: gid }, admA)).status).toBe(412);
    expect((await ess.m("a", "studioGlobalBlocks.remove", { id: gid, unlinkAll: true, confirmLivePages: 1 }, admA)).status).toBe(200);
    const page = data(await ess.q("a", "public.getTenantPage", { slug: "servicios" })) as { blocks: Array<{ type: string; data: { title?: string } }> };
    expect(page.blocks.map((b) => b.type)).toEqual(["text", "text"]);
    // Lo publicado al desvincular es la versión vigente: tras revertir a la v1 y volver a publicar, es la v1
    expect(page.blocks[1].data.title).toBe("Habla con nosotros");
    expect(page.blocks.some((b) => b.type === "global_ref")).toBe(false);
  });

  it("permisos: un usuario sin permiso de ajustes no accede; «Mis diseños» sigue funcionando y no se mezcla con los globales", async () => {
    expect((await ess.q("a", "studioGlobalBlocks.list", undefined, agente)).status).toBe(403);
    expect((await ess.m("a", "cms.saveReusableBlock", { name: "Mi copia", blocks: [text("c1", "Copia")] }, admA)).status).toBe(200);
    const saved = data(await ess.q("a", "cms.savedBlocks", undefined, admA)) as Array<{ name: string }>;
    expect(saved.map((s) => s.name)).toEqual(["Mi copia"]);
    expect(data(await ess.q("a", "studioGlobalBlocks.list", undefined, admA))).toEqual([]);
  });
});
