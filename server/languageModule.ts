/**
 * Módulo «Idiomas de la web» (incluido en el plan). Activarlo no cambia ni publica nada: solo lo deja disponible para
 * configurarlo. Una empresa que ya tiene idiomas adicionales lo tiene activo (conserva principal, traducciones, URLs y
 * borradores), sin migración ni paso previo.
 */
import { getI18nConfig, type I18nRepo } from "./i18nService";
import { isMultilingual, publicLocales } from "../shared/i18n";
import type { LanguageAllowance } from "./languagePlan";

export const LANGUAGE_MODULE_SETTING = "web_languages_module";

export interface LanguageModuleState {
  active: boolean;
  defaultLocale: string;
  /** Idiomas dados de alta, el principal incluido (borradores también). */
  used: number;
  /** Idiomas visibles en la web, el principal incluido. */
  published: number;
  maxLocales: number | null;
  limitSource: "plan" | "contract";
  /** Idiomas que aún caben publicados dentro del límite; null sin límite. */
  remaining: number | null;
}

export async function languageModuleState(repo: I18nRepo, allowance: LanguageAllowance, flag: string | null | undefined): Promise<LanguageModuleState> {
  const cfg = await getI18nConfig(repo);
  const published = publicLocales(cfg).length;
  return {
    active: flag === "1" || isMultilingual(cfg),
    defaultLocale: cfg.defaultLocale,
    used: Math.max(cfg.locales.length, 1),
    published,
    maxLocales: allowance.maxLocales,
    limitSource: allowance.source,
    remaining: allowance.maxLocales === null ? null : Math.max(allowance.maxLocales - published, 0),
  };
}
