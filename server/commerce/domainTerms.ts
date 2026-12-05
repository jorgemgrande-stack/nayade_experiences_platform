/**
 * Condiciones de «Correo profesional» y «Traer mi dominio». Las compone el servidor con los textos del panel y los
 * importes del catálogo: lo que se muestra es lo que se guarda al aceptar.
 */
import crypto from "node:crypto";
import type { DomainAmount } from "../../shared/domainOrders";
import type { DomainServiceKind, DomainTerms, TermsLocale } from "../../shared/domainServices";
import es from "../../shared/i18n/locales/es/settingsDomains";
import de from "../../shared/i18n/locales/de/settingsDomains";

const LEGAL_URL = "https://www.bigelephant.es";
const LINES: Record<DomainServiceKind, string[]> = {
  mail: ["price", "renewal", "mailActivation", "mailRenewalLate", "mailFailure"],
  transfer: ["price", "renewal", "transferActivation", "transferRequirements", "transferRenewalLate", "transferFailure"],
};

export function domainTerms(kind: DomainServiceKind, locale: TermsLocale, first: DomainAmount, renewal: DomainAmount): DomainTerms {
  const texts = (locale === "de" ? de : es).services;
  const money = (cents: number) => new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
  const values: Record<string, string> = { total: money(first.totalCents), net: money(first.netCents), vat: money(first.vatCents), renewal: money(renewal.totalCents) };
  const fill = (text: string) => text.replace(/\{(\w+)\}/g, (all, key: string) => values[key] ?? all);
  const c = texts.conditions as Record<string, string>;
  const content = {
    locale,
    title: c.title!,
    lines: LINES[kind].map((key) => fill(c[key]!)),
    general: c.general!,
    links: [
      { label: c.terms!, url: `${LEGAL_URL}/terminos-y-condiciones` },
      { label: c.withdrawal!, url: `${LEGAL_URL}/cancelaciones-y-desistimiento` },
    ],
    accept: fill(texts.accept),
  };
  return { version: `${kind}-${crypto.createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 16)}`, ...content };
}
