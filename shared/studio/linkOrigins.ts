/**
 * Origen de los enlaces de la cabecera y del pie (Studio › Cabecera y pie): de dónde sale cada enlace que ve el
 * visitante y dónde lo cambia una persona. Refleja la lógica real de la web (`TenantFooter`, `PublicNav`).
 */
import { SOCIAL_LABELS } from "../footer";
import { legalKindOfUrl, pageSlugOfUrl, isContactUrl } from "../tenantNav";

export type LinkOriginSource = "menuHeader" | "menuFooter" | "autoLegal" | "autoContact" | "cta" | "phone" | "social";
/** `target`: id del control de Studio que lo edita (la interfaz lleva hasta él con un botón). */
export interface LinkOrigin { source: LinkOriginSource; label: string; url: string; external: boolean; target: string; note?: "duplicadoOculto" }
export interface MenuLike { id?: number; label: string; url: string | null; parentId: number | null; isActive: boolean }

/** Ids de los controles que editan cada origen (los pone `SiteChromeEditor`). */
export const EDIT_TARGETS = {
  menuRow: (zone: "header" | "footer", id: number | undefined) => (id == null ? `chrome-menu-${zone}` : `chrome-menu-${zone}-${id}-label`),
  contact: "chrome-header-contact",
  cta: "chrome-cta-label",
  legal: "chrome-menu-footer-add",
  social: (network: string) => `social-${network}`,
} as const;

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
  const mk = (source: LinkOriginSource, label: string, url: string, target: string, note?: LinkOrigin["note"]): LinkOrigin => ({ source, label, url, external: isExternalUrl(url), target, ...(note ? { note } : {}) });
  const active = (m: MenuLike) => m.isActive && !!m.url;
  const headerItems = i.header.filter(active);
  for (const m of headerItems) out.push(mk("menuHeader", m.label, m.url!, EDIT_TARGETS.menuRow("header", m.id)));
  if (i.contactAuto && !headerItems.some((m) => isContactUrl(m.url))) out.push(mk("autoContact", "Contacto", "/contacto", EDIT_TARGETS.contact));
  if (i.ctaOn && i.ctaUrl) out.push(mk("cta", i.ctaLabel || "—", i.ctaUrl, EDIT_TARGETS.cta));
  const footerItems = i.footer.filter(active);
  for (const m of footerItems) out.push(mk("menuFooter", m.label, m.url!, EDIT_TARGETS.menuRow("footer", m.id)));
  const ownSlugs = new Set(footerItems.map((m) => pageSlugOfUrl(m.url)).filter(Boolean));
  const ownLegal = new Set(footerItems.map((m) => legalKindOfUrl(m.url)).filter(Boolean));
  for (const l of AUTO_LEGAL_LINKS) {
    const dup = ownSlugs.has(pageSlugOfUrl(l.url)) || ownLegal.has(legalKindOfUrl(l.url));
    out.push(mk("autoLegal", l.label, l.url, EDIT_TARGETS.legal, dup ? "duplicadoOculto" : undefined));
  }
  for (const s of i.social) out.push(mk("social", (SOCIAL_LABELS as Record<string, string>)[s.network] ?? s.network, s.url, EDIT_TARGETS.social(s.network)));
  return out;
}
