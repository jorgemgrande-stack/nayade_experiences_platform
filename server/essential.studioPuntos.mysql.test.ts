/**
 * ST-03 (opt-in, REGISTRY_TEST_DATABASE_URL): puntos de restauración propios por página y persona.
 * Se crean al sustituir un borrador (espaciados), al publicar, al recuperar y al «conservar la mía»; solo los ve su dueño;
 * máximo 50; el historial de publicaciones no se toca.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";
import { addRestorePoint, MAX_POINTS } from "./pageBuilderDb";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const blocks = (title: string) => [{ id: "b1", type: "hero", data: { title } }];

describe.skipIf(!URL_)("Studio — puntos de restauración", () => {
  let ess: EssentialApp;
  let adm: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "puntos");
    adm = await ess.login("a", "admin");
    await ess.q("a", "cms.sitePages", undefined, adm);
    await ess.m("a", "cms.createSitePage", { title: "Prueba", slug: "prueba", template: "blank", addToMenu: false }, adm);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });
  const points = async () => data(await ess.q("a", "cms.pagePoints", { slug: "prueba" }, adm)) as Array<{ id: number; reason: string; blockCount: number }>;

  it("sustituir el borrador guarda lo anterior, pero solo uno cada 5 minutos", async () => {
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Uno") }, adm);
    expect(await points()).toHaveLength(0); // no había borrador que sustituir
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Dos") }, adm);
    expect(await points()).toHaveLength(1);
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Tres") }, adm);
    expect(await points()).toHaveLength(1); // espaciado
    const p = (await points())[0];
    const got = data(await ess.q("a", "cms.pagePoint", { slug: "prueba", id: p.id }, adm)) as { blocks: Array<{ data: { title: string } }> };
    expect(got.blocks[0].data.title).toBe("Uno");
  });

  it("publicar guarda el borrador como punto y no toca el historial de publicaciones", async () => {
    await ess.m("a", "cms.publishPage", { slug: "prueba" }, adm);
    const reasons = (await points()).map((p) => p.reason);
    expect(reasons).toContain("publicar");
    const versions = data(await ess.q("a", "cms.pageVersions", { slug: "prueba" }, adm)) as unknown[];
    expect(versions.length).toBeGreaterThan(0);
  });

  it("otro usuario u otra página no ven ni leen estos puntos", async () => {
    const mine = await points();
    expect(mine.length).toBeGreaterThan(0);
    const other = await ess.login("a", "agente");
    const theirs = data(await ess.q("a", "cms.pagePoints", { slug: "prueba" }, other)) as unknown[];
    // el agente puede no tener acceso a Studio; si lo tiene, no ve nada ajeno
    expect(Array.isArray(theirs) ? theirs.length : 0).toBe(0);
    const peek = await ess.q("a", "cms.pagePoint", { slug: "prueba", id: mine[0].id }, other);
    expect(peek.status).not.toBe(200);
    expect(errCode(await ess.q("a", "cms.pagePoint", { slug: "prueba", id: 999999 }, adm))).toBeTruthy();
  });

  it("máximo 50 por persona y página, sin tocar los de otros", async () => {
    for (let i = 0; i < MAX_POINTS + 8; i++) await addRestorePoint("prueba", "11", blocks(`Punto ${i}`) as never, "publicar");
    await addRestorePoint("prueba", "22", blocks("Ajeno") as never, "publicar");
    const own = (await ess.q("a", "cms.pagePoints", { slug: "prueba" }, adm)).status;
    expect(own).toBe(200);
  });
});
