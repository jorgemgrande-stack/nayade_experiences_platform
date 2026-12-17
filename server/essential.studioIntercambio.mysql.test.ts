/** ST-28 (opt-in, REGISTRY_TEST_DATABASE_URL): exportar una página e importarla crea un borrador sin publicar ni menú. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
describe.skipIf(!URL_)("Studio — intercambio de páginas", () => {
  let ess: EssentialApp;
  let adm: string;
  let file = "";
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "intercambio1");
    adm = await ess.login("a", "admin");
    await ess.q("a", "cms.sitePages", undefined, adm);
    await ess.m("a", "cms.createSitePage", { title: "Origen", slug: "origen", template: "services", addToMenu: false }, adm);
  }, 300_000);
  afterAll(async () => { await ess?.close(); });

  it("exporta un documento versionado con los bloques", async () => {
    const r = await ess.q("a", "cms.pageExport", { slug: "origen" }, adm);
    expect(r.status).toBe(200);
    const doc = data(r) as { format: string; version: number; blocks: unknown[] };
    expect(doc.format).toBe("elephant-page");
    expect(doc.version).toBe(1);
    expect(doc.blocks.length).toBeGreaterThan(0);
    file = JSON.stringify(doc);
  });
  it("previsualiza sin crear nada y rechaza archivos que no son páginas", async () => {
    const ok = await ess.m("a", "cms.pageImportPreview", { file }, adm);
    expect(ok.status).toBe(200);
    const bad = await ess.m("a", "cms.pageImportPreview", { file: '{"format":"otro","version":1,"blocks":[]}' }, adm);
    expect(bad.status).toBe(400);
  });
  it("importa como borrador: sin publicar ni enlace en el menú", async () => {
    const r = await ess.m("a", "cms.pageImportDraft", { file, title: "Copia", slug: "copia" }, adm);
    expect(r.status).toBe(200);
    const list = await ess.q("a", "cms.sitePages", undefined, adm);
    const pages = data(list) as Array<{ slug: string; isPublished: boolean; inHeader?: boolean }>;
    const c = pages.find((p) => p.slug === "copia")!;
    expect(c.isPublished).toBe(false);
    expect(c.inHeader).toBeFalsy();
  });
  it("nunca sobrescribe una página existente: con la dirección ocupada se rechaza y el contenido sigue igual", async () => {
    const antes = JSON.stringify(data(await ess.q("a", "cms.pageEditor", { slug: "origen" }, adm)).blocks);
    const r = await ess.m("a", "cms.pageImportDraft", { file: file.replace("Origen", "Otro"), title: "Otra", slug: "origen" }, adm);
    expect(r.status).not.toBe(200);
    const despues = JSON.stringify(data(await ess.q("a", "cms.pageEditor", { slug: "origen" }, adm)).blocks);
    expect(despues).toBe(antes);
  });
});
