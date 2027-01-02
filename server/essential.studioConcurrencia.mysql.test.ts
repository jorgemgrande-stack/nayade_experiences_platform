/**
 * Studio — protección frente a sobrescrituras concurrentes (opt-in, REGISTRY_TEST_DATABASE_URL, aplicación real sobre MySQL).
 * Dos pestañas (o dos personas) abren la misma página: la segunda que guarda con una versión desactualizada recibe un
 * CONFLICT y no pisa lo de la primera; publicar y recuperar versiones también comprueban la versión; «conservar la mía»
 * (force) es una decisión expresa; dos guardados simultáneos con la misma base no pasan los dos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const blocks = (title: string) => [{ id: "b1", type: "hero", data: { title } }];
const titleOf = (ed: any) => ed.blocks[0].data.title;

describe.skipIf(!URL_)("Studio — control de concurrencia de borradores", () => {
  let ess: EssentialApp;
  let adm: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "concurrencia");
    adm = await ess.login("a", "admin");
    await ess.q("a", "cms.sitePages", undefined, adm);
    await ess.m("a", "cms.createSitePage", { title: "Prueba", slug: "prueba", template: "blank" }, adm);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("la pestaña B no pisa en silencio lo que guardó A", async () => {
    const tabA = data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)).token;
    const tabB = data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)).token;
    expect(tabA).toBe(tabB);

    const a = await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("De A"), baseToken: tabA }, adm);
    expect(a.status).toBe(200);
    const tokenA = data(a).token;
    expect(tokenA).not.toBe(tabA);

    const b = await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("De B"), baseToken: tabB }, adm);
    expect(errCode(b)).toBe("CONFLICT");
    expect(titleOf(data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)))).toBe("De A");

    // A sigue guardando con su token nuevo
    const a2 = await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("De A 2"), baseToken: tokenA }, adm);
    expect(a2.status).toBe(200);
  });

  it("«conservar la mía» es una decisión expresa (force) y entonces sí sustituye", async () => {
    const stale = "0.0";
    expect(errCode(await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Forzada"), baseToken: stale }, adm))).toBe("CONFLICT");
    const forced = await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Forzada"), baseToken: stale, force: true }, adm);
    expect(forced.status).toBe(200);
    expect(titleOf(data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)))).toBe("Forzada");
  });

  it("publicar con una versión desactualizada se rechaza; con la vigente publica y devuelve el token nuevo", async () => {
    const cur = data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)).token;
    await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Otra sesión"), baseToken: cur }, adm);
    expect(errCode(await ess.m("a", "cms.publishPage", { slug: "prueba", blocks: blocks("Mi versión vieja"), baseToken: cur }, adm))).toBe("CONFLICT");
    const fresh = data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)).token;
    const ok = await ess.m("a", "cms.publishPage", { slug: "prueba", blocks: blocks("Publicada"), baseToken: fresh }, adm);
    expect(ok.status).toBe(200);
    expect(data(ok).token).not.toBe(fresh);
    // Tras publicar, un editor que cargó antes ya no puede guardar sobre la versión anterior
    expect(errCode(await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Tarde"), baseToken: fresh }, adm))).toBe("CONFLICT");
  });

  it("una versión de idioma tampoco se pisa en silencio, ni con dos guardados a la vez", async () => {
    data(await ess.m("a", "cms.i18nAddLocale", { locale: "fr" }, adm));
    data(await ess.m("a", "cms.createPageVersion", { slug: "prueba", locale: "fr", mode: "copy" }, adm));
    const base = data(await ess.q("a", "cms.translationStudio", { slug: "prueba", locale: "fr" }, adm)).version.token;
    const save = (title: string) => ess.m("a", "cms.saveTranslationBlocks", { slug: "prueba", locale: "fr", blocks: blocks(title), baseToken: base }, adm);
    const [x, y] = await Promise.all([save("X"), save("Y")]);
    expect([x.status, y.status].filter((s) => s === 200)).toHaveLength(1);
    expect([errCode(x), errCode(y)]).toContain("CONFLICT");
    expect(errCode(await ess.m("a", "cms.publishPageTranslation", { slug: "prueba", locale: "fr", blocks: blocks("Tarde"), baseToken: base }, adm))).toBe("CONFLICT");
  });

  it("guardar lo mismo que está publicado no deja un borrador sin publicar", async () => {
    data(await ess.m("a", "cms.publishPage", { slug: "prueba", blocks: blocks("Igual") }, adm));
    const cur = data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm));
    const changed = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Otro"), baseToken: cur.token }, adm));
    expect(changed.hasDraft).toBe(true);
    const back = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: cur.blocks, baseToken: changed.token }, adm));
    expect(back.hasDraft).toBe(false);
    expect(data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)).source).toBe("published");
  });

  it("dos guardados simultáneos con la misma base: solo uno pasa", async () => {
    const base = data(await ess.q("a", "cms.pageEditor", { slug: "prueba" }, adm)).token;
    const [x, y] = await Promise.all([
      ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("X"), baseToken: base }, adm),
      ess.m("a", "cms.savePageDraft", { slug: "prueba", blocks: blocks("Y"), baseToken: base }, adm),
    ]);
    expect([x.status, y.status].filter((s) => s === 200)).toHaveLength(1);
    expect([errCode(x), errCode(y)]).toContain("CONFLICT");
  });

  it("recuperar una versión también comprueba la versión que se tiene delante", async () => {
    const versions = data(await ess.q("a", "cms.pageVersions", { slug: "prueba" }, adm));
    const id = (versions.versions ?? versions)[0]?.id;
    expect(id).toBeTruthy();
    expect(errCode(await ess.m("a", "cms.restorePageVersion", { slug: "prueba", id, baseToken: "0.0" }, adm))).toBe("CONFLICT");
  });
});
