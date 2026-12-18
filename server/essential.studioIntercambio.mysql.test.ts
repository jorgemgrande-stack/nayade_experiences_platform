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
    const doc = data(r) as { format: string; version: number; blocks: unknown[]; seal: string };
    expect(typeof doc.seal).toBe("string"); // sello opaco de origen: no revela la empresa
    expect(JSON.stringify(doc)).not.toMatch(/Empresa A|empresa-a/i);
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
  it("rechaza (falla cerrado) archivos de otra empresa, sin sello o alterados, sin crear nada", async () => {
    const admB = await ess.login("b", "admin");
    await ess.q("b", "cms.sitePages", undefined, admB);
    const sinSello = JSON.stringify({ ...JSON.parse(file), seal: undefined });
    const alterado = file.replace("Origen", "Otro");
    for (const bad of [file, sinSello, alterado]) {
      const [who, tok] = bad === file ? (["b", admB] as const) : (["a", adm] as const);
      const p = await ess.m(who, "cms.pageImportPreview", { file: bad }, tok);
      expect(p.status).toBe(400);
      const d = await ess.m(who, "cms.pageImportDraft", { file: bad, title: "Cruzada", slug: "cruzada" }, tok);
      expect(d.status).toBe(400);
    }
    for (const [who, tok] of [["a", adm], ["b", admB]] as const) {
      const pages = data(await ess.q(who, "cms.sitePages", undefined, tok)) as Array<{ slug: string }>;
      expect(pages.some((p) => p.slug === "cruzada")).toBe(false);
    }
  });
  it("nunca sobrescribe una página existente: con la dirección ocupada se rechaza y el contenido sigue igual", async () => {
    const antes = JSON.stringify(data(await ess.q("a", "cms.pageEditor", { slug: "origen" }, adm)).blocks);
    const r = await ess.m("a", "cms.pageImportDraft", { file, title: "Otra", slug: "origen" }, adm);
    expect(r.status).not.toBe(200);
    const despues = JSON.stringify(data(await ess.q("a", "cms.pageEditor", { slug: "origen" }, adm)).blocks);
    expect(despues).toBe(antes);
  });
});
