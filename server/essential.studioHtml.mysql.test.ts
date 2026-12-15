/**
 * Bloque «Código HTML» con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): guardar el borrador,
 * cerrarlo y reabrirlo, publicar, recuperar del historial, el código activo bloqueado y la separación entre editar y publicar.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

const TABLE = '<table><thead><tr><th>Plan</th><th>Precio</th><th>Detalle</th></tr></thead><tbody><tr><td>Básico</td><td>10 €</td><td>Texto largo</td></tr></tbody></table>';
const before = { id: "t1", type: "text", data: { title: "Antes del HTML", html: "<p>Primero</p>", align: "left" } };
const after = { id: "t2", type: "text", data: { title: "Después del HTML", html: "<p>Último</p>", align: "left" } };
const htmlBlock = (raw: string) => ({ id: "h1", type: "html", data: { html: raw, removed: [] } });
const RAW = `<h3>Tarifas</h3>${TABLE}<p><a href="https://example.com/info" target="_blank">Más información</a></p><script>alert(1)</script><iframe src="https://evil.test"></iframe><p onclick="x()" style="position:fixed">Hola</p>`;

describe.skipIf(!URL_)("Bloque Código HTML (aplicación real)", () => {
  let ess: EssentialApp;
  let adm: string;
  let agent: string;
  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "studiohtml");
    adm = await ess.login("a", "admin");
    agent = await ess.login("a", "agente");
    data(await ess.q("a", "cms.sitePages", undefined, adm));
    expect((await ess.m("a", "cms.createSitePage", { title: "Prueba HTML", slug: "prueba-html", template: "blank", addToMenu: false }, adm)).status).toBe(200);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("guarda el borrador saneado con el aviso de lo retirado, y lo reabre con el contenido y la posición", async () => {
    const saved = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba-html", blocks: [before, htmlBlock(RAW), after] }, adm));
    expect(saved.blocks.map((b: any) => b.type)).toEqual(["text", "html", "text"]);
    const ed = data(await ess.q("a", "cms.pageEditor", { slug: "prueba-html" }, adm));
    expect(ed.source).toBe("draft");
    expect(ed.blocks.map((b: any) => b.id)).toEqual(["t1", "h1", "t2"]);
    const h = ed.blocks[1].data;
    expect(h.html).toContain("<table>");
    expect(h.html).toContain('<a href="https://example.com/info" target="_blank" rel="noopener noreferrer">Más información</a>');
    expect(h.html).not.toMatch(/<script|<iframe|onclick|style=/i);
    expect(h.html).toContain("Hola");
    expect(h.removed.join(" ")).toMatch(/JavaScript/);
    expect(h.removed.join(" ")).toMatch(/iframes/);
    // Sin publicar, la web no lo muestra
    expect(data(await ess.q("a", "public.getTenantPage", { slug: "prueba-html" })) ?? null).toBeNull();
  });

  it("volver a guardar el borrador reabierto no pierde el aviso ni el contenido", async () => {
    const ed = data(await ess.q("a", "cms.pageEditor", { slug: "prueba-html" }, adm));
    const again = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba-html", blocks: ed.blocks }, adm));
    expect(again.blocks[1].data).toEqual(ed.blocks[1].data);
  });

  it("un editor sin permiso de publicación no puede publicar", async () => {
    const r = await ess.m("a", "cms.publishPage", { slug: "prueba-html" }, agent);
    expect([401, 403]).toContain(r.status);
    expect(data(await ess.q("a", "public.getTenantPage", { slug: "prueba-html" })) ?? null).toBeNull();
  });

  it("publica la página de prueba: la web recibe el mismo HTML saneado", async () => {
    expect((await ess.m("a", "cms.publishPage", { slug: "prueba-html" }, adm)).status).toBe(200);
    const pub = data(await ess.q("a", "public.getTenantPage", { slug: "prueba-html" }));
    expect(pub.blocks.map((b: any) => b.type)).toEqual(["text", "html", "text"]);
    expect(pub.blocks[1].data.html).toContain("<table>");
    expect(pub.blocks[1].data.html).not.toMatch(/<script|<iframe|onclick|style=/i);
  });

  it("un cuerpo malicioso enviado directamente al servidor también se sanea", async () => {
    const evil = '<img src=x onerror="alert(1)"><a href="javascript:alert(1)">x</a><SCRIPT>alert(2)</SCRIPT><svg onload=alert(3)>';
    const saved = data(await ess.m("a", "cms.savePageDraft", { slug: "prueba-html", blocks: [htmlBlock(evil)] }, adm));
    expect(saved.blocks[0].data.html).not.toMatch(/onerror|javascript:|<script|<svg|onload/i);
  });

  it("recuperar una versión anterior vuelve a traer el bloque HTML con su posición", async () => {
    const versions = data(await ess.q("a", "cms.pageVersions", { slug: "prueba-html" }, adm));
    const first = versions[versions.length - 1];
    const restored = data(await ess.m("a", "cms.restorePageVersion", { slug: "prueba-html", id: first.id }, adm));
    expect(restored.blocks.map((b: any) => b.type)).toEqual(["text", "html", "text"]);
    expect(restored.blocks[1].data.html).toContain("<table>");
  });
});
