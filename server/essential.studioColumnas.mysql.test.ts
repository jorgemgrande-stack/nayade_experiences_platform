/**
 * Columnas por dispositivo con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): guardar el borrador,
 * cerrarlo y reabrirlo, publicar, restablecer la herencia y un bloque antiguo sin ajuste por dispositivo.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

const form = { id: "form1", type: "contact_form", data: { title: "Solicita", intro: "", buttonLabel: "Enviar" }, style: { anchor: "formulario" } };
const text = { id: "t1", type: "text", data: { title: "Izquierda", html: "<p>Texto</p>", align: "left" } };
const btn = { id: "b1", type: "button", data: { label: "Abrir formulario", url: "#formulario", variant: "solid" } };
const sec = (extra: Record<string, unknown>) => ({ id: "s1", type: "section", data: { layout: "1-1", columns: [{ blocks: [text, btn] }, { blocks: [form] }], ...extra } });

describe.skipIf(!URL_)("Columnas por dispositivo (aplicación real)", () => {
  let ess: EssentialApp;
  let adm: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "studiocols");
    adm = await ess.login("a", "admin");
    data(await ess.q("a", "cms.sitePages", undefined, adm));
    expect((await ess.m("a", "cms.createSitePage", { title: "Prueba columnas", slug: "prueba-columnas", template: "blank", addToMenu: false }, adm)).status).toBe(200);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  const own = { tablet: { layout: "1" }, mobile: { order: "reverse" } };

  it("guarda el borrador, lo reabre con los ajustes y deja un solo formulario con su ancla", async () => {
    const saved = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba-columnas", blocks: [sec({ devices: own })] }, adm));
    expect(saved.blocks[0].data.devices).toEqual(own);
    const ed = data(await ess.q("a", "cms.pageEditor", { slug: "prueba-columnas" }, adm));
    expect(ed.source).toBe("draft");
    expect(ed.blocks[0].data.devices).toEqual(own);
    const forms = JSON.stringify(ed.blocks).match(/"type":"contact_form"/g) ?? [];
    expect(forms).toHaveLength(1);
    expect(ed.blocks[0].data.columns[1].blocks[0].style.anchor).toBe("formulario");
    // Sin publicar, la web no lo muestra
    expect(data(await ess.q("a", "public.getTenantPage", { slug: "prueba-columnas" })) ?? null).toBeNull();
  });

  it("publica la página de prueba con los ajustes por dispositivo y la columna del formulario intacta", async () => {
    expect((await ess.m("a", "cms.publishPage", { slug: "prueba-columnas" }, adm)).status).toBe(200);
    const pub = data(await ess.q("a", "public.getTenantPage", { slug: "prueba-columnas" }));
    expect(pub.blocks[0].data.devices).toEqual(own);
    expect(pub.blocks[0].data.layout).toBe("1-1");
    expect(pub.blocks[0].data.columns[1].blocks[0].id).toBe("form1");
  });

  it("restablecer (quitar el ajuste) deja la sección como un bloque antiguo, y se publica igual", async () => {
    const reset = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba-columnas", blocks: [sec({})] }, adm));
    expect("devices" in reset.blocks[0].data).toBe(false);
    expect((await ess.m("a", "cms.publishPage", { slug: "prueba-columnas" }, adm)).status).toBe(200);
    const pub = data(await ess.q("a", "public.getTenantPage", { slug: "prueba-columnas" }));
    expect("devices" in pub.blocks[0].data).toBe(false);
    expect(pub.blocks[0].data).toMatchObject({ layout: "1-1", tablet: "auto", mobile: "stack" });
  });

  it("un bloque antiguo con «en la tableta» y «en el móvil» heredados se guarda sin cambios", async () => {
    const old = sec({ tablet: "stack", mobile: "reverse" });
    const saved = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba-columnas", blocks: [old] }, adm));
    expect(saved.blocks[0].data).toMatchObject({ tablet: "stack", mobile: "reverse" });
    expect("devices" in saved.blocks[0].data).toBe(false);
  });

  it("recuperar una versión anterior vuelve a traer los ajustes por dispositivo", async () => {
    const versions = data(await ess.q("a", "cms.pageVersions", { slug: "prueba-columnas" }, adm));
    const first = versions[versions.length - 1];
    const restored = data(await ess.m("a", "cms.restorePageVersion", { slug: "prueba-columnas", id: first.id }, adm));
    expect(restored.blocks[0].data.devices).toEqual(own);
  });
});
