/**
 * ST-03 (opt-in, REGISTRY_TEST_DATABASE_URL): puntos de restauración propios por página y persona.
 * Se crean al sustituir un borrador (espaciados), al publicar, al recuperar y al «conservar la mía»; solo los ve su dueño;
 * máximo 50; el historial de publicaciones no se toca.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";
import { MAX_POINTS } from "./pageBuilderDb";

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

  it("al empezar a editar queda el estado anterior; dentro de los 5 minutos siguientes no se acumulan más", async () => {
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Uno") }, adm);
    const first = await points();
    expect(first).toHaveLength(1); // el borrador que nació con la página, antes de tocarlo
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Dos") }, adm);
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Tres") }, adm);
    expect(await points()).toHaveLength(1); // espaciado
    const got = data(await ess.q("a", "cms.pagePoint", { slug: "prueba", id: first[0].id }, adm)) as { blocks: Array<{ data: { title?: string } }> };
    expect(JSON.stringify(got.blocks)).not.toContain("Uno");
    expect(JSON.stringify(got.blocks)).not.toContain("Tres");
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

  it("recuperar un punto guarda SIEMPRE antes el borrador vigente, incluso dos veces dentro de cinco minutos", async () => {
    await ess.m("a", "cms.createSitePage", { title: "Recuperar", slug: "recuperar", template: "blank", addToMenu: false }, adm);
    const ptsOf = async () => data(await ess.q("a", "cms.pagePoints", { slug: "recuperar" }, adm)) as Array<{ id: number; reason: string }>;
    const contentOf = async (id: number) => JSON.stringify((data(await ess.q("a", "cms.pagePoint", { slug: "recuperar", id }, adm)) as { blocks: unknown }).blocks);
    await ess.m("a", "cms.savePageDraft", { slug: "recuperar", blocks: blocks("Uno") }, adm);
    await ess.m("a", "cms.savePageDraft", { slug: "recuperar", blocks: blocks("Dos") }, adm); // espaciado: no crea punto
    const [origin] = await ptsOf();
    const versionsBefore = (data(await ess.q("a", "cms.pageVersions", { slug: "recuperar" }, adm)) as unknown[]).length;

    // 1.ª recuperación: el borrador «Dos» queda guardado como punto aunque el último punto sea de hace segundos
    const got = data(await ess.m("a", "cms.recoverPoint", { slug: "recuperar", id: origin.id }, adm)) as { blocks: unknown };
    expect(JSON.stringify(got.blocks)).not.toContain("Dos");
    let pts = await ptsOf();
    const first = pts.find((p) => p.reason === "recuperar");
    expect(first).toBeTruthy();
    expect(await contentOf(first!.id)).toContain("Dos");

    // el editor guarda lo recuperado y la persona sigue editando; 2.ª recuperación dentro de los 5 min
    await ess.m("a", "cms.savePageDraft", { slug: "recuperar", blocks: blocks("Tres") }, adm);
    await ess.m("a", "cms.recoverPoint", { slug: "recuperar", id: origin.id }, adm);
    pts = await ptsOf();
    const withThree = await Promise.all(pts.map(async (p) => ((await contentOf(p.id)).includes("Tres") ? p.id : null)));
    expect(withThree.some((x) => x !== null)).toBe(true); // lo que se sustituyó la segunda vez no se perdió

    // privacidad e historial publicado intactos
    const other = await ess.login("a", "agente");
    expect((await ess.m("a", "cms.recoverPoint", { slug: "recuperar", id: origin.id }, other)).status).not.toBe(200);
    const versionsAfter = (data(await ess.q("a", "cms.pageVersions", { slug: "recuperar" }, adm)) as unknown[]).length;
    expect(versionsAfter).toBe(versionsBefore);
  });

  it("máximo 50 por persona y página; el historial de publicaciones sigue entero", async () => {
    const before = (data(await ess.q("a", "cms.pageVersions", { slug: "prueba" }, adm)) as unknown[]).length;
    for (let i = 0; i < MAX_POINTS + 5; i++) {
      await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks(`Ronda ${i}`) }, adm);
      await ess.m("a", "cms.publishPage", { slug: "prueba" }, adm);
    }
    expect(await points()).toHaveLength(MAX_POINTS);
    const after = (data(await ess.q("a", "cms.pageVersions", { slug: "prueba" }, adm)) as unknown[]).length;
    expect(after).toBeGreaterThanOrEqual(Math.min(before + 1, 30)); // las versiones publicadas tienen su propio límite (30)
  }, 120_000);
});
