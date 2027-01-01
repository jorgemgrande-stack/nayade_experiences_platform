/**
 * Borrador de «Cabecera y pie» con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL; dos empresas):
 * la web pública no lee el borrador, publicar conserva los identificadores, y una empresa nunca toca a la otra.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("borrador de cabecera y pie (aplicación real, dos empresas)", () => {
  let ess: EssentialApp;
  let admA: string;
  let admB: string;
  let agA: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "borrcab");
    admA = await ess.login("a", "admin");
    admB = await ess.login("b", "admin");
    agA = await ess.login("a", "agente");
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });
  const ok = async (r: ReturnType<EssentialApp["m"]>) => {
    const res = await r;
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return data(res);
  };
  const web = async (co: "a" | "b") => {
    const t = data(await ess.q(co, "public.getTheme"));
    return {
      footer: t.footer.text,
      style: t.header.style,
      header: data(await ess.q(co, "public.getMenuItems", { zone: "header" })).map((m: any) => [m.id, m.label]),
      text: data(await ess.q(co, "public.getFooterText")).text,
    };
  };

  it("guardar y publicar: la web solo cambia al publicar y los enlaces conservan su identificador", async () => {
    const link = await ok(ess.m("a", "cms.createMenuItem", { label: "Contacto", url: "/contacto" }, admA));
    const before = await web("a");
    const otherBefore = await web("b");

    const { startedAt: expectedDraft } = await ok(ess.m("a", "studioChromeDraft.start", undefined, admA));
    await ok(ess.m("a", "studioChromeDraft.save", { expectedDraft, values: { site_footer_text: "Pie preparado", site_header_style: "centered" } }, admA));
    await ok(ess.m("a", "studioChromeDraft.updateMenuItem", { expectedDraft, id: link.id, label: "Escríbenos" }, admA));
    await ok(ess.m("a", "studioChromeDraft.createMenuItem", { expectedDraft, label: "Nuevo", url: "/contacto", sortOrder: 99 }, admA));

    expect(await web("a")).toEqual(before);
    const preview = data(await ess.q("a", "studioChromeDraft.preview", {}, admA));
    expect(preview).toMatchObject({ active: true, footerText: "Pie preparado" });
    expect(preview.header.map((m: any) => m.label)).toEqual(expect.arrayContaining(["Escríbenos", "Nuevo"]));
    expect(data(await ess.q("b", "studioChromeDraft.state", undefined, admB))).toEqual({ active: false });

    expect((await ess.q("a", "studioChromeDraft.preview", {}, agA)).status).toBe(403);
    expect((await ess.m("a", "studioChromeDraft.publish", { expectedDraft }, agA)).status).toBe(403);
    expect((await ess.q("b", "studioChromeDraft.preview", {}, admA)).status).not.toBe(200);

    expect((await ok(ess.m("a", "studioChromeDraft.publish", { expectedDraft }, admA))).published).toBe(true);
    const after = await web("a");
    expect(after).toMatchObject({ footer: "Pie preparado", style: "centered", text: "Pie preparado" });
    expect(after.header).toEqual(expect.arrayContaining([[link.id, "Escríbenos"]]));
    expect(after.header.map((x: any) => x[1])).toContain("Nuevo");
    expect(await web("b")).toEqual(otherBefore);
    expect(data(await ess.q("a", "studioChromeDraft.state", undefined, admA))).toEqual({ active: false });

    // Una ventana que seguía en el borrador ya publicado no escribe nada en la web
    expect((await ess.m("a", "studioChromeDraft.save", { expectedDraft, values: { site_footer_text: "Ventana antigua" } }, admA)).status).toBe(409);
    expect((await ess.m("a", "studioChromeDraft.deleteMenuItem", { expectedDraft, id: link.id }, admA)).status).toBe(409);
    expect(await web("a")).toEqual(after);
    // Y con la identidad correcta, sin borrador, se publica como siempre (transacción real)
    await ok(ess.m("a", "studioChromeDraft.save", { expectedDraft: null, values: { site_footer_text: "En vivo" } }, admA));
    await ok(ess.m("a", "studioChromeDraft.createMenuItem", { expectedDraft: null, label: "Directo", url: "/contacto", sortOrder: 100 }, admA));
    const live = await web("a");
    expect(live.footer).toBe("En vivo");
    expect(live.header.map((x: any) => x[1])).toContain("Directo");

    // Borrador lleno: la página se crea igual y se avisa; el menú publicado no se toca
    await ok(ess.m("a", "studioChromeDraft.start", undefined, admA));
    const full = { startedAt: new Date().toISOString(), startedBy: null, settings: { site_footer_text: "x".repeat(59_850) }, siteUi: {}, menus: {}, nextId: -1 };
    await ess.sql("a", "UPDATE system_settings SET value = ? WHERE `key` = 'site_chrome_draft'", [JSON.stringify(full)]);
    const page = await ok(ess.m("a", "cms.createSitePage", { title: "Equipo", slug: "equipo-borrador", template: "blank", addToMenu: true }, admA));
    expect(page.menuWarning).toMatch(/demasiado grande/);
    expect((await web("a")).header).toEqual(live.header);
  });
});
