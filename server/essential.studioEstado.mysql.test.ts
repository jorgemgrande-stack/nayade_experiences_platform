/**
 * ST-05 (opt-in, REGISTRY_TEST_DATABASE_URL): una página retirada no marca ninguna versión como «En tu web».
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const blocks = [{ id: "b1", type: "hero", data: { title: "Hola" } }];

describe.skipIf(!URL_)("Studio — estado de publicación en el historial", () => {
  let ess: EssentialApp;
  let adm: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "estadopub");
    adm = await ess.login("a", "admin");
    await ess.q("a", "cms.sitePages", undefined, adm);
    await ess.m("a", "cms.createSitePage", { title: "Prueba", slug: "prueba", template: "blank" }, adm);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });
  const current = async () => (data(await ess.q("a", "cms.pageVersions", { slug: "prueba" }, adm)) as Array<{ isCurrent: boolean }>).filter((v) => v.isCurrent).length;

  it("publicada: una versión «En tu web»; retirada: ninguna; republicada: vuelve", async () => {
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks }, adm);
    await ess.m("a", "cms.publishPage", { slug: "prueba" }, adm);
    expect(await current()).toBe(1);
    await ess.m("a", "cms.setPagePublished", { slug: "prueba", isPublished: false }, adm);
    expect(await current()).toBe(0);
    await ess.m("a", "cms.setPagePublished", { slug: "prueba", isPublished: true }, adm);
    expect(await current()).toBe(1);
  });
});
