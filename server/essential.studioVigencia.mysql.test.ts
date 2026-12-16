/**
 * Studio ST-19 (opt-in, REGISTRY_TEST_DATABASE_URL): un intervalo de vigencia invertido se puede guardar como borrador
 * (no se pierde trabajo) pero no se puede publicar; corregido, publica y las fechas no se tocan.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, errCode, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const blocks = (from: string, until: string) => [{ id: "b1", type: "hero", data: { title: "Oferta" }, style: { showFrom: from, showUntil: until } }];

describe.skipIf(!URL_)("Studio — vigencia programada incoherente", () => {
  let ess: EssentialApp;
  let adm: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "vigencia");
    adm = await ess.login("a", "admin");
    await ess.q("a", "cms.sitePages", undefined, adm);
    await ess.m("a", "cms.createSitePage", { title: "Prueba", slug: "prueba", template: "blank" }, adm);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("guarda el borrador invertido pero rechaza publicarlo", async () => {
    const saved = await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("2026-12-20", "2026-12-10") }, adm);
    expect(saved.status).toBe(200);
    const pub = await ess.m("a", "cms.publishPage", { slug: "prueba" }, adm);
    expect(pub.status).not.toBe(200);
    expect(errCode(pub)).toBeTruthy();
    const pubInline = await ess.m("a", "cms.publishPage", { slug: "prueba", blocks: blocks("2026-12-20", "2026-12-10") }, adm);
    expect(pubInline.status).not.toBe(200);
  });

  it("corregido, publica", async () => {
    expect((await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("2026-12-10", "2026-12-20") }, adm)).status).toBe(200);
    expect((await ess.m("a", "cms.publishPage", { slug: "prueba" }, adm)).status).toBe(200);
  });
});
