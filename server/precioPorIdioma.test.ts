/**
 * QS-11: «No mostrar el precio en este idioma». Un producto «precio visible, solo por solicitud» sale sin precio en el
 * idioma que lo pide (el servidor no envía precio, «desde», opciones ni reglas) y no cambia en los demás idiomas.
 */
import { describe, expect, it } from "vitest";
import { hidesPriceIn, localizedOfferMode } from "../shared/offerMode";
import { CONTENT_FIELDS, saveContentTranslationDraft, type ContentTranslationRow, type I18nRepo } from "./i18nService";
import { TRANSLATION_FIELD_SETS } from "../shared/translationEditor";

const row = (entityKey: string, fields: Record<string, string>, entityType: "product" = "product"): ContentTranslationRow => ({
  entityType, entityKey, locale: "es", fields, slug: null, status: "validated", validatedAt: new Date(), validatedBy: "x", publishedFields: fields, publishedSlug: null,
} as unknown as ContentTranslationRow);
const repo = (rows: ContentTranslationRow[]): I18nRepo => ({
  listLocales: async () => [{ locale: "de", status: "validated", isDefault: true }, { locale: "es", status: "validated", isDefault: false }],
  readSettings: async () => ({ defaultPrefix: false, fallback: "default", negotiate: false }),
  listContentTranslations: async (type: string) => rows.filter((r) => r.entityType === type),
} as unknown as I18nRepo);

describe("reglas puras", () => {
  it("solo «precio visible, solo por solicitud» pasa a «bajo petición»; el resto no cambia", () => {
    expect(localizedOfferMode("priced_request", true)).toBe("on_request");
    expect(localizedOfferMode("priced_request", false)).toBe("priced_request");
    expect(localizedOfferMode("fixed", true)).toBe("fixed");
    expect(localizedOfferMode("coming_soon", true)).toBe("coming_soon");
    expect(hidesPriceIn({ hidePrice: "1" })).toBe(true);
    expect(hidesPriceIn({ hidePrice: "0" })).toBe(false);
    expect(hidesPriceIn(undefined)).toBe(false);
  });
  it("el editor y el servidor coinciden en el campo", () => {
    const d = TRANSLATION_FIELD_SETS.product.find((f) => f.key === "hidePrice");
    expect(d).toMatchObject({ flag: true, max: 1 });
    expect(CONTENT_FIELDS.product.hidePrice).toBe(1);
  });
});

describe("ficha, catálogo y convocatorias", () => {
  const product = { id: 9, slug: "sesion", title: "Heilsitzung", offerMode: "priced_request", basePrice: "90.00" };

  it("ficha: en español sin precio ni modo «con precio»; en alemán, igual que siempre", async () => {
    const { overlayProduct } = await import("./i18nProducts");
    const es = overlayProduct(product, row("9", { title: "Sesión", hidePrice: "1" }));
    expect(es).toMatchObject({ title: "Sesión", offerMode: "on_request", basePrice: "0" });
    expect(overlayProduct(product, row("9", { title: "Sesión" }))).toMatchObject({ offerMode: "priced_request", basePrice: "90.00" });
    // Un producto de precio fijo nunca se vuelve «bajo petición» por este interruptor
    expect(overlayProduct({ ...product, offerMode: "fixed" }, row("9", { hidePrice: "1" }))).toMatchObject({ offerMode: "fixed", basePrice: "90.00" });
  });

  it("listado: sin precio, sin «desde» ni opciones en el idioma que lo oculta; el resto de productos no cambia", async () => {
    const { localizeProducts } = await import("./i18nProducts");
    const rows = [{ ...product, fromPrice: 90, hasOptions: true }, { id: 10, slug: "otra", title: "Otra", offerMode: "priced_request", basePrice: "30", fromPrice: 30, hasOptions: false }];
    const r = repo([row("9", { title: "Sesión", hidePrice: "1" }), row("10", { title: "Otra sesión" })]);
    const es = await localizeProducts(r, rows, "es");
    expect(es[0]).toMatchObject({ title: "Sesión", offerMode: "on_request", basePrice: "0", fromPrice: null, hasOptions: false });
    expect(es[1]).toMatchObject({ offerMode: "priced_request", basePrice: "30", fromPrice: 30 });
    expect(await localizeProducts(r, rows, "de")).toBe(rows);
  });

  it("convocatorias: la insignia pasa a «bajo petición» solo en ese idioma", async () => {
    const { localizeEditions } = await import("./i18nProducts");
    const eds = [{ id: 1, experienceId: 9, productTitle: "Heilsitzung", productSlug: "sesion", label: "", scheduleNote: "", locationNote: "", offerMode: "priced_request" }];
    const out = await localizeEditions(repo([row("9", { title: "Sesión", hidePrice: "1" })]), eds, "es");
    expect(out[0].offerMode).toBe("on_request");
    expect((await localizeEditions(repo([row("9", { title: "Sesión" })]), eds, "es"))[0].offerMode).toBe("priced_request");
  });

  it("opciones de precio: se ocultan en ese idioma y solo en ese", async () => {
    const { priceHiddenInLocale } = await import("./i18nProducts");
    const r = repo([row("9", { title: "Sesión", hidePrice: "1" })]);
    expect(await priceHiddenInLocale(r, product, "es")).toBe(true);
    expect(await priceHiddenInLocale(r, product, "de")).toBe(false);
    expect(await priceHiddenInLocale(r, { ...product, offerMode: "fixed" }, "es")).toBe(false);
  });
});

describe("guardado de la traducción", () => {
  it("solo admite «1»", async () => {
    const calls: unknown[] = [];
    const r = {
      ...repo([]),
      contentTranslation: async () => null,
      saveContentTranslationDraft: async (x: unknown) => { calls.push(x); return null; },
      upsertContentTranslation: async (x: unknown) => { calls.push(x); return null; },
    } as unknown as I18nRepo;
    await expect(saveContentTranslationDraft(r, { entityType: "product", entityKey: "9", locale: "es", fields: { title: "Sesión", hidePrice: "0" } })).rejects.toThrow(/solo admite 1/);
    await expect(saveContentTranslationDraft(r, { entityType: "product", entityKey: "9", locale: "es", fields: { title: "Sesión", hidePrice: "si" } })).rejects.toThrow(/hidePrice/);
  });
});
