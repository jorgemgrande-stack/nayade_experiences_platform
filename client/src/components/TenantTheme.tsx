/**
 * Identidad corporativa por tenant en la web pública.
 *
 * - `TenantThemeLoader`: aplica colores/fuente/favicon del tenant como variables CSS.
 * - Con `neutralSite` (multiempresa) la web usa el shell neutro del tenant: marca, pie con
 *   sus datos y páginas propias; nunca los textos de otra empresa.
 * - En un solo tenant (producción actual) `neutralSite` es falso y nada cambia.
 */
import { useEffect, useMemo } from "react";
import { useChromePreview } from "@/lib/chromePreview";
import { PUBLIC_THEME_QUERY } from "@/lib/publicThemeQuery";
import { CookieSettingsButton } from "@/components/CookieSettingsButton";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { useContentDocumentLang } from "@/lib/documentLang";
import { useStorefront } from "@/components/StorefrontRoute";
import type { ComponentType, ReactNode } from "react";
import { Link, Redirect, useLocation } from "wouter";
import { isPagePath } from "@shared/studio/pagePaths";
import { trpc } from "@/lib/trpc";
import { HOME_PAGE_SLUG, resolveHome } from "@/lib/homeRoute";
import PublicLayout from "@/components/PublicLayout";
import NotFound from "@/pages/NotFound";
import { brandTokens } from "@shared/loginBrand";
import { siteFontsCss, SITE_FONT_STYLE_ID } from "@shared/siteFonts";
import { accentInk, footerIsDark, isPanelPath, siteAppearanceCss, SITE_STYLE_ID } from "@shared/siteAppearance";
import { PANEL_PALETTE_KEYS, panelPalette, panelPaletteCss } from "@shared/panelTheme";
import { composePageTitle, publicRouteAccess } from "@shared/publicSite";
import { isContactUrl, legalKindOfUrl, pageSlugOfUrl } from "@shared/tenantNav";
import { chromeCss, CHROME_STYLE_ID } from "@shared/studio/chrome";
import { chromeAdvCss, chromeForPath, CHROME_ADV_STYLE_ID } from "@shared/studio/chromeAdvanced";
import { ComposedBlocks } from "@/components/site/ChromeIcon";
import { footerLayout, SOCIAL_LABELS, type FooterMenuItem } from "@shared/footer";
import { PaymentBadges } from "@/components/site/PaymentBadges";
import { siteUiText } from "@shared/siteUiText";
import { SocialIcon } from "@/components/site/SocialIcon";
import { EditorialColumnsFooter } from "@/components/site/EditorialColumnsFooter";
import { whatsappTarget } from "@shared/whatsappButton";
import { usePublicSite } from "@/hooks/usePublicSite";
import { preloadable } from "@/lib/preloadable";
import { BlockStatesProvider } from "@/lib/blockStates";
import PageBreadcrumbs from "@/components/site/PageBreadcrumbs";
import { setConsentVersion } from "@/lib/consent";
import { RICH_TEXT_CLASS } from "@/components/site/richText";

/** Los bloques de Studio van en su trozo: el panel no los necesita para arrancar. La web lo pide al abrirse (main.tsx). */
export const PageBlocksView = preloadable(() => import("@/components/site/PageBlocksView").then((m) => m.PageBlocksView));

export function useTenantTheme() {
  const q = trpc.public.getTheme.useQuery(undefined, PUBLIC_THEME_QUERY);
  // Vista previa y lienzo de Studio con un borrador de cabecera y pie; en la web pública no hay proveedor
  const preview = useChromePreview();
  const data = useMemo(() => (q.data && preview ? { ...q.data, ...preview.theme } : q.data), [q.data, preview]);
  // Versión de la política de cookies de la empresa: antes de que nadie lea la elección guardada (CAP-13)
  setConsentVersion(q.data?.siteUi?.consent?.version);
  return { theme: data ?? null, isLoading: q.isLoading };
}

function contrast(hex: string): string | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) > 0.5 ? "#111111" : "#ffffff";
}

