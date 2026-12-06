/**
 * Edición multilingüe en Web y Elephant Studio, con la aplicación real sobre MySQL (opt-in,
 * REGISTRY_TEST_DATABASE_URL): una empresa con alemán como principal y español (como Quantum) y otra monolingüe.
 * Recorrido de aceptación: abrir la versión española, editarla en privado, publicar solo el español sin tocar el alemán
 * y enlazar ambas; además, estados, historial, revisión, redirecciones, colisiones, permisos, plan y aislamiento.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

const text = (id: string, title: string) => ({ id, type: "text", data: { title, html: `<p>${title}</p>`, align: "left" } });
const field = (kind: string, label: string, role: string) => ({ kind, label, role, required: "on", options: "", placeholder: "", width: "full", value: "" });
const form = {
  id: "formes1", type: "form",
  data: { title: "Escríbenos", intro: "", fields: [field("text", "Nombre", "name"), field("email", "Correo", "email")], submitLabel: "Enviar", successMessage: "Recibido", redirectUrl: "", consent: "on" },
};

describe.skipIf(!URL_)("Edición multilingüe de la web (aplicación real)", () => {
  let ess: EssentialApp;
  let admA: string;
  let admB: string;
  let agA: string;

  const m = async (proc: string, input: unknown, cookie = admA, co: "a" | "b" = "a") => ess.m(co, proc, input, cookie);
  const q = async (proc: string, input?: unknown, cookie = admA, co: "a" | "b" = "a") => ess.q(co, proc, input, cookie);
  const publicPage = async (slug: string, locale?: string) => data(await ess.q("a", "public.getTenantPage", { slug, ...(locale ? { locale } : {}) })) ?? null;
  const versions = async (slug: string) => data(await q("cms.pagesOverview")).pages.find((p: any) => p.slug === slug).versions as any[];
  const es = async (slug: string) => (await versions(slug)).find((v) => v.locale === "es");
  const studio = async (slug: string) => data(await q("cms.translationStudio", { slug, locale: "es" }));

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "multilingue");
    admA = await ess.login("a", "admin");
    admB = await ess.login("b", "admin");
    agA = await ess.login("a", "agente");
    // Antes de la primera lectura de idiomas: alemán principal y español publicado, como Quantum
    await ess.sql("a", "INSERT INTO site_locales (locale, is_default, status, sort_order) VALUES ('de', 1, 'validated', 0), ('es', 0, 'validated', 1)");
    data(await q("cms.sitePages"));
    data(await q("cms.sitePages", undefined, admB, "b"));
    for (const [slug, title] of [["ueber-uns", "Über uns"], ["kontakt", "Kontakt"]]) {
      expect((await m("cms.createSitePage", { title, slug, template: "blank", addToMenu: false })).status).toBe(200);
      expect((await m("cms.publishPage", { slug, blocks: [text("b1", title)] })).status).toBe(200);
    }
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("el listado muestra una fila por página y «Sin traducir»; el selector indica principal e idiomas", async () => {
    const o = data(await q("cms.pagesOverview"));
    expect(o.languages).toEqual([{ locale: "de", isDefault: true, isPublic: true }, { locale: "es", isDefault: false, isPublic: true }]);
    expect(o.pages.filter((p: any) => p.slug === "ueber-uns")).toHaveLength(1);
    expect(await es("ueber-uns")).toMatchObject({ state: "missing", title: null, publicPath: null });
    expect((await versions("ueber-uns"))[0]).toMatchObject({ locale: "de", state: "published", publicPath: "/ueber-uns" });
    // Sin versión, la web dice que la página aún no está en español
    const alt = data(await ess.q("a", "public.getPageAlternates", { path: "/ueber-uns" }));
    expect(alt.unavailable).toEqual(["es"]);
    expect(alt.alternates).toEqual([{ hreflang: "de", href: "/ueber-uns" }]);
  });

  it("crear la versión es repetible y el borrador es privado", async () => {
    expect(data(await m("cms.createPageVersion", { slug: "ueber-uns", locale: "es", mode: "copy" })).created).toBe(true);
    expect((await m("cms.savePageTranslation", { slug: "ueber-uns", locale: "es", translatedSlug: "sobre-nosotros", title: "Sobre nosotros", metaDescription: "Quiénes somos" })).status).toBe(200);
    expect((await m("cms.saveTranslationBlocks", { slug: "ueber-uns", locale: "es", blocks: [text("b1", "Hola desde España")] })).status).toBe(200);
    expect(data(await m("cms.createPageVersion", { slug: "ueber-uns", locale: "es", mode: "copy" })).created).toBe(false);
    expect((await studio("ueber-uns")).version).toMatchObject({ title: "Sobre nosotros", slug: "sobre-nosotros", state: "draft", publicPath: null, path: "/es/sobre-nosotros" });
    expect(await publicPage("sobre-nosotros", "es")).toBeNull();
    expect(await es("ueber-uns")).toMatchObject({ state: "draft", title: "Sobre nosotros", publicPath: null });
    // La vista previa del borrador es del equipo
    const preview = data(await q("cms.pagePreview", { slug: "ueber-uns", locale: "es" }));
    expect(JSON.stringify(preview.blocks)).toContain("Hola desde España");
    expect(errCode(await ess.q("a", "cms.pagePreview", { slug: "ueber-uns", locale: "es" }))).toBe("UNAUTHORIZED");
    expect(errCode(await q("cms.pagePreview", { slug: "ueber-uns", locale: "es" }, agA))).toBe("FORBIDDEN");
  });

  it("publicar solo el español: el alemán conserva contenido y URL, y el selector enlaza las dos", async () => {
    const before = await publicPage("ueber-uns");
    expect(errCode(await m("cms.publishPageTranslation", { slug: "ueber-uns", locale: "es" }, agA))).toBe("FORBIDDEN");
    expect((await m("cms.publishPageTranslation", { slug: "ueber-uns", locale: "es" })).status).toBe(200);
    expect(JSON.stringify((await publicPage("sobre-nosotros", "es")).blocks)).toContain("Hola desde España");
    expect(await publicPage("ueber-uns")).toEqual(before);
    expect(await es("ueber-uns")).toMatchObject({ state: "published", publicPath: "/es/sobre-nosotros", review: false });
    expect((await versions("ueber-uns"))[0]).toMatchObject({ state: "published", publicPath: "/ueber-uns" });
    expect(data(await ess.q("a", "public.getPageAlternates", { path: "/ueber-uns" })).alternates).toContainEqual({ hreflang: "es", href: "/es/sobre-nosotros" });
    expect(data(await ess.q("a", "public.getPageAlternates", { path: "/es/sobre-nosotros" })).alternates).toContainEqual({ hreflang: "de", href: "/ueber-uns" });
  });

  it("bloques y orden propios, cambios sin publicar, descartar e historial por idioma", async () => {
    await m("cms.saveTranslationBlocks", { slug: "ueber-uns", locale: "es", blocks: [text("extra1", "Solo en español"), text("b1", "Segundo bloque")] });
    expect(await es("ueber-uns")).toMatchObject({ state: "changes" });
    expect(JSON.stringify((await publicPage("sobre-nosotros", "es")).blocks)).not.toContain("Solo en español");
    expect((await m("cms.discardPageTranslation", { slug: "ueber-uns", locale: "es" })).status).toBe(200);
    expect(await es("ueber-uns")).toMatchObject({ state: "published" });

    await m("cms.publishPageTranslation", { slug: "ueber-uns", locale: "es", blocks: [text("extra1", "Solo en español"), text("b1", "Segundo bloque")] });
    expect((await publicPage("sobre-nosotros", "es")).blocks.map((b: any) => b.id)).toEqual(["extra1", "b1"]);
    expect((await publicPage("ueber-uns")).blocks.map((b: any) => b.id)).toEqual(["b1"]);

    const history = data(await q("cms.pageVersions", { slug: "ueber-uns", locale: "es" }));
    expect(history).toHaveLength(2);
    expect(data(await q("cms.pageVersions", { slug: "ueber-uns" }))).toHaveLength(1);
    expect((await m("cms.restorePageVersion", { slug: "ueber-uns", locale: "es", id: history[1].id })).status).toBe(200);
    expect((await studio("ueber-uns")).version.blocks.map((b: any) => b.id)).toEqual(["b1"]);
    expect((await publicPage("sobre-nosotros", "es")).blocks).toHaveLength(2);
    await m("cms.discardPageTranslation", { slug: "ueber-uns", locale: "es" });
  });

  it("al cambiar una URL publicada, la anterior redirige; las colisiones se rechazan", async () => {
    const collision = await m("cms.savePageTranslation", { slug: "ueber-uns", locale: "es", translatedSlug: "kontakt", title: "Sobre nosotros" });
    expect(collision.status).toBe(400);
    expect((await m("cms.savePageTranslation", { slug: "ueber-uns", locale: "es", translatedSlug: "quienes-somos", title: "Sobre nosotros" })).status).toBe(200);
    // Mientras no se publique, la web conserva la dirección anterior
    expect(await publicPage("sobre-nosotros", "es")).not.toBeNull();
    await m("cms.publishPageTranslation", { slug: "ueber-uns", locale: "es" });
    expect(await publicPage("quienes-somos", "es")).not.toBeNull();
    expect(data(await q("redirects.list"))).toContainEqual(expect.objectContaining({ fromPath: "/es/sobre-nosotros", toPath: "/es/quienes-somos", statusCode: 301 }));
  });

  it("si cambia la principal se marca «Revisar traducción» sin tocar la versión publicada", async () => {
    const before = await publicPage("quienes-somos", "es");
    await m("cms.publishPage", { slug: "ueber-uns", blocks: [text("b1", "Über uns, neu")] });
    expect(await es("ueber-uns")).toMatchObject({ review: true, state: "published" });
    expect(await publicPage("quienes-somos", "es")).toEqual(before);
    expect((await m("cms.markTranslationReviewed", { slug: "ueber-uns", locale: "es" })).status).toBe(200);
    expect(await es("ueber-uns")).toMatchObject({ review: false });
  });

  it("un formulario que solo existe en la versión española se puede enviar", async () => {
    await m("cms.createPageVersion", { slug: "kontakt", locale: "es", mode: "blank" });
    await m("cms.savePageTranslation", { slug: "kontakt", locale: "es", translatedSlug: "contacto-es", title: "Contacto" });
    expect((await m("cms.publishPageTranslation", { slug: "kontakt", locale: "es", blocks: [form] })).status).toBe(200);
    const sent = await ess.m("a", "public.submitLead", { name: "Web", email: "x@x.es", studioForm: { slug: "contacto-es", blockId: "formes1", values: { f0: "Ana", f1: "ana@visitante.example" }, consent: true, elapsedMs: 9000 } });
    expect(data(sent).studio).toMatchObject({ ok: true });
    expect(await ess.sql("a", "SELECT email FROM leads WHERE email = 'ana@visitante.example'")).toHaveLength(1);
  });

  it("carrusel y menús por idioma: se aplican solo en su idioma, con permisos", async () => {
    expect((await m("cms.createSlideshowItem", { imageUrl: "/images/uno.jpg", title: "Eins", ctaText: "Mehr", ctaUrl: "/kontakt" })).status).toBe(200);
    const slide = data(await q("cms.getSlideshowItems"))[0];
    const input = { entityType: "slide", entityKey: String(slide.id), locale: "es", fields: { title: "Uno", ctaText: "Más" } };
    expect(errCode(await m("cms.saveContentTranslation", input, agA))).toBe("FORBIDDEN");
    expect((await m("cms.saveContentTranslation", input)).status).toBe(200);
    expect((await m("cms.validateContentTranslation", { entityType: "slide", entityKey: String(slide.id), locale: "es" })).status).toBe(200);
    expect(data(await ess.q("a", "public.getSlideshowItems", { locale: "es" }))[0]).toMatchObject({ id: slide.id, title: "Uno", ctaText: "Más", imageUrl: "/images/uno.jpg" });
    expect(data(await ess.q("a", "public.getSlideshowItems"))[0]).toMatchObject({ title: "Eins", ctaText: "Mehr" });
    expect(data(await ess.q("b", "public.getSlideshowItems", { locale: "es" }))).toEqual([]);

    expect((await m("cms.createMenuItem", { label: "Kontakt", url: "/kontakt", menuZone: "header", sortOrder: 1 })).status).toBe(200);
    const item = data(await q("cms.getMenuItems", { zone: "header" })).find((x: any) => x.url === "/kontakt");
    await m("cms.saveContentTranslation", { entityType: "menu_item", entityKey: String(item.id), locale: "es", fields: { label: "Contacto" } });
    await m("cms.validateContentTranslation", { entityType: "menu_item", entityKey: String(item.id), locale: "es" });
    expect(data(await ess.q("a", "public.getMenuItems", { zone: "header", locale: "es" }))).toContainEqual(expect.objectContaining({ label: "Contacto", url: "/es/contacto-es" }));
    expect(data(await ess.q("a", "public.getMenuItems", { zone: "header" }))).toContainEqual(expect.objectContaining({ label: "Kontakt", url: "/kontakt" }));
  });

  it("empresa monolingüe: nada cambia, no se pueden crear versiones y no ve las de otra empresa", async () => {
    const o = data(await q("cms.pagesOverview", undefined, admB, "b"));
    expect(o.languages).toHaveLength(1);
    expect(o.pages.every((p: any) => p.versions.length === 1)).toBe(true);
    expect(o.pages.some((p: any) => p.slug === "ueber-uns")).toBe(false);
    expect((await m("cms.createPageVersion", { slug: o.pages[0].slug, locale: "es" }, admB, "b")).status).toBe(400);
    expect(await ess.sql("b", "SELECT id FROM page_translations")).toHaveLength(0);
    // La sesión de una empresa no vale en la otra
    expect(errCode(await q("cms.pagesOverview", undefined, admB, "a"))).toBe("UNAUTHORIZED");
  });

  it("el plan limita los idiomas: no se puede añadir ni editar uno de más", async () => {
    const extra = await m("cms.i18nAddLocale", { locale: "fr" });
    expect(extra.status).toBe(400);
    expect(extra.json.error.json.message).toMatch(/Tu plan incluye 2 idiomas/);
    expect((await m("cms.createPageVersion", { slug: "ueber-uns", locale: "fr" })).status).toBe(400);
  });
});
