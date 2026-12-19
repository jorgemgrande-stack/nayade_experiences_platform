/**
 * ST-09 (opt-in, REGISTRY_TEST_DATABASE_URL): «Volver a publicar» no publica una página que nunca se publicó.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
describe.skipIf(!URL_)("Studio — volver a publicar una página que nunca se publicó", () => {
  let ess: EssentialApp;
  let adm: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "estadopub2");
    adm = await ess.login("a", "admin");
    await ess.q("a", "cms.sitePages", undefined, adm);
    await ess.m("a", "cms.createSitePage", { title: "Borrador", slug: "borrador", template: "blank", addToMenu: false }, adm);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });
  it("se rechaza: no se publica una página vacía", async () => {
    const r = await ess.m("a", "cms.setPagePublished", { slug: "borrador", isPublished: true }, adm);
    expect(r.status).not.toBe(200);
  });
});
