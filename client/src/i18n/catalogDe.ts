import { catalogFromModules, flattenCatalog, type Messages } from "@shared/i18n/core";

/** Diccionarios en alemán, en su propio trozo (lo pide `catalog.ts` solo cuando la interfaz va en alemán). */
const modules = import.meta.glob("../../../shared/i18n/locales/de/*.ts", { eager: true }) as Record<string, { default: Messages }>;

export const DE = flattenCatalog(catalogFromModules(modules).de);
