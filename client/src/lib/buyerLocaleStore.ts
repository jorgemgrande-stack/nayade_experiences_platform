import { BUYER_LOCALE_KEY } from "@shared/buyerFlowLocale";

/** Idioma de la web en que estaba quien compra, guardado en su navegador. Sin almacenamiento, manda el principal. */
export function readBuyerLocale(): string | null {
  try {
    return localStorage.getItem(BUYER_LOCALE_KEY);
  } catch {
    return null;
  }
}

export function rememberBuyerLocale(locale: string): void {
  try {
    localStorage.setItem(BUYER_LOCALE_KEY, locale);
  } catch {
    /* sin almacenamiento: se usa el idioma de la página */
  }
}
