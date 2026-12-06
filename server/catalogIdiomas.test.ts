/**
 * Catálogo multilingüe: estado de traducción por ficha en un idioma (listados y filtro de pendientes), campos de
 * lugares y packs, y su localización pública. Los datos comerciales (precio, plazas, fechas…) nunca viajan aquí.
 */
import { describe, expect, it, vi } from "vitest";
import { categories, experienceVariants, experiences, legoPacks, locations } from "../drizzle/schema";
import { memoryI18nRepo } from "./i18nMemoryRepo";
import { CONTENT_ENTITY_TYPES, CONTENT_FIELDS, addLocale, saveContentTranslationDraft, validateContentTranslation, validateLocale } from "./i18nService";
import { localizeLocations, localizePacks } from "./i18nProducts";
import { ENTITY_HAS_SLUG, TRANSLATION_FIELD_SETS } from "../shared/translationEditor";

const tables = new Map<unknown, Array<Record<string, unknown>>>();
let editionRows: Array<{ id: number; experience_id: number }> = [];
vi.mock("./db", () => ({
  getDb: async () => ({
    select: () => ({ from: (t: unknown) => Object.assign(Promise.resolve(tables.get(t) ?? []), { orderBy: async () => tables.get(t) ?? [], where: () => ({ limit: async () => tables.get(t) ?? [] }) }) }),
    execute: async () => [editionRows],
  }),
}));

const setup = async () => {
  const repo = memoryI18nRepo({ pages: [], home: "inicio" });
  await addLocale(repo, "de", "ana");
  await validateLocale(repo, "de", "ana");
  return repo;
};

describe("tipos y campos traducibles", () => {
  it("lugares y packs son tipos de contenido con los campos del editor y sin dirección propia", () => {
    expect(CONTENT_ENTITY_TYPES).toEqual(expect.arrayContaining(["location", "pack"]));
    for (const k of ["location", "pack"] as const) {
      expect(Object.fromEntries(TRANSLATION_FIELD_SETS[k].map((d) => [d.key, d.max]))).toEqual(CONTENT_FIELDS[k]);
      expect(ENTITY_HAS_SLUG[k]).toBe(false);
    }
  });

  it("los campos comerciales no se pueden traducir", async () => {
    const repo = await setup();
    for (const [type, field] of [["pack", "basePrice"], ["pack", "discountPercent"], ["location", "address"], ["location", "latitude"]] as const) {
      await expect(saveContentTranslationDraft(repo, { entityType: type, entityKey: "1", locale: "de", fields: { [field]: "1" } })).rejects.toThrow();
    }
  });
});

