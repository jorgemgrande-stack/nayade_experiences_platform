/**
 * Catálogo multilingüe: «Cambios sin publicar». Editar una traducción publicada (opción, extra o producto) deja un
 * borrador posterior; la tienda sigue sirviendo la versión publicada, la otra lengua no se toca y los importes son siempre
 * los de la opción (nunca los de un idioma).
 */
import { describe, expect, it } from "vitest";
import { memoryI18nRepo } from "./i18nMemoryRepo";
import { addLocale, saveContentTranslationDraft, unvalidateContentTranslation, validateContentTranslation, validateLocale } from "./i18nService";
import { localizeProducts, localizeVariants } from "./i18nProducts";
import { translationState } from "../shared/translationEditor";

const setup = async () => {
  const repo = memoryI18nRepo({ pages: [], home: "inicio" });
  for (const l of ["de", "en"]) { await addLocale(repo, l, "ana"); await validateLocale(repo, l, "ana"); }
  return repo;
};
const variants = [
  { id: 5, name: "Habitación doble", description: "Con desayuno", priceModifier: "120.00", priceType: "fixed" },
  { id: 6, name: "Suplemento individual", description: "Habitación para una persona", priceModifier: "90.00", priceType: "fixed" },
];
const save = (repo: Awaited<ReturnType<typeof setup>>, type: "variant" | "product", key: string, locale: string, fields: Record<string, string>) =>
  saveContentTranslationDraft(repo, { entityType: type, entityKey: key, locale, fields });

describe("variantes y extras: borrador posterior a lo publicado", () => {
  it("la tienda sigue con lo publicado hasta que se publica el cambio; importes intactos", async () => {
    const repo = await setup();
    await save(repo, "variant", "5", "de", { name: "Doppelzimmer", description: "Mit Frühstück" });
    await save(repo, "variant", "6", "de", { name: "Einzelzuschlag" });
    await validateContentTranslation(repo, "variant", "5", "de", "ana");
    await validateContentTranslation(repo, "variant", "6", "de", "ana");

    await save(repo, "variant", "5", "de", { name: "Doppelzimmer Premium", description: "Mit Frühstück" });
    expect(translationState(await repo.contentTranslation("variant", "5", "de"))).toBe("changes");

    const shop = await localizeVariants(repo, variants, "de");
    expect(shop[0].name).toBe("Doppelzimmer"); // el borrador no se ve
    expect(shop[1].name).toBe("Einzelzuschlag"); // el extra
    expect(shop.map((v) => [v.priceModifier, v.priceType])).toEqual(variants.map((v) => [v.priceModifier, v.priceType]));

    await validateContentTranslation(repo, "variant", "5", "de", "ana");
    expect((await localizeVariants(repo, variants, "de"))[0].name).toBe("Doppelzimmer Premium");
    expect(translationState(await repo.contentTranslation("variant", "5", "de"))).toBe("validated");
  });

  it("editar y publicar en un idioma deja intacta la otra versión", async () => {
    const repo = await setup();
    await save(repo, "variant", "5", "de", { name: "Doppelzimmer" });
    await save(repo, "variant", "5", "en", { name: "Double room" });
    await validateContentTranslation(repo, "variant", "5", "de", "ana");
    await validateContentTranslation(repo, "variant", "5", "en", "ana");
    await save(repo, "variant", "5", "de", { name: "Doppelzimmer neu" });
    await validateContentTranslation(repo, "variant", "5", "de", "ana");
    expect((await localizeVariants(repo, variants, "en"))[0].name).toBe("Double room");
    expect((await localizeVariants(repo, variants, "de"))[0].name).toBe("Doppelzimmer neu");
    // sin idioma adicional (principal): el texto original
    expect((await localizeVariants(repo, variants, null))[0].name).toBe("Habitación doble");
  });

  it("un borrador nunca publicado no se sirve; retirar de la web conserva el texto como borrador", async () => {
    const repo = await setup();
    await save(repo, "variant", "5", "de", { name: "Nur Entwurf" });
    expect((await localizeVariants(repo, variants, "de"))[0].name).toBe("Habitación doble");
    await validateContentTranslation(repo, "variant", "5", "de", "ana");
    await unvalidateContentTranslation(repo, "variant", "5", "de");
    expect((await localizeVariants(repo, variants, "de"))[0].name).toBe("Habitación doble");
    expect((await repo.contentTranslation("variant", "5", "de"))?.fields.name).toBe("Nur Entwurf");
  });
});

describe("producto: la dirección publicada no cambia con un borrador", () => {
  it("el slug servido es el publicado mientras hay cambios sin publicar", async () => {
    const repo = await setup();
    await saveContentTranslationDraft(repo, { entityType: "product", entityKey: "1", locale: "de", fields: { title: "Kajak" }, slug: "kajak" });
    await validateContentTranslation(repo, "product", "1", "de", "ana");
    await saveContentTranslationDraft(repo, { entityType: "product", entityKey: "1", locale: "de", fields: { title: "Kajak Tour" }, slug: "kajak-tour" });
    const [p] = await localizeProducts(repo, [{ id: 1, slug: "kayak", title: "Kayak" }], "de");
    expect(p.title).toBe("Kajak");
    expect(p.slug).toBe("kajak");
    // el slug publicado sigue ocupado: otro producto no puede usarlo
    await expect(saveContentTranslationDraft(repo, { entityType: "product", entityKey: "2", locale: "de", fields: { title: "X" }, slug: "kajak" })).rejects.toThrow();
  });
});
