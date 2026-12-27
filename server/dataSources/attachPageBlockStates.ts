/** Conexión real de `attachBlockStates` (consulta pública del catálogo, categorías, idiomas y empresa de la petición). */
import { attachBlockStates } from "./attachBlockStates";

export async function attachPageBlockStates<T extends { blocks?: unknown }>(page: T, locale: string | null | undefined) {
  const [{ getPublicExperiences, getPublicCategories }, { publicProductListing }, { getTenantId }, { getI18nConfig }, { sqlI18nRepo }, { localizeCategories }] = await Promise.all([
    import("../db"), import("../publicCatalog"), import("../_core/tenant"), import("../i18nService"), import("../i18nSqlRepo"), import("../i18nProducts"),
  ]);
  return attachBlockStates(page, locale, {
    tenantId: () => getTenantId(),
    i18n: () => getI18nConfig(sqlI18nRepo()),
    listing: async (args) => (await publicProductListing(args, await getPublicExperiences(args))) as never,
    categories: async (loc) => {
      const rows = await getPublicCategories();
      return loc ? localizeCategories(sqlI18nRepo(), rows, loc) : rows;
    },
  });
}