describe("catalogTranslationOverview", () => {
  it("una web de un solo idioma: sin idiomas ni filas", async () => {
    const { getCatalogTranslationOverview } = await import("./catalogTranslationsDb");
    const r = await getCatalogTranslationOverview(memoryI18nRepo({ pages: [], home: "inicio" }), "category", "de");
    expect(r).toMatchObject({ multilingual: false, locale: null, rows: [] });
  });

  it("categorías: sin traducir, borrador y publicada, con el nombre en el idioma elegido y el recuento", async () => {
    tables.set(categories, [{ id: 1, name: "Retiros" }, { id: 2, name: "Mentoría" }, { id: 3, name: "Talleres" }]);
    const repo = await setup();
    await saveContentTranslationDraft(repo, { entityType: "category", entityKey: "1", locale: "de", fields: { name: "Retreats" } });
    await validateContentTranslation(repo, "category", "1", "de", "ana");
    await saveContentTranslationDraft(repo, { entityType: "category", entityKey: "2", locale: "de", fields: { name: "Mentoring" } });
    const { getCatalogTranslationOverview } = await import("./catalogTranslationsDb");
    const r = await getCatalogTranslationOverview(repo, "category", "de");
    expect(r.locale).toBe("de");
    expect(r.rows.map((x) => [x.id, x.name, x.principalName, x.state, x.pending])).toEqual([
      [1, "Retreats", "Retiros", "validated", false],
      [2, "Mentoring", "Mentoría", "draft", true],
      [3, "Talleres", "Talleres", "untranslated", true],
    ]);
    expect(r.counts).toEqual({ total: 3, untranslated: 1, draft: 1, validated: 1, changes: 0, pending: 2 });
  });

  it("un idioma que no existe en la empresa no devuelve nada", async () => {
    const repo = await setup();
    const { getCatalogTranslationOverview } = await import("./catalogTranslationsDb");
    expect(await getCatalogTranslationOverview(repo, "category", "fr")).toMatchObject({ locale: null, rows: [] });
    expect(await getCatalogTranslationOverview(repo, "category", "es")).toMatchObject({ locale: null, rows: [] });
  });

  it("productos: una ficha publicada con opciones o convocatorias sin publicar sigue pendiente", async () => {
    tables.set(experiences, [{ id: 10, name: "Retiro" }, { id: 11, name: "Taller" }]);
    tables.set(experienceVariants, [{ id: 100, experienceId: 10 }, { id: 101, experienceId: 10 }]);
    editionRows = [{ id: 500, experience_id: 10 }, { id: 501, experience_id: 11 }];
    const repo = await setup();
    for (const [type, key] of [["product", "10"], ["product", "11"], ["variant", "100"], ["edition", "501"]] as const) {
      await saveContentTranslationDraft(repo, { entityType: type, entityKey: key, locale: "de", fields: type === "edition" ? { label: "Termin" } : type === "variant" ? { name: "Option" } : { title: "Titel" } });
      await validateContentTranslation(repo, type, key, "de", "ana");
    }
    const { getCatalogTranslationOverview } = await import("./catalogTranslationsDb");
    const r = await getCatalogTranslationOverview(repo, "product", "de");
    const by = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    expect(by[10]).toMatchObject({ state: "validated", pendingChildren: 2, pending: true });
    expect(by[11]).toMatchObject({ state: "validated", pendingChildren: 0, pending: false });
  });

  it("lugares y packs usan su propio tipo y su nombre", async () => {
    tables.set(locations, [{ id: 1, name: "Zahora" }]);
    tables.set(legoPacks, [{ id: 7, name: "Pack día" }]);
    const repo = await setup();
    await saveContentTranslationDraft(repo, { entityType: "location", entityKey: "1", locale: "de", fields: { name: "Zahora Strand" } });
    await saveContentTranslationDraft(repo, { entityType: "pack", entityKey: "7", locale: "de", fields: { title: "Tagespaket" } });
    const { getCatalogTranslationOverview } = await import("./catalogTranslationsDb");
    expect((await getCatalogTranslationOverview(repo, "location", "de")).rows[0]).toMatchObject({ name: "Zahora Strand", state: "draft" });
    expect((await getCatalogTranslationOverview(repo, "pack", "de")).rows[0]).toMatchObject({ name: "Tagespaket", state: "draft" });
  });
});

describe("localización pública de lugares y packs", () => {
  it("solo se superponen los textos validados; dirección, precio y el resto no cambian", async () => {
    const repo = await setup();
    await saveContentTranslationDraft(repo, { entityType: "location", entityKey: "1", locale: "de", fields: { name: "Strand", description: "Beschreibung" } });
    await saveContentTranslationDraft(repo, { entityType: "pack", entityKey: "7", locale: "de", fields: { title: "Tagespaket", priceLabel: "ab 50 €" } });
    const loc = [{ id: 1, name: "Playa", description: "Descripción", address: "Calle 1" }];
    const pack = [{ id: 7, title: "Pack día", priceLabel: "desde 50 €", basePrice: "50.00", description: "Texto" }];
    // En borrador no se ve
    expect(await localizeLocations(repo, loc, "de")).toEqual(loc);
    expect(await localizePacks(repo, pack, "de")).toEqual(pack);
    await validateContentTranslation(repo, "location", "1", "de", "ana");
    await validateContentTranslation(repo, "pack", "7", "de", "ana");
    expect(await localizeLocations(repo, loc, "de")).toEqual([{ id: 1, name: "Strand", description: "Beschreibung", address: "Calle 1" }]);
    expect(await localizePacks(repo, pack, "de")).toEqual([{ id: 7, title: "Tagespaket", priceLabel: "ab 50 €", basePrice: "50.00", description: "Texto" }]);
    // El idioma principal o uno sin dar de alta: tal cual
    expect(await localizeLocations(repo, loc, "es")).toEqual(loc);
    expect(await localizePacks(repo, pack, undefined)).toEqual(pack);
  });
});
