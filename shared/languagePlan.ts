/**
 * Idiomas incluidos en el plan (el principal cuenta). Essential: dos; con la capacidad «Web multiidioma»
 * (Business y Enterprise): tres. Los idiomas por encima serán una extensión (aún sin producto en el catálogo).
 */
export const MULTILANG_CAPABILITY = "web-multilang";
export const BASE_LANGUAGES = 2;
export const MULTILANG_LANGUAGES = 3;

export const maxLanguages = (hasMultilang: boolean): number => (hasMultilang ? MULTILANG_LANGUAGES : BASE_LANGUAGES);

/** Métrica de la excepción de cuota con la que se fija el total de idiomas de una empresa (contrato o extensión). */
export const LANGUAGES_METRIC = "web.languages";
