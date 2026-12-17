/**
 * Origen de los enlaces de la cabecera y del pie (Studio › Cabecera y pie): de dónde sale cada enlace que ve el
 * visitante y dónde lo cambia una persona. Refleja la lógica real de la web (`TenantFooter`, `PublicNav`).
 */
import { legalKindOfUrl, pageSlugOfUrl, isContactUrl } from "../tenantNav";

export type LinkOriginSource = "menuHeader" | "menuFooter" | "autoLegal" | "autoContact" | "cta" | "phone" | "social";
export interface LinkOrigin { source: LinkOriginSource; label: string; url: string; external: boolean; note?: "duplicadoOculto" }
export interface MenuLike { label: string; url: string | null; parentId: number | null; isActive: boolean }

export const AUTO_LEGAL_LINKS = [
  { label: "Aviso legal", url: "/aviso-legal" },
  { label: "Privacidad", url: "/privacidad" },
  { label: "Cookies", url: "/cookies" },
] as const;

export function isExternalUrl(url: string): boolean {
  return /^(https?:)?\/\//i.test(url) || /^(mailto|tel|whatsapp):/i.test(url);
}

export function linkOrigins(i: {
  header: MenuLike[]; footer: MenuLike[]; ctaOn: boolean; ctaLabel: string; ctaUrl: string;
  contactAuto: boolean; phoneOn: boolean; social: { network: string; url: string }[];
}): LinkOrigin[] {
  const out: LinkOrigin[] = [];
  const mk = (source: LinkOriginSource, label: string, url: string, note?: LinkOrigin["note"]): LinkOrigin => ({ source, label, url, external: isExternalUrl(url), ...(note ? { note } : {}) });
  const active = (m: MenuLike) => m.isActive && !!m.url;
  const headerItems = i.header.filter(active);
  for (const m of headerItems) out.push(mk("menuHeader", m.label, m.url!));
  if (i.contactAuto && !headerItems.some((m) => isContactUrl(m.url))) out.push(mk("autoContact", "Contacto", "/contacto"));
  if (i.ctaOn && i.ctaUrl) out.push(mk("cta", i.ctaLabel || "—", i.ctaUrl));
  const footerItems = i.footer.filter(active);
  for (const m of footerItems) out.push(mk("menuFooter", m.label, m.url!));
  const ownSlugs = new Set(footerItems.map((m) => pageSlugOfUrl(m.url)).filter(Boolean));
  const ownLegal = new Set(footerItems.map((m) => legalKindOfUrl(m.url)).filter(Boolean));
  for (const l of AUTO_LEGAL_LINKS) {
    const dup = ownSlugs.has(pageSlugOfUrl(l.url)) || ownLegal.has(legalKindOfUrl(l.url));
    out.push(mk("autoLegal", l.label, l.url, dup ? "duplicadoOculto" : undefined));
  }
  for (const s of i.social) out.push(mk("social", s.network, s.url));
  return out;
}
