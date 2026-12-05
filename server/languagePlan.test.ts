import { describe, it, expect, afterEach } from "vitest";
import { addLocale, validateLocale, getI18nConfig, saveContentTranslationDraft, validateContentTranslation } from "./i18nService";
import { memoryI18nRepo } from "./i18nMemoryRepo";
import { maxLanguages } from "../shared/languagePlan";
import { languageLimit } from "./languagePlan";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "./_core/capabilities/access";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { purchaseReadiness } from "./purchaseReadiness";
import { runWithTenant } from "./_core/tenant";

afterEach(() => _resetCapabilityAccessForTests());

describe("idiomas incluidos en el plan", () => {
  it("Essential: dos en total; Business: tres", () => {
    expect(maxLanguages(false)).toBe(2);
    expect(maxLanguages(true)).toBe(3);
  });

  it("el servidor rechaza añadir o publicar por encima del límite", async () => {
    const repo = memoryI18nRepo();
    await addLocale(repo, "de", "t", { maxLocales: 2 });
    await expect(addLocale(repo, "en", "t", { maxLocales: 2 })).rejects.toThrow("2 idiomas");
    await addLocale(repo, "en", "t", { maxLocales: 3 });
    await expect(addLocale(repo, "fr", "t", { maxLocales: 3 })).rejects.toThrow("3 idiomas");
    await validateLocale(repo, "de", "t", { maxLocales: 2 });
    // un borrador que quedó de un plan mayor no se puede publicar con el menor; el ya publicado se puede revalidar
    await expect(validateLocale(repo, "en", "t", { maxLocales: 2 })).rejects.toThrow("2 idiomas");
    await validateLocale(repo, "de", "t", { maxLocales: 2 });
    await validateLocale(repo, "en", "t", { maxLocales: 3 });
    expect((await getI18nConfig(repo)).locales.filter((l) => l.status === "validated")).toHaveLength(3);
  });

  it("el límite sale de las licencias de la empresa: web multiidioma da tres", async () => {
    const store = new MemoryCapabilityStore();
    await store.apply("con", [{ capabilityId: "web-multilang", siteId: "", status: "active", validUntil: null, source: "subscription:prueba" }], { actor: "operator:prueba", reason: "prueba", now: Date.now() });
    configureCapabilityAccess(store, { enforce: true });
    expect(await runWithTenant("con", () => languageLimit())).toBe(3);
    expect(await runWithTenant("sin", () => languageLimit())).toBe(2);
    configureCapabilityAccess(store, { enforce: false });
    expect(await runWithTenant("sin", () => languageLimit())).toBeNull();
  });

  it("indica lo que falta traducir en el recorrido de compra", async () => {
    const repo = memoryI18nRepo();
    await addLocale(repo, "de", "t");
    await addLocale(repo, "fr", "t");
    const data = { products: [{ id: 1, title: "Curso" }], variants: [{ id: 7, name: "Online", productTitle: "Curso" }], checkout: { termsUrl: "", privacyUrl: "", cancellationUrl: "" } };
    expect((await purchaseReadiness(repo, "de", data)).items).toEqual([{ area: "products", missing: ["Curso"] }, { area: "options", missing: ["Curso · Online"] }]);
    expect((await purchaseReadiness(repo, "fr", data)).items[0]).toEqual({ area: "texts", missing: ["fr"] });
    await saveContentTranslationDraft(repo, { entityType: "product", entityKey: "1", locale: "de", fields: { title: "Kurs" } });
    await validateContentTranslation(repo, "product", "1", "de", "t");
    await saveContentTranslationDraft(repo, { entityType: "variant", entityKey: "7", locale: "de", fields: { name: "Online-Kurs" } });
    await validateContentTranslation(repo, "variant", "7", "de", "t");
    expect(await purchaseReadiness(repo, "de", data)).toEqual({ locale: "de", ready: true, items: [] });
  });
});
