/** Edición multilingüe: estados por versión y operaciones de borrador de cada idioma (repositorio en memoria). */
import { describe, expect, it } from "vitest";
import { memoryI18nRepo } from "./i18nMemoryRepo";
import {
  addLocale, createPageVersion, discardTranslationDraft, localizeSlides, saveContentTranslationDraft, validateContentTranslation, validateLocale, markTranslationReviewed, savePageTranslationDraft, saveTranslationBlocks, validatePageTranslation,
} from "./i18nService";
import { needsReview, principalState, translationState } from "../shared/contentVersions";
import { contentHash } from "../shared/i18n";
import type { PageBlock } from "../shared/pageBlocks";

const blocks = (title: string) => [{ id: "b1", type: "text", data: { title, html: "<p>Hallo</p>", align: "left" } }] as unknown as PageBlock[];
const setup = async () => {
  const repo = memoryI18nRepo({ pages: [{ id: 1, slug: "inicio", title: "Start", isPublished: true }, { id: 2, slug: "ueber-uns", title: "Über uns", isPublished: true }, { id: 3, slug: "kontakt", title: "Kontakt", isPublished: true }] });
  await addLocale(repo, "de", "t");
  return repo;
};
const row = async (repo: Awaited<ReturnType<typeof setup>>) => (await repo.pageTranslation(2, "de"))!;

describe("versiones de idioma de una página", () => {
  it("crear una versión es repetible: no duplica ni sobrescribe", async () => {
    const repo = await setup();
    expect(await createPageVersion(repo, 2, "de", "copy", blocks("Original"))).toMatchObject({ created: true });
    await saveTranslationBlocks(repo, 2, "de", blocks("Editado"));
    expect(await createPageVersion(repo, 2, "de", "copy", blocks("Otro"))).toMatchObject({ created: false });
    expect((await row(repo)).draftBlocks?.[0]).toMatchObject({ data: { title: "Editado" } });
    expect(await repo.listPageTranslations({ pageId: 2 })).toHaveLength(1);
  });

  it("en blanco no copia el contenido de la principal", async () => {
    const repo = await setup();
    await createPageVersion(repo, 2, "de", "blank", blocks("Original"));
    expect((await row(repo)).draftBlocks).toEqual([]);
  });

  it("estados: sin traducir, borrador, publicada y cambios sin publicar; descartar vuelve a lo publicado", async () => {
    const repo = await setup();
    expect(translationState(await repo.pageTranslation(2, "de"))).toBe("missing");
    await createPageVersion(repo, 2, "de", "copy", blocks("Uno"));
    expect(translationState(await row(repo))).toBe("draft");
    await expect(discardTranslationDraft(repo, 2, "de")).rejects.toThrow(/todavía no se ha publicado/);
    await validatePageTranslation(repo, 2, "de", "t");
    expect(translationState(await row(repo))).toBe("published");
    // Solo cambiar la dirección o el texto para buscadores ya es un cambio pendiente
    await savePageTranslationDraft(repo, 2, "de", { title: "Über uns", slug: "neu" });
    expect(translationState(await row(repo))).toBe("changes");
    await saveTranslationBlocks(repo, 2, "de", blocks("Dos"));
    await discardTranslationDraft(repo, 2, "de");
    expect(translationState(await row(repo))).toBe("published");
    expect((await row(repo)).draftBlocks?.[0]).toMatchObject({ data: { title: "Uno" } });
    expect((await row(repo)).slug).not.toBe("neu");
  });

  it("«Revisar traducción»: guardar no la borra; solo marcarla como revisada, sin tocar el contenido", async () => {
    const repo = await setup();
    await createPageVersion(repo, 2, "de", "copy", blocks("Uno"));
    const changed = blocks("La principal cambió");
    expect(needsReview(await row(repo), contentHash(changed))).toBe(true);
    await savePageTranslationDraft(repo, 2, "de", { title: "Propio", blocks: blocks("Adaptado") }, changed);
    expect(needsReview(await row(repo), contentHash(changed))).toBe(true);
    await markTranslationReviewed(repo, 2, "de", changed);
    expect(needsReview(await row(repo), contentHash(changed))).toBe(false);
    expect((await row(repo)).title).toBe("Propio");
  });

  it("una dirección que es la de otra página de la web se rechaza en cualquier idioma", async () => {
    const repo = await setup();
    await createPageVersion(repo, 2, "de", "copy", blocks("Uno"));
    await expect(savePageTranslationDraft(repo, 2, "de", { title: "X", slug: "kontakt" })).rejects.toThrow(/otra página/);
  });

  it("la versión principal: borrador, publicada o con cambios sin publicar", () => {
    expect(principalState({ isPublished: false, hasDraft: true })).toBe("draft");
    expect(principalState({ isPublished: true, hasDraft: false })).toBe("published");
    expect(principalState({ isPublished: true, hasDraft: true })).toBe("changes");
  });
});

describe("carrusel y menús por idioma", () => {
  const slides = [{ id: 1, sortOrder: 0, title: "Eins", ctaUrl: "/kontakt" }, { id: 2, sortOrder: 1, title: "Zwei", ctaUrl: "/kontakt" }];
  const ready = async () => {
    const repo = await setup();
    await validateLocale(repo, "de", "t");
    return repo;
  };

  it("lo adaptado se aplica en su idioma (textos y orden); lo demás y la principal no cambian", async () => {
    const repo = await ready();
    await saveContentTranslationDraft(repo, { entityType: "slide", entityKey: "2", locale: "de", fields: { title: "Dos", sortOrder: "0" } });
    expect(await localizeSlides(repo, slides, "de")).toEqual(slides);
    await validateContentTranslation(repo, "slide", "2", "de", "t");
    await saveContentTranslationDraft(repo, { entityType: "slide", entityKey: "1", locale: "de", fields: { sortOrder: "5" } });
    await validateContentTranslation(repo, "slide", "1", "de", "t");
    expect((await localizeSlides(repo, slides, "de")).map((s) => [s.id, s.title])).toEqual([[2, "Dos"], [1, "Eins"]]);
    expect(await localizeSlides(repo, slides, undefined)).toEqual(slides);
    expect(await localizeSlides(repo, slides, "fr")).toEqual(slides);
  });

  it("rechaza enlaces e imágenes no seguros y órdenes que no son números", async () => {
    const repo = await ready();
    for (const fields of [{ ctaUrl: "javascript:alert(1)" }, { reserveUrl: "//otro.example" }, { imageUrl: "data:text/html,x" }, { sortOrder: "uno" }]) {
      await expect(saveContentTranslationDraft(repo, { entityType: "slide", entityKey: "1", locale: "de", fields: fields as Record<string, string> })).rejects.toThrow();
    }
    await expect(saveContentTranslationDraft(repo, { entityType: "slide", entityKey: "abc", locale: "de", fields: { title: "x" } })).rejects.toThrow(/Identificador/);
  });
});
