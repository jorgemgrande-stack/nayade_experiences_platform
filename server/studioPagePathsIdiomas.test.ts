import { describe, expect, it } from "vitest";
import { createBlock } from "../shared/pageBlocks";
import { memoryI18nRepo } from "./i18nMemoryRepo";
import { I18nError, addLocale, principalSlugForLocalized, resolveRequest, savePageTranslationDraft, validateLocale, validatePageTranslation } from "./i18nService";

/** ES-023 (rectificación): el idioma lo decide la configuración de la empresa, no la longitud ni la forma de la palabra. */
const ORIGIN = "https://ejemplo.test";
const COMERCIALES = ["faq/envios", "web/diseno", "seo/posicionamiento", "ia/asistentes", "crm/clientes", "app/descargas", "spa/tratamientos", "ski/alquiler", "bar/carta", "gym/actividades", "pro/servicios"];
const pages = [
  { id: 1, slug: "inicio", title: "Inicio", isPublished: true },
  { id: 2, slug: "servicios/consultoria", title: "Consultoría", isPublished: true },
  { id: 3, slug: "servicios/consultoria/precios", title: "Precios", isPublished: true },
  { id: 4, slug: "servicios/blog/guia", title: "Guía", isPublished: true },
  ...COMERCIALES.map((slug, i) => ({ id: 10 + i, slug, title: slug, isPublished: true })),
];
const blocks = () => [createBlock("hero", { title: "Hola", subtitle: "Mundo", buttonLabel: "Ir", buttonUrl: "/x" })];
const newRepo = () => memoryI18nRepo({ pages, home: "inicio" });
async function conIdioma(code: string, repo = newRepo()) {
  await addLocale(repo, code, "ana");
  await validateLocale(repo, code, "ana");
  await savePageTranslationDraft(repo, 2, code, { title: "Beratung", slug: "beratung", blocks: blocks() }, blocks());
  await validatePageTranslation(repo, 2, code, "ana");
  return repo;
}

describe("ES-023 idiomas por configuración", () => {
  it("las páginas comerciales de 2 y 3 letras se resuelven como páginas principales aunque haya idiomas", async () => {
    const repo = await conIdioma("de");
    for (const slug of COMERCIALES) {
      expect(await principalSlugForLocalized(repo, slug), slug).toBeNull(); // ya es de la principal: se usa tal cual
      expect((await resolveRequest(repo, "/" + slug, ORIGIN)).kind, slug).toBe("page");
    }
  });
  it("con idioma de 3 letras o con región, el prefijo se quita solo si está configurado", async () => {
    for (const code of ["fil", "pt-br"]) {
      const repo = await conIdioma(code);
      expect(await principalSlugForLocalized(repo, `${code}/beratung`), code).toBe("servicios/consultoria");
      expect(await principalSlugForLocalized(repo, `${code}/servicios/consultoria/precios`), code).toBe("servicios/consultoria/precios");
      expect(await principalSlugForLocalized(repo, "faq/envios")).toBeNull();
      expect(await principalSlugForLocalized(repo, "zzz/beratung")).toBeNull(); // no configurado: no es idioma
      expect((await resolveRequest(repo, `/${code}/beratung`, ORIGIN)).kind).not.toBe("passthrough");
    }
  });
  it("jerarquías de hasta tres niveles y x/blog, x/tienda como páginas", async () => {
    const repo = await conIdioma("de");
    expect(await principalSlugForLocalized(repo, "de/servicios/consultoria/precios")).toBe("servicios/consultoria/precios");
    expect(await principalSlugForLocalized(repo, "servicios/blog/guia")).toBeNull();
    expect(await principalSlugForLocalized(repo, "de")).toBe("inicio");
  });
  it("activar un idioma que choca con una jerarquía existente se detecta antes y no toca nada", async () => {
    const repo = newRepo();
    for (const code of ["faq", "web", "pro", "ski"]) {
      await expect(addLocale(repo, code, "ana")).rejects.toBeInstanceOf(I18nError);
      await expect(addLocale(repo, code, "ana")).rejects.toThrow(/taparía/);
    }
    expect((await repo.listLocales()).length).toBe(0);
    expect(await repo.principalSlugsUnder?.("faq")).toEqual(["faq/envios"]);
    // un idioma sin choque sigue activándose (el código «de» no tiene páginas colgando)
    await expect(addLocale(repo, "de", "ana")).resolves.toMatchObject({ success: true });
  });
  it("también al validar: una página creada con el idioma en borrador no se tapa", async () => {
    const repo = newRepo();
    await repo.insertLocale({ locale: "faq", isDefault: false, status: "draft", sortOrder: 1 });
    await repo.insertLocale({ locale: "es", isDefault: true, status: "validated", sortOrder: 0 });
    await expect(validateLocale(repo, "faq", "ana")).rejects.toThrow(/faq\/envios/);
  });
});