export function TenantThemeLoader() {
  const { theme } = useTenantTheme();
  const [location] = useLocation();
  // Apariencia de la web: la hoja de estilos (la misma que escribe el servidor); fuera de la web no queda nada
  useEffect(() => {
    if (isPanelPath(window.location.pathname)) {
      const root = document.documentElement;
      root.classList.remove("site-palette");
      delete root.dataset.siteMode;
    }
  }, [location]);
  useEffect(() => {
    if (!theme) return;
    let style = document.getElementById(SITE_FONT_STYLE_ID);
    if (!theme.fonts) return void style?.remove();
    if (!style) {
      style = document.createElement("style");
      style.id = SITE_FONT_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = siteFontsCss(theme.fonts);
  }, [theme]);
  // Ajustes propios de cabecera y pie (Studio): solo en la web; el lienzo de Studio pinta los suyos, aún sin guardar
  useEffect(() => {
    if (!theme) return;
    let style = document.getElementById(CHROME_STYLE_ID);
    const css = isPanelPath(window.location.pathname) ? "" : chromeCss(theme.chromeParts ?? undefined);
    if (!css) return void style?.remove();
    if (!style) {
      style = document.createElement("style");
      style.id = CHROME_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = css;
  }, [theme, location]);
  // ES-044: cabecera, pie y navegación avanzados (la misma hoja que escribe el servidor en el HTML)
  useEffect(() => {
    if (!theme) return;
    let style = document.getElementById(CHROME_ADV_STYLE_ID);
    const css = isPanelPath(window.location.pathname) || !theme.neutralSite ? "" : chromeAdvCss(chromeForPath(theme.siteUi?.chrome, window.location.pathname));
    if (!css) return void style?.remove();
    if (!style) {
      style = document.createElement("style");
      style.id = CHROME_ADV_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = css;
  }, [theme, location]);
  useEffect(() => {
    if (!theme) return;
    let style = document.getElementById(SITE_STYLE_ID);
    if (!theme.appearance) return void style?.remove();
    if (!style) {
      style = document.createElement("style");
      style.id = SITE_STYLE_ID;
      document.head.appendChild(style);
    }
    style.textContent = siteAppearanceCss(theme.appearance);
  }, [theme]);
  useEffect(() => {
    if (!theme) return;
    const root = document.documentElement;
    // Multiempresa: identidad de la empresa en toda su experiencia (Big Elephant hasta que configure la suya), en modo
    // claro y oscuro. En línea sobre <html>, así manda sobre los valores de :root y .dark de index.css.
    const tokens = brandTokens(theme);
    const palette = panelPalette(theme);
    if (tokens) {
      // El color principal va en una hoja de estilos con un valor para el modo claro y otro para el oscuro (contraste
      // AA en los dos); el resto de la identidad, en línea como siempre.
      for (const [k, v] of Object.entries(tokens)) if (!palette || !PANEL_PALETTE_KEYS.includes(k)) root.style.setProperty(k, v);
      if (palette) {
        for (const k of PANEL_PALETTE_KEYS) root.style.removeProperty(k);
        let style = document.getElementById("tenant-panel-palette");
        if (!style) {
          style = document.createElement("style");
          style.id = "tenant-panel-palette";
          document.head.appendChild(style);
        }
        style.textContent = panelPaletteCss(palette);
      }
    } else if (theme.primaryColor) {
      root.style.setProperty("--primary", theme.primaryColor);
      root.style.setProperty("--ring", theme.primaryColor);
      const fg = contrast(theme.primaryColor);
      if (fg) root.style.setProperty("--primary-foreground", fg);
    }
    if (!tokens && theme.accentColor) {
      root.style.setProperty("--brand-accent", theme.accentColor);
      // Texto legible (4,5:1) sobre el botón de cookies, que pinta este acento
      if (/^#[0-9a-fA-F]{6}$/.test(theme.accentColor)) root.style.setProperty("--brand-accent-foreground", accentInk(theme.accentColor.toLowerCase()));
    }
    if (theme.radius) root.style.setProperty("--radius", theme.radius);
    // Color del texto de la empresa (solo en claro: en la web pública, también con el sistema en oscuro, que se fuerza a claro)
    let textStyle = document.getElementById("tenant-text-color");
    if (theme.textColor && /^#[0-9a-fA-F]{6}$/.test(theme.textColor)) {
      if (!textStyle) {
        textStyle = document.createElement("style");
        textStyle.id = "tenant-text-color";
        document.head.appendChild(textStyle);
      }
      textStyle.textContent = `:root:not(.dark),html.dark .force-light{--foreground:${theme.textColor};--card-foreground:${theme.textColor};--popover-foreground:${theme.textColor}}`;
    } else if (textStyle) textStyle.remove();
    if (theme.fontFamily) document.body.style.fontFamily = theme.fontFamily;
    if (theme.faviconUrl) {
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (!link) {
        link = document.createElement("link");
        link.rel = "icon";
        document.head.appendChild(link);
      }
      link.href = theme.faviconUrl;
    }
    // Título de la pestaña: «Página · Empresa» (usePageTitle) o solo la empresa
    if (theme.neutralSite && theme.brandName) document.title = composePageTitle(currentPageTitle, theme.brandName);
  }, [theme]);
  return null;
}

type Theme = NonNullable<ReturnType<typeof useTenantTheme>["theme"]>;

/** Página que se está mostrando (para componer el título cuando el tema llega después que la página). */
let currentPageTitle: string | null = null;

/**
 * Título de la pestaña de una página de la web de la empresa: «Quiénes somos · Empresa». Al salir vuelve a solo la
 * empresa. En la instalación de una sola empresa no cambia nada (sus títulos vienen del servidor).
 */
export function usePageTitle(title: string | null | undefined) {
  const { theme } = useTenantTheme();
  const neutral = !!theme?.neutralSite;
  const brand = theme?.brandName ?? null;
  useEffect(() => {
    if (!neutral) return;
    currentPageTitle = title?.trim() || null;
    const t = composePageTitle(currentPageTitle, brand);
    if (t) document.title = t;
    return () => {
      currentPageTitle = null;
      if (brand) document.title = brand;
    };
  }, [title, neutral, brand]);
}

/** Textos legales que toda web de empresa enlaza en su pie (sus páginas iniciales, editables). */
export const LEGAL_FOOTER_LINKS = [
  { label: "Aviso legal", url: "/aviso-legal" },
  { label: "Privacidad", url: "/privacidad" },
  { label: "Cookies", url: "/cookies" },
] as const;

export { RICH_TEXT_CLASS };

/** El contenido ya empieza por su propio título (h1): no se repite el de la página. */
export const startsWithHeading = (html: string) => /^\s*<h1[\s>]/i.test(html);

export function TenantBrand({ theme }: { theme: Theme }) {
  const logoOnly = !!theme.header?.logoOnly && !!theme.logoUrl;
  return (
    <>
      {theme.logoUrl && <img src={theme.logoUrl} alt={theme.brandName ?? ""} className="h-14 w-auto object-contain" />}
      {!logoOnly && (!theme.logoUrl || theme.brandName) && (
        <span className="font-heading font-bold text-lg leading-none text-primary">{theme.brandName}</span>
      )}
    </>
  );
}

export function PoweredBy({ theme, className = "text-white/30 hover:text-white/60", label }: { theme: Theme; className?: string; label?: string }) {
  if (!theme.poweredBy) return null;
  return (
    <a
      href={theme.poweredBy.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`${className} text-[11px] transition-colors`}
    >
      {label ?? theme.poweredBy.label}
    </a>
  );
}

/** Estilos del pie (Studio › Cabecera y pie): oscuro (de serie), claro o con el color de la marca. */
const FOOTER_STYLE = {
  dark: { root: "bg-lago-dark text-white", soft: "text-white/70", softer: "text-white/60", faint: "text-white/60", hover: "hover:text-white", border: "border-white/10", social: "border-white/35 bg-white/10 text-white hover:bg-white/20 hover:border-white/70", powered: "text-white/55 hover:text-white" },
  light: { root: "bg-muted text-foreground", soft: "text-foreground/80", softer: "text-muted-foreground", faint: "text-muted-foreground", hover: "hover:text-foreground", border: "border-border", social: "border-foreground/35 bg-foreground/5 text-foreground hover:bg-foreground/10 hover:border-foreground/70", powered: "text-muted-foreground hover:text-foreground" },
  brand: { root: "bg-primary text-primary-foreground", soft: "text-primary-foreground/85", softer: "text-primary-foreground/75", faint: "text-primary-foreground/60", hover: "hover:text-primary-foreground", border: "border-primary-foreground/20", social: "border-primary-foreground/45 bg-primary-foreground/10 text-primary-foreground hover:bg-primary-foreground/20 hover:border-primary-foreground", powered: "text-primary-foreground/50 hover:text-primary-foreground/80" },
} as const;

/** ES-044: el pie de serie, o acompañado/sustituido por un pie compuesto con contenedores (bloque global publicado). */
export function TenantFooter({ theme }: { theme: Theme }) {
  const [location] = useLocation();
  const cfg = theme.neutralSite ? chromeForPath(theme.siteUi?.chrome, location)?.footer?.compose : undefined;
  const blocks = cfg ? theme.chromeBlocks?.[cfg.globalKey] : undefined;
  if (!cfg || !blocks?.length) return <TenantFooterStd theme={theme} />;
  const composed = <div data-hf="composed" className="container"><ComposedBlocks blocks={blocks} /></div>;
  if (cfg.mode === "replace") return <footer data-hf="footer">{composed}</footer>;
  return cfg.mode === "above" ? <>{composed}<TenantFooterStd theme={theme} /></> : <><TenantFooterStd theme={theme} />{composed}</>;
}

function TenantFooterStd({ theme }: { theme: Theme }) {
  const c = theme.contact;
  const f = theme.footer ?? { style: "dark" as const, text: null, showContact: true, showPhone: true, social: [] };
  const st = FOOTER_STYLE[f.style] ?? FOOTER_STYLE.dark;
  const showContact = f.showContact && !!(c.phone || c.email);
  // El servidor ya quita los enlaces a páginas en borrador
  const { prefix: footerLocale, locale } = useSiteLocale();
  const ui = siteUiText(locale);
  const menu = trpc.public.getMenuItems.useQuery({ zone: "footer", ...(footerLocale ? { locale: footerLocale } : {}) }, { staleTime: 5 * 60_000, retry: false });
  const preview = useChromePreview();
  // Texto del pie en el idioma de la página: en otro idioma, solo su traducción validada (nunca el de otro idioma)
  const footerText = trpc.public.getFooterText.useQuery({ ...(footerLocale ? { locale: footerLocale } : {}) }, { staleTime: 5 * 60_000, retry: false });
  const tagline = preview ? preview.footerText : footerText.data ? footerText.data.text : null;
  const all = (preview?.footer ?? menu.data ?? []) as unknown as FooterMenuItem[];
  const { columns, bottom } = footerLayout(all);
  type FooterLink = { id: number; label: string; url: string; target?: string | null };
  const footerLinks = bottom as unknown as FooterLink[];
  // Textos legales siempre en el pie (si la empresa ya los enlaza en su menú de pie, no se repiten)
  const own = new Set(footerLinks.map((l) => pageSlugOfUrl(l.url)).filter(Boolean));
  const ownLegal = new Set(footerLinks.map((l) => legalKindOfUrl(l.url)).filter(Boolean));
  // Solo con el menú ya cargado: mientras carga se veían los de serie (que en una web en otro idioma no existen)
  const legalLinks = preview || menu.isFetched ? LEGAL_FOOTER_LINKS.filter((l) => !own.has(pageSlugOfUrl(l.url)) && !ownLegal.has(legalKindOfUrl(l.url))) : [];
  const social = f.social ?? [];
  const payments = f.payments ?? [];
  const structured = columns.length > 0 || social.length > 0;
  const poweredLabel = theme.poweredBy ? ui.poweredBy : undefined;
  // Pie editorial (acabado «Editorial» y pie oscuro): navegación prioritaria = las tres primeras del menú y el contacto
  const editorial = theme.finish === "editorial" && f.style === "dark";
  const headerMenu = trpc.public.getMenuItems.useQuery({ zone: "header", ...(footerLocale ? { locale: footerLocale } : {}) }, { staleTime: 5 * 60_000, retry: false, enabled: editorial });
  const roots = ((preview?.header ?? headerMenu.data ?? []) as unknown as Array<{ id: number; label: string; url: string | null; parentId: number | null; isActive?: boolean; sortOrder: number }>)
    .filter((m) => !m.parentId && m.isActive !== false && !!m.url)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const contactItem = roots.find((m) => isContactUrl(m.url as string));
  const priority = [...roots.filter((m) => m !== contactItem).slice(0, 3), ...(contactItem ? [contactItem] : [])];

  const linkEl = (l: FooterLink) =>
    /^(https?:|mailto:|tel:)/i.test(l.url) ? (
      <a key={l.id} data-menu-item={l.id} href={l.url} target={l.target ?? "_self"} rel="noopener noreferrer" className={st.hover}>
        {l.label}
      </a>
    ) : (
      <Link key={l.id} href={l.url}>
        <span data-menu-item={l.id} className={`cursor-pointer ${st.hover}`}>{l.label}</span>
      </Link>
    );

  // Con tres columnas en el menú de pie: marca + tres columnas (con la franja legal debajo)
  if (editorial && columns.length === 3) {
    const legal = "inline-flex min-h-11 items-center text-xs text-white/70 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-current rounded-sm";
    return (
      <EditorialColumnsFooter
        brandName={theme.brandName ?? ""}
        logoSrc={theme.header?.logoLight ?? theme.logoUrl ?? null}
        homeHref={footerLocale ? `/${footerLocale}` : "/"}
        tagline={tagline}
        accentColor={theme.accentColor}
        columns={columns}
        email={showContact ? c.email ?? null : null}
        whatsappUrl={whatsappTarget(theme, locale)?.url ?? null}
        social={social}
        payments={<PaymentBadges methods={payments} label={ui.footerPaymentsLabel} className="mt-4 text-white" />}
        text={{ whatsapp: ui.footerWhatsapp, newTab: ui.footerNewTab, socialLabel: ui.footerSocialLabel, legalLabel: ui.footerLegalLabel }}
        renderLink={(l, className) =>
          /^(https?:|mailto:|tel:)/i.test(l.url ?? "") ? (
            <a data-menu-item={l.id} href={l.url as string} target={l.target ?? "_self"} rel="noopener noreferrer" className={className}>{l.label}</a>
          ) : (
            <Link href={l.url as string} className={className} data-menu-item={l.id}>{l.label}</Link>
          )
        }
        legal={
          <>
            {footerLinks.map((l) =>
              /^(https?:|mailto:|tel:)/i.test(l.url) ? (
                <a key={l.id} data-menu-item={l.id} href={l.url} target={l.target ?? "_self"} rel="noopener noreferrer" className={legal}>{l.label}</a>
              ) : (
                <Link key={l.id} href={l.url} className={legal} data-menu-item={l.id}>{l.label}</Link>
              ),
            )}
            {legalLinks.map((l) => <Link key={l.url} href={l.url} className={legal}>{l.label}</Link>)}
            <CookieSettingsButton className={legal} />
          </>
        }
        poweredBy={<PoweredBy theme={theme} className="inline-flex min-h-11 items-center text-white/55 hover:text-white" label={poweredLabel} />}
      />
    );
  }

  if (editorial) {
    const wa = c.whatsapp ? `https://wa.me/${c.whatsapp}` : null;
    const small = "inline-flex min-h-11 items-center text-xs text-white/70 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-current rounded-sm";
    const logoSrc = theme.header?.logoLight ?? theme.logoUrl;
    return (
      <footer className="bg-[#132235] text-white" data-footer="editorial" data-hf="footer">
        <div className="container flex items-center justify-between gap-6 py-4 md:py-7">
          {logoSrc ? <img src={logoSrc} alt={theme.brandName ?? ""} className="h-14 w-auto object-contain md:h-16" /> : <p className="font-heading text-xl font-bold">{theme.brandName}</p>}
          <nav aria-label={ui.footerLinksLabel}>
            <ul className="flex flex-wrap items-center gap-x-8 gap-y-1 text-sm">
              {priority.map((m) => (
                // En el móvil, en la primera fila solo el contacto: el resto está en el menú
                <li key={m.id} className={m === contactItem ? undefined : "max-md:hidden"}>
                  <Link href={m.url as string} className="inline-flex min-h-11 items-center text-white/90 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-current rounded-sm">{m.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        {social.length > 0 && (
          <div className="border-t border-white/10">
            <div className="container flex flex-col gap-3 py-5 md:flex-row md:items-center md:gap-8" data-testid="pie-redes">
              <h2 className="font-heading text-lg font-semibold text-white">{ui.footerFollowTitle}</h2>
              <ul data-hf="social" aria-label={ui.footerSocialLabel} className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
                {social.map((s) => (
                  <li key={s.network}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 w-full items-center gap-2 rounded-full border border-white/40 bg-white/10 px-4 text-sm font-semibold text-white hover:bg-white hover:text-[#132235] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                      <SocialIcon network={s.network} />
                      {SOCIAL_LABELS[s.network]}<span className="sr-only"> ({ui.footerNewTab})</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {payments.length > 0 && (
          <div className="border-t border-white/10">
            <div className="container py-4"><PaymentBadges methods={payments} label={ui.footerPaymentsLabel} className="text-white" /></div>
          </div>
        )}
        {/* Segundo nivel compacto: contacto y legales. El margen inferior deja libre el botón flotante en el móvil */}
        <div className="border-t border-white/10">
          <div className="container flex flex-col gap-1 pb-20 pt-3 md:flex-row md:flex-wrap md:items-center md:justify-between md:pb-3 md:pr-20">
            <ul className="flex flex-wrap items-center gap-x-5">
              {showContact && c.email && <li><a href={`mailto:${c.email}`} className={small}>{c.email}</a></li>}
              {showContact && c.phone && f.showPhone !== false && <li><a href={`tel:${c.phone.replace(/[^+\d]/g, "")}`} className={small}>{c.phone}</a></li>}
              {wa && <li><a href={wa} target="_blank" rel="noopener noreferrer" className={small}>{ui.footerWhatsapp}<span className="sr-only"> ({ui.footerNewTab})</span></a></li>}
            </ul>
            <nav aria-label={ui.footerLegalLabel} className="flex flex-wrap items-center gap-x-5">
              {footerLinks.map((l) => <span key={l.id} className={small}>{linkEl(l)}</span>)}
              {legalLinks.map((l) => <Link key={l.url} href={l.url} className={small}>{l.label}</Link>)}
              <CookieSettingsButton className={small} />
              <span className="text-xs text-white/40">© {new Date().getFullYear()} {theme.brandName}</span>
              <PoweredBy theme={theme} className="text-xs text-white/40" label={poweredLabel} />
            </nav>
          </div>
        </div>
      </footer>
    );
  }

  if (!structured) {
    return (
      <footer className={st.root} data-hf="footer">
        <div data-hf="cols" className="container py-10 grid gap-6 md:grid-cols-3">
          <div>
            <p className="font-heading font-bold text-lg">{theme.brandName}</p>
            {f.showContact && c.address && <p className={`${st.softer} text-sm mt-2`}>{c.address}</p>}
            {tagline && <p className={`${st.softer} text-sm mt-2 max-w-sm`}>{tagline}</p>}
          </div>
          <div className={`text-sm ${st.soft} space-y-1`}>
            {showContact && c.phone && <p>{c.phone}</p>}
            {showContact && c.email && <p>{c.email}</p>}
          </div>
          <nav aria-label={ui.footerLinksLabel} className={`text-sm ${st.softer} flex flex-col items-start gap-1`}>
            {footerLinks.map((l) => linkEl(l))}
            {legalLinks.map((l) => (
              <Link key={l.url} href={l.url}>
                <span className={`cursor-pointer ${st.hover}`}>{l.label}</span>
              </Link>
            ))}
          </nav>
        </div>
        <div className={`border-t ${st.border}`}>
          <div className="container py-4 flex flex-col md:flex-row items-center justify-between gap-2">
            <p className={`${st.faint} text-xs`}>
              © {new Date().getFullYear()} {theme.brandName}
            </p>
            <CookieSettingsButton className={`text-xs ${st.hover}`} />
            <PoweredBy theme={theme} className={st.powered} label={poweredLabel} />
          </div>
        </div>
      </footer>
    );
  }

  // Pie con columnas y redes (se activa cuando la empresa define columnas en su menú de pie o redes sociales)
  const accent = theme.accentColor && /^#[0-9a-fA-F]{6}$/.test(theme.accentColor) ? theme.accentColor : null;
  const dark = (theme.appearance ? footerIsDark(theme.appearance) : null) ?? f.style === "dark";
  const logo = (dark ? theme.header?.logoLight : null) ?? theme.logoUrl;
  const headingStyle = accent ? { color: accent } : undefined;
  const ring = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current rounded-sm";
  const wa = c.whatsapp ? `https://wa.me/${c.whatsapp}` : null;
  const headingCls = "font-heading text-sm font-semibold uppercase tracking-[0.14em] mb-4";
  return (
    <footer data-hf="footer" className={`${st.root} border-t`} style={accent ? { borderTopColor: `${accent}55` } : undefined}>
      <div className="container py-12">
        <div data-hf="cols" className="grid gap-10" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(13.5rem, 1fr))" }}>
          <div>
            {logo ? <img src={logo} alt={theme.brandName ?? ""} className="h-16 w-auto object-contain" /> : <p className="font-heading font-bold text-xl">{theme.brandName}</p>}
            {tagline && <p className={`${st.softer} text-sm mt-4 max-w-xs leading-relaxed`}>{tagline}</p>}
          </div>
          {columns.map((col) => (
            <nav key={col.id} aria-labelledby={`footer-col-${col.id}`}>
              <h2 id={`footer-col-${col.id}`} className={headingCls} style={headingStyle}>{col.title}</h2>
              <ul className={`space-y-2.5 text-sm ${st.soft}`}>
                {col.links.map((l) => (
                  <li key={l.id} className="py-0.5">{linkEl(l as unknown as FooterLink)}</li>
                ))}
              </ul>
            </nav>
          ))}
          {(showContact || wa || (f.showContact && c.address)) && (
            <div>
              <h2 className={headingCls} style={headingStyle}>{ui.footerContactTitle}</h2>
              <ul className={`space-y-2.5 text-sm ${st.soft}`}>
                {showContact && c.email && <li><a href={`mailto:${c.email}`} className={`${st.hover} ${ring} break-all`}>{c.email}</a></li>}
                {showContact && c.phone && f.showPhone !== false && <li><a href={`tel:${c.phone.replace(/[^+\d]/g, "")}`} className={`${st.hover} ${ring}`}>{c.phone}</a></li>}
                {wa && (
                  <li>
                    <a href={wa} target="_blank" rel="noopener noreferrer" className={`${st.hover} ${ring}`}>
                      {ui.footerWhatsapp} +{c.whatsapp}
                      <span className="sr-only"> ({ui.footerNewTab})</span>
                    </a>
                  </li>
                )}
                {f.showContact && c.address && <li className={st.softer}>{c.address}</li>}
              </ul>
            </div>
          )}
        </div>
        {social.length > 0 && (
          <ul data-hf="social" aria-label={ui.footerSocialLabel} className="mt-10 flex flex-wrap items-center gap-3">
            {social.map((s) => (
              <li key={s.network}>
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${SOCIAL_LABELS[s.network]} (${ui.footerNewTab})`}
                  className={`inline-flex h-11 w-11 items-center justify-center rounded-full border ${st.social} transition-colors ${ring}`}
                >
                  <SocialIcon network={s.network} />
                </a>
              </li>
            ))}
          </ul>
        )}
        <PaymentBadges methods={payments} label={ui.footerPaymentsLabel} className="mt-6" />
      </div>
      <div data-hf="bottom" className={`border-t ${st.border}`}>
        <div className="container py-4 flex flex-col md:flex-row items-center justify-between gap-3">
          <p className={`${st.faint} text-xs`}>© {new Date().getFullYear()} {theme.brandName}</p>
          <CookieSettingsButton className={`text-xs ${st.softer} ${st.hover} ${ring}`} />
          {(footerLinks.length > 0 || legalLinks.length > 0) && (
            <nav aria-label={ui.footerLegalLabel} className={`flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-xs ${st.softer}`}>
              {footerLinks.map((l) => linkEl(l))}
              {legalLinks.map((l) => (
                <Link key={l.url} href={l.url}>
                  <span className={`cursor-pointer ${st.hover}`}>{l.label}</span>
                </Link>
              ))}
            </nav>
          )}
          <PoweredBy theme={theme} className={st.powered} label={poweredLabel} />
        </div>
      </div>
    </footer>
  );
}

function Spinner() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

/** Descripción para buscadores de la página que se está viendo (la de la empresa, si la ha escrito). */
export function useMetaDescription(text: string | null | undefined) {
  useEffect(() => {
    const value = text?.trim();
    if (!value) return;
    let tag = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const created = !tag;
    if (!tag) {
      tag = document.createElement("meta");
      tag.name = "description";
      document.head.appendChild(tag);
    }
    const prev = tag.content;
    tag.content = value;
    return () => {
      if (created) tag?.remove();
      else if (tag) tag.content = prev;
    };
  }, [text]);
}

export function TenantPage({ slug, locale }: { slug: string; locale?: string }) {
  const q = trpc.public.getTenantPage.useQuery({ slug, ...(locale ? { locale } : {}) }, { retry: false });
  const redirectTo = q.data && "redirectTo" in q.data ? q.data.redirectTo : undefined;
  const data = q.data && !redirectTo ? q.data : null;
  const i18n = data && "i18n" in data ? data.i18n : null;
  usePageTitle(slug === HOME_PAGE_SLUG ? null : data?.metaTitle || data?.title);
  useMetaDescription(data?.metaDescription);
  // Idioma real del contenido mostrado (en el respaldo es el principal, no el de la URL); el de la URL lo fija SiteDocumentLang
  useContentDocumentLang(i18n?.htmlLang);
  const blocksReady = PageBlocksView.useReady(!!data?.blocks);
  if (q.isLoading || !blocksReady) {
    return (
      <PublicLayout loading>
        <Spinner />
      </PublicLayout>
    );
  }
  if (redirectTo) return <Redirect href={redirectTo} replace />;
  if (!data) return <NotFound />;
  const cookiePolicy = legalKindOfUrl(`/${slug}`) === "cookies";
  // Página hecha con el constructor: sus bloques (el mismo componente que la vista previa del panel)
  if (data.blocks) {
    return (
      <PublicLayout>
        {i18n?.fallback && (
          <p role="note" lang="es" className="container py-2 text-sm text-muted-foreground">
            Esta página todavía no está traducida a este idioma. Se muestra la versión original.
          </p>
        )}
        {slug !== HOME_PAGE_SLUG && <PageBreadcrumbs slug={slug} locale={locale} />}
        <BlockStatesProvider value={(data as { blockStates?: unknown }).blockStates}>
          <PageBlocksView blocks={data.blocks} pageTitle={data.title} />
        </BlockStatesProvider>
        {cookiePolicy && <p className="container pb-10"><CookieSettingsButton /></p>}
      </PublicLayout>
    );
  }
  return (
    <PublicLayout>
      {slug !== HOME_PAGE_SLUG && <PageBreadcrumbs slug={slug} locale={locale} />}
      <article className={`container py-10 md:py-14 max-w-3xl ${RICH_TEXT_CLASS}`}>
        {!startsWithHeading(data.html) && <h1>{data.title}</h1>}
        {/* HTML saneado en servidor con lista blanca (server/_core/htmlSanitize.ts) */}
        <div dangerouslySetInnerHTML={{ __html: data.html }} />
        {cookiePolicy && <p><CookieSettingsButton /></p>}
      </article>
    </PublicLayout>
  );
}

/**
 * "/" : en multiempresa, la página «inicio» del tenant; si aún no la ha publicado (toda empresa recién dada de
 * alta), su inicio de sesión en lugar de un 404. Sin web neutra, la home actual. Lógica en lib/homeRoute.ts. Con `Tenant`,
 * la portada genérica de la empresa (su carrusel, su texto y sus destacados).
 */
export function HomeGate({ Fallback, Tenant }: { Fallback: ComponentType; Tenant?: ComponentType }) {
  const { theme, isLoading } = useTenantTheme();
  const neutralSite = !!theme?.neutralSite;
  const page = trpc.public.getTenantPage.useQuery({ slug: HOME_PAGE_SLUG }, { retry: false, enabled: neutralSite });
  const view = resolveHome({ themeLoading: isLoading, neutralSite, pageLoading: neutralSite && page.isLoading, hasPage: !!page.data });
  if (view.kind === "loading") return <Spinner />;
  if (view.kind === "redirect") return <Redirect to={view.to} replace />;
  if (view.kind === "page") return Tenant ? <Tenant /> : <TenantPage slug={HOME_PAGE_SLUG} />;
  return <Fallback />;
}

/**
 * Páginas propias de la instalación original (textos legales y de marketing escritos a mano). En la web neutra de cada
 * empresa NUNCA se sirven: se muestra la página equivalente de la propia empresa (su CMS, `slug`) o «no encontrada».
 * Así ninguna empresa publica el aviso legal, la privacidad o las condiciones de otra. Con `Tenant`, la versión
 * genérica de la funcionalidad, alimentada solo con los datos de la propia empresa.
 */
export function SingleOnlyPage({ Single, slug, Tenant }: { Single: ComponentType; slug: string; Tenant?: ComponentType }) {
  const { theme, isLoading } = useTenantTheme();
  if (isLoading) return <Spinner />;
  if (theme?.neutralSite) return Tenant ? <Tenant /> : <TenantPage slug={slug} />;
  return <Single />;
}

/**
 * Sección de la web con una versión genérica (p. ej. «/contacto» y su formulario): si la empresa ha publicado su propia
 * página con esa dirección (hecha con el constructor), se muestra la suya; si no, la genérica.
 */
export function PageOrDefault({ slug, Default }: { slug: string; Default: ComponentType }) {
  const { theme, isLoading } = useTenantTheme();
  const neutral = !!theme?.neutralSite;
  const page = trpc.public.getTenantPage.useQuery({ slug }, { retry: false, enabled: neutral });
  if (isLoading || (neutral && page.isLoading)) return <Spinner />;
  if (neutral && page.data) return <TenantPage slug={slug} />;
  return <Default />;
}

/** "/:slug" tras todas las rutas conocidas: páginas del tenant; en single, 404 como siempre. */
export function SlugGate({ slug }: { slug: string }) {
  const { theme, isLoading } = useTenantTheme();
  const site = useSiteLocale();
  // Solo se espera a conocer los idiomas si la dirección podría ser un código de idioma (de, en, pt-br…): el resto
  // de las empresas y páginas no pagan ningún spinner extra
  const maybeLocale = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/.test(slug);
  if (isLoading || (maybeLocale && theme?.neutralSite && site.isLoading)) return <Spinner />;
  // «/de»: portada del idioma (solo un idioma adicional validado de la empresa; si no, es una página más, como siempre)
  if (theme?.neutralSite && site.multilingual && slug !== site.defaultLocale && site.locales.includes(slug)) return <TenantPage slug={HOME_PAGE_SLUG} locale={slug} />;
  if (theme?.neutralSite) return <TenantPage slug={slug} />;
  return <NotFound />;
}

/**
 * "/:prefijo/:slug" tras todas las rutas conocidas: ficha PUBLICADA de una colección de Studio (CAP-03) de la empresa. Si no hay
 * ficha con esa dirección, es lo que fue siempre: la página de un idioma adicional (E-1) o «no encontrada».
 */
export function CollectionEntryGate({ prefix, slug }: { prefix: string; slug: string }) {
  const { theme, isLoading } = useTenantTheme();
  const valid = /^[a-z0-9-]{1,40}$/.test(prefix) && /^[a-z0-9-]{1,80}$/.test(slug);
  const q = trpc.studioCollections.publicEntry.useQuery({ prefix, slug }, { enabled: valid && !!theme?.neutralSite, retry: false, staleTime: 15_000 });
  const data = q.data ?? null;
  usePageTitle(data?.seo.title ?? null);
  useMetaDescription(data?.seo.description);
  const blocksReady = PageBlocksView.useReady(!!data);
  if (isLoading || (valid && theme?.neutralSite && q.isLoading) || !blocksReady) return <Spinner />;
  if (!data) return <LocaleSlugGate locale={prefix} slug={slug} />;
  return (
    <PublicLayout>
      <BlockStatesProvider value={(data as { blockStates?: unknown }).blockStates}>
        <PageBlocksView blocks={data.blocks as never} pageTitle={data.title} />
      </BlockStatesProvider>
    </PublicLayout>
  );
}

/** "/:locale/:slug": página de un idioma adicional (E-1). Sin ese idioma validado, «no encontrada» como siempre. */
export function LocaleSlugGate({ locale, slug }: { locale: string; slug: string }) {
  const { theme, isLoading } = useTenantTheme();
  const site = useSiteLocale();
  if (isLoading || site.isLoading) return <Spinner />;
  if (theme?.neutralSite && site.multilingual && locale !== site.defaultLocale && site.locales.includes(locale)) return <TenantPage slug={slug} locale={locale} />;
  // ES-023: no es un idioma ni una ficha: puede ser una página con niveles (/servicios/consultoria)
  if (theme?.neutralSite && /^[a-z0-9-]{1,64}$/.test(locale) && /^[a-z0-9-]{1,64}$/.test(slug)) return <TenantPage slug={`${locale}/${slug}`} />;
  return <NotFound />;
}

/** "/:a/:b/:c": /idioma/pagina/subpagina (página con niveles en un idioma adicional) o /pagina/subpagina/sub-subpagina. */
export function DeepPageGate({ a, b, c, d }: { a: string; b: string; c: string; d?: string }) {
  const { theme, isLoading } = useTenantTheme();
  const site = useSiteLocale();
  if (isLoading || site.isLoading) return <Spinner />;
  if (!theme?.neutralSite) return <NotFound />;
  if (site.multilingual && a !== site.defaultLocale && site.locales.includes(a)) return <TenantPage slug={d ? `${b}/${c}/${d}` : `${b}/${c}`} locale={a} />;
  if (d) return <NotFound />; // cuatro tramos solo existen como idioma + tres niveles
  return <TenantPage slug={`${a}/${b}/${c}`} />;
}

/**
 * "/:locale/tienda/:slug": ficha de producto en un idioma adicional (una sola identidad de producto; el slug puede ser el
 * traducido). Solo en la tienda de una pyme y con ese idioma validado; si no, «no encontrada» como siempre.
 */
export function LocaleBlogGate({ locale, Page, tail }: { locale: string; Page: ComponentType; tail?: string }) {
  const { theme, isLoading } = useTenantTheme();
  const site = useSiteLocale();
  if (isLoading || site.isLoading) return <Spinner />;
  // «/:locale/blog[/:slug]»: web multidioma e idioma adicional público; el servidor decide si el blog está contratado
  if (site.multilingual && locale !== site.defaultLocale && site.locales.includes(locale)) return <Page />;
  // ES-023: si el primer tramo no es un idioma, `x/blog` es una página con niveles (colisión solo con idiomas reales)
  return <NestedPageOrNotFound neutral={!!theme?.neutralSite} path={`${locale}/blog${tail ? `/${tail}` : ""}`} />;
}

/** Una dirección con niveles que las rutas con idioma no reclaman: la página de la empresa o «no encontrada». */
function NestedPageOrNotFound({ neutral, path }: { neutral: boolean; path: string }) {
  if (neutral && isPagePath(path)) return <TenantPage slug={path} />;
  return <NotFound />;
}

export function LocaleProductGate({ locale, Product, tail }: { locale: string; Product: ComponentType; tail?: string }) {
  const { theme, isLoading } = useTenantTheme();
  const site = useSiteLocale();
  const { storefront, isLoading: shopLoading } = useStorefront();
  if (isLoading || site.isLoading || shopLoading) return <Spinner />;
  if (theme?.neutralSite && storefront?.kind === "generic" && site.multilingual && locale !== site.defaultLocale && site.locales.includes(locale)) return <Product />;
  return <NestedPageOrNotFound neutral={!!theme?.neutralSite} path={`${locale}/tienda${tail ? `/${tail}` : ""}`} />;
}

/**
 * Secciones públicas que dependen de lo contratado (tienda, presupuesto, cupones, Lego Packs): sin ellas, «no
 * encontrada» o la sección equivalente (shared/publicSite.ts). En la instalación de una sola empresa, como siempre.
 */
export function SiteRouteGate({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { isLoading } = useTenantTheme();
  const { features, isLoading: siteLoading } = usePublicSite();
  if (isLoading || siteLoading) return <Spinner />;
  // Sin respuesta, se muestra la página: el servidor sigue comprobando cada operación. En la instalación propia,
  // todo existe (y /tienda lleva a su catálogo de siempre).
  if (!features) return <>{children}</>;
  const access = publicRouteAccess(location, features);
  if (access.kind === "notFound") return <NotFound />;
  if (access.kind === "redirect") return <Redirect to={access.to} replace />;
  return <>{children}</>;
}
