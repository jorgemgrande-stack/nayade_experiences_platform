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

    await ok(ess.m("a", "studioChromeDraft.start", undefined, admA));
    await ok(ess.m("a", "studioChromeDraft.save", { values: { site_footer_text: "Pie preparado", site_header_style: "centered" } }, admA));
    await ok(ess.m("a", "studioChromeDraft.updateMenuItem", { id: link.id, label: "Escríbenos" }, admA));
    await ok(ess.m("a", "studioChromeDraft.createMenuItem", { label: "Nuevo", url: "/contacto", sortOrder: 99 }, admA));

    expect(await web("a")).toEqual(before);
    const preview = data(await ess.q("a", "studioChromeDraft.preview", {}, admA));
    expect(preview).toMatchObject({ active: true, footerText: "Pie preparado" });
    expect(preview.header.map((m: any) => m.label)).toEqual(expect.arrayContaining(["Escríbenos", "Nuevo"]));
    expect(data(await ess.q("b", "studioChromeDraft.state", undefined, admB))).toEqual({ active: false });

    expect((await ess.q("a", "studioChromeDraft.preview", {}, agA)).status).toBe(403);
    expect((await ess.m("a", "studioChromeDraft.publish", undefined, agA)).status).toBe(403);
    expect((await ess.q("b", "studioChromeDraft.preview", {}, admA)).status).not.toBe(200);

    expect((await ok(ess.m("a", "studioChromeDraft.publish", undefined, admA))).published).toBe(true);
    const after = await web("a");
    expect(after).toMatchObject({ footer: "Pie preparado", style: "centered", text: "Pie preparado" });
    expect(after.header).toEqual(expect.arrayContaining([[link.id, "Escríbenos"]]));
    expect(after.header.map((x: any) => x[1])).toContain("Nuevo");
    expect(await web("b")).toEqual(otherBefore);
    expect(data(await ess.q("a", "studioChromeDraft.state", undefined, admA))).toEqual({ active: false });
  });
});
