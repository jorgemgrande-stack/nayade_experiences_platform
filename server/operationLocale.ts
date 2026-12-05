/**
 * Idioma de la OPERACIÓN (pedido, reserva o solicitud): el del checkout, validado en el servidor contra los idiomas
 * publicados de la empresa en curso y guardado en el propio pedido. Es independiente de la preferencia del contacto:
 * una compra hecha en alemán sigue en alemán aunque el cliente cambie después su preferencia.
 *
 * Todo se resuelve con la base de datos de la empresa en curso (sin cachés compartidas entre empresas).
 */
import { normalizeLocale, publicLocales, type I18nConfig } from "../shared/i18n";
import { consentFromLog, localeFromLog, localeSourceFromLog, type LocaleSource } from "../shared/checkoutExtras";
import { SITE_UI_TEXT } from "../shared/siteUiText";

export interface CompanyPurchaseLocales {
  /** Idioma principal de la empresa (con textos de compra de la plataforma; si no los tiene, español). */
  defaultLocale: string;
  /** Idiomas en los que se puede comprar: publicados por la empresa y con textos de compra. */
  allowed: string[];
}

export interface OperationLocale {
  locale: string;
  source: LocaleSource;
}

/** Idioma con textos de compra de la plataforma (asuntos, botones, bono…) para un código, o null. */
export function purchaseTextLocale(raw: unknown): string | null {
  const l = normalizeLocale(raw);
  if (!l) return null;
  const base = l.split("-")[0];
  return Object.prototype.hasOwnProperty.call(SITE_UI_TEXT, base) ? base : null;
}

export function purchaseLocalesOf(cfg: I18nConfig): CompanyPurchaseLocales {
  const defaultLocale = purchaseTextLocale(cfg.defaultLocale) ?? "es";
  const allowed = publicLocales(cfg).map(purchaseTextLocale).filter((l): l is string => !!l);
  return { defaultLocale, allowed: Array.from(new Set([defaultLocale, ...allowed])) };
}

/** Idioma con el que nace una operación: el pedido en el checkout si la empresa lo tiene publicado; si no, el principal. */
export function pickCheckoutLocale(raw: unknown, company: CompanyPurchaseLocales): OperationLocale {
  const asked = purchaseTextLocale(raw);
  return asked && company.allowed.includes(asked) ? { locale: asked, source: "checkout" } : { locale: company.defaultLocale, source: "default" };
}

/**
 * Idioma histórico de una operación ya creada: el guardado al comprar; si no, el de las condiciones aceptadas (dato
 * fiable: es el idioma en que se mostraron); si no, el principal de la empresa, marcado como valor por defecto.
 * El idioma guardado se respeta aunque la empresa haya dejado de publicarlo.
 */
export function historicOperationLocale(changesLog: unknown, company: CompanyPurchaseLocales): OperationLocale {
  const stored = purchaseTextLocale(localeFromLog(changesLog));
  if (stored) return { locale: stored, source: localeSourceFromLog(changesLog) ?? "checkout" };
  const consent = purchaseTextLocale(consentFromLog(changesLog)?.locale);
  if (consent) return { locale: consent, source: "consent" };
  return { locale: company.defaultLocale, source: "default" };
}

/** Idiomas de compra de la empresa en curso. En instalación única, o sin poder leerlos, español. */
export async function companyPurchaseLocales(): Promise<CompanyPurchaseLocales> {
  try {
    const { isMultiTenant } = await import("./_core/tenant");
    if (!isMultiTenant()) return { defaultLocale: "es", allowed: ["es"] };
    const [{ getI18nConfig }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
    return purchaseLocalesOf(await getI18nConfig(sqlI18nRepo()));
  } catch {
    return { defaultLocale: "es", allowed: ["es"] };
  }
}
