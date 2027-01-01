import { useState, useEffect, useRef, useCallback, useId } from "react";
import { Link, useLocation } from "wouter";
import { isContactUrl } from "@shared/tenantNav";
import { isRouteActive, isToggleOnly, nextMenuIndex, ownMenuUrl } from "@/lib/navMenu";
import { Menu, X, ChevronDown, Phone, Sun, Moon } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { PublicNavPending } from "@/components/PublicChromePending";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { trpc } from "@/lib/trpc";
import { usePublicPhone } from "@/hooks/usePublicPhone";
import CartIcon from "@/components/CartIcon";
import CartDrawer from "@/components/CartDrawer";
import { trackPhoneClick } from "@/lib/ga4";
import { useHeaderCtaText } from "@/lib/useHeaderCtaText";
import { TenantBrand, useTenantTheme } from "@/components/TenantTheme";
import { useChromePreview } from "@/lib/chromePreview";
import { usePublicSite } from "@/hooks/usePublicSite";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { teamPreviewLocale } from "@/lib/teamPreviewLocale";
import { useSiteAppearanceState } from "@/lib/useSiteAppearance";
import { useHeaderFit } from "@/lib/useHeaderFit";
import { SocialIcon } from "@/components/site/SocialIcon";
import { SOCIAL_LABELS } from "@shared/footer";
import { isDarkColor } from "@shared/siteAppearance";
import { siteUiText } from "@shared/siteUiText";
import HeaderExtras from "@/components/site/HeaderExtras";
import { useForcedMobile, useHeaderAdv, useHeaderBehavior } from "@/lib/useHeaderAdvanced";
import { ChromeLabel, ComposedBlocks } from "@/components/site/ChromeIcon";
import { chromeIconFor, megaFor } from "@shared/studio/chromeAdvanced";

// Fallback estático por si la BD no responde aún
const FALLBACK_NAV = [
  {
    label: "Experiencias", href: "/experiencias",
    children: [
      { label: "Blob Jump", href: "/experiencias/blob-jump" },
      { label: "Banana Ski & Donuts", href: "/experiencias/banana-ski-donuts" },
      { label: "Cableski & Wakeboard", href: "/experiencias/cableski-wakeboard" },
      { label: "Canoas & Kayaks", href: "/experiencias/canoas-kayaks" },
      { label: "Paddle Surf", href: "/experiencias/paddle-surf" },
      { label: "Hidropedales & Hidrobicis", href: "/experiencias/hidropedales" },
      { label: "Aventura Hinchable", href: "/experiencias/aventura-hinchable" },
    ],
  },
  {
    label: "Lego Packs", href: "/lego-packs",
    children: [
      { label: "Lego Packs de Día", href: "/lego-packs/dia" },
      { label: "Lego Packs Escolares", href: "/lego-packs/escolar" },
      { label: "Lego Packs Empresas", href: "/lego-packs/empresa" },
      { label: "Hotel + Actividades", href: "/lego-packs/estancia" },
    ],
  },
  { label: "Hotel", href: "/hotel" },
  { label: "SPA", href: "/spa" },
  {
    label: "Restaurantes", href: "/restaurantes",
    children: [
      { label: "El Galeón", href: "/restaurantes/el-galeon" },
      { label: "La Cabaña del Lago", href: "/restaurantes/la-cabana-del-lago" },
      { label: "Nassau Bar & Music", href: "/restaurantes/nassau-bar" },
    ],
  },
  { label: "Galería", href: "/galeria" },
  { label: "Ubicación", href: "/ubicaciones" },
];

interface NavItem {
  label: string;
  href: string;
  target?: string;
  children?: { label: string; href: string; target?: string }[];
}

// Detecta URLs externas/absolutas: el router de Wouter solo entiende rutas
// internas del SPA, así que estas deben abrirse con un <a href> real.
const isExternalUrl = (href: string) =>
  /^(https?:)?\/\//i.test(href) || /^(mailto:|tel:)/i.test(href);

// ── Dropdown con zona de tolerancia hover ─────────────────────────────────
interface DropdownItem { label: string; href: string; target?: string }
interface NavDropdownProps {
  label: string;
  href: string;
  target?: string;
  children: DropdownItem[];
  isActive: boolean;
}

function NavDropdown({ label, href, target, children, isActive }: NavDropdownProps) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [location, setLocation] = useLocation();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const openedByHover = useRef(false);
  const focusOnOpen = useRef<"first" | "last" | null>(null);
  // Sin URL propia: el nombre solo despliega o cierra las opciones; nunca navega a "/"
  const toggleOnly = isToggleOnly(href, true);
  const menuId = useId();
  // ES-044: submenús que solo se abren con clic (Studio › Cabecera y pie › Navegación avanzada); sin ajustes, como siempre
  const adv = useHeaderAdv();
  const clickOnly = adv?.submenu?.open === "click";
  const { theme: navTheme } = useTenantTheme();
  // ES-044: megamenú con contenido libre (bloques de un global publicado) en lugar de la lista de enlaces
  const mega = megaFor(adv, href);
  const megaBlocks = mega ? navTheme?.chromeBlocks?.[mega.globalKey] : undefined;
  const closeDelay = adv?.submenu?.closeDelay ?? 420;

  const cancelClose = useCallback(() => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  }, []);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpen(false), closeDelay);
  }, [cancelClose, closeDelay]);

  useEffect(() => { setOpen(false); }, [location]);
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

  const navigate = (to: string) => {
    setOpen(false);
    setLocation(to);
  };

  const items = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[data-nav-item]") ?? []);

  // Tras abrir con teclado, el foco pasa a la opción pedida (cuando ya no están inertes)
  useEffect(() => {
    if (!open || !focusOnOpen.current) return;
    const which = focusOnOpen.current;
    focusOnOpen.current = null;
    const list = items();
    (which === "last" ? list[list.length - 1] : list[0])?.focus();
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      if (!open) return;
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const list = items();
    const idx = list.findIndex((el) => el === document.activeElement);
    if (!open) {
      focusOnOpen.current = e.key === "ArrowUp" || e.key === "End" ? "last" : "first";
      setOpen(true);
      return;
    }
    list[nextMenuIndex(idx, list.length, e.key)]?.focus();
  };

  // Cierra al salir el foco del grupo con Tab
  const onBlur = (e: React.FocusEvent) => {
    if (!rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
  };

  const triggerCls = cn(
    "flex items-center gap-1 px-3 py-2 rounded-lg font-display text-sm font-medium transition-all duration-200",
    "text-foreground hover:text-primary hover:bg-primary/8",
    isActive && "text-primary font-semibold"
  );
  const chevron = <ChevronDown className={cn("w-3.5 h-3.5 opacity-70 transition-transform duration-200", open && "rotate-180")} />;

  return (
    <div
      ref={rootRef}
      className="relative"
      data-hdr="dropdown"
      data-mega-w={megaBlocks?.length ? mega?.width ?? "item" : undefined}
      onPointerEnter={(e) => { cancelClose(); if (e.pointerType === "mouse" && !clickOnly) { if (!open) openedByHover.current = true; setOpen(true); } }}
      onPointerLeave={scheduleClose}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      {toggleOnly ? (
        <button
          type="button"
          ref={(el) => { triggerRef.current = el; }}
          className={triggerCls}
          aria-expanded={open}
          aria-haspopup="true"
          aria-controls={menuId}
          onClick={() => {
            cancelClose();
            // Un clic justo tras abrir con el ratón (hover) lo deja fijo; el siguiente lo cierra
            if (openedByHover.current && open) { openedByHover.current = false; return; }
            openedByHover.current = false;
            setOpen((v) => !v);
          }}
        >
          <ChromeLabel ic={chromeIconFor(adv, href)} label={label} />
          {chevron}
        </button>
      ) : isExternalUrl(href) ? (
        <a href={href} target={target ?? "_self"} rel={target === "_blank" ? "noreferrer" : undefined}>
          <button className={cn(
            "flex items-center gap-1 px-3 py-2 rounded-lg font-display text-sm font-medium transition-all duration-200",
            "text-foreground hover:text-primary hover:bg-primary/8",
            isActive && "text-primary font-semibold"
          )}>
            <ChromeLabel ic={chromeIconFor(adv, href)} label={label} />
            <ChevronDown className={cn("w-3.5 h-3.5 opacity-70 transition-transform duration-200", open && "rotate-180")} />
          </button>
        </a>
      ) : (
        <Link href={href}>
          <button className={cn(
            "flex items-center gap-1 px-3 py-2 rounded-lg font-display text-sm font-medium transition-all duration-200",
            "text-foreground hover:text-primary hover:bg-primary/8",
            isActive && "text-primary font-semibold"
          )}>
            <ChromeLabel ic={chromeIconFor(adv, href)} label={label} />
            <ChevronDown className={cn("w-3.5 h-3.5 opacity-70 transition-transform duration-200", open && "rotate-180")} />
          </button>
        </Link>
      )}
      {/* Bridge invisible para evitar el gap entre botón y dropdown */}
      {open && <div className="absolute top-full left-0 w-full h-3 z-40" onPointerEnter={cancelClose} />}
      <div
        id={menuId}
        data-hdr="submenu"
        data-mega={megaBlocks?.length ? "" : undefined}
        data-mega-w={megaBlocks?.length ? mega?.width ?? "item" : undefined}
        data-site-surface
        inert={!open || undefined}
        className={cn(
          "absolute top-[calc(100%+0.5rem)] left-0 w-56 bg-white rounded-xl shadow-2xl border border-border/50 py-2 z-50",
          "transition-all duration-200 origin-top",
          open ? "opacity-100 scale-y-100 translate-y-0 pointer-events-auto" : "opacity-0 scale-y-95 -translate-y-1 pointer-events-none"
        )}
        onPointerEnter={cancelClose}
        onPointerLeave={scheduleClose}
      >
        {megaBlocks?.length ? (
          <div data-mega-body onClick={(e) => { if ((e.target as Element).closest("a[href]")) setOpen(false); }}><ComposedBlocks blocks={megaBlocks} /></div>
        ) : (<>
        <div data-site-surface className="absolute -top-1.5 left-5 w-3 h-3 bg-white border-l border-t border-border/50 rotate-45" />
        {children.map((child) =>
          isExternalUrl(child.href) ? (
            <a
              key={child.href}
              href={child.href}
              target={child.target ?? "_self"}
              rel={child.target === "_blank" ? "noreferrer" : undefined}
              data-nav-item
              onClick={() => setOpen(false)}
              className="w-full text-left px-4 py-2.5 text-sm font-display text-foreground hover:bg-primary/8 hover:text-primary cursor-pointer transition-colors border-b border-border/20 last:border-0 block"
            >
              {child.label}
            </a>
          ) : (
            <button
              key={child.href}
              data-nav-item
              onClick={() => navigate(child.href)}
              className="w-full text-left px-4 py-2.5 text-sm font-display text-foreground hover:bg-primary/8 hover:text-primary cursor-pointer transition-colors border-b border-border/20 last:border-0 block"
            >
              {child.label}
            </button>
          )
        )}
        </>)}
      </div>
    </div>
  );
}

export interface HeaderOverlayState { centered: boolean; classic?: boolean; overHero: boolean; scrolled: boolean }

function PublicNavReady({ overlay }: { overlay?: HeaderOverlayState }) {
  const [isOpen, setIsOpen] = useState(false);
  const { publicTheme, togglePublicTheme } = useTheme();
  const [expandedMobile, setExpandedMobile] = useState<string | null>(null);
  const [location, setLocation] = useLocation();
  // ES-044: cabecera avanzada (null = sin ajustes: nada cambia)
  const adv = useHeaderAdv();
  const headerRef = useRef<HTMLElement>(null);
  const panelId = useId();
  const forcedMobile = useForcedMobile(adv);
  useHeaderBehavior(headerRef, adv, isOpen);
  // ES-044: cabecera compuesta con contenedores (bloque global publicado) y megamenús
  const composeCfg = adv?.compose;
  const featuredUrl = adv?.featured?.url;
  const featuredAttr = (href: string) => (featuredUrl && href === featuredUrl ? "true" : undefined);

  const { phone, phoneTel } = usePublicPhone();
  const { theme: tenantTheme } = useTenantTheme();
  const composedBlocks = composeCfg ? tenantTheme?.chromeBlocks?.[composeCfg.globalKey] : undefined;
  const composed = composeCfg && composedBlocks?.length ? <div className="container" data-hdr="composed"><ComposedBlocks blocks={composedBlocks} /></div> : null;
  const replaceStd = !!composed && composeCfg?.mode === "replace";
  // Iconos propios de enlaces y acciones, y megamenús (solo con ajustes avanzados)
  const labelOf = (href: string, label: string) => <ChromeLabel ic={chromeIconFor(adv, href)} label={label} />;
  const actIcon = (key: string, label: string) => <ChromeLabel ic={chromeIconFor(adv, `action:${key}`)} label={label} />;
  const megaBlocksOf = (href: string) => { const m = megaFor(adv, href); return m ? tenantTheme?.chromeBlocks?.[m.globalKey] : undefined; };
  const isMegaItem = (href: string) => !!megaFor(adv, href) && !!tenantTheme?.chromeBlocks?.[megaFor(adv, href)!.globalKey]?.length;
  // Web de una empresa: solo las secciones que tiene contratadas (nada mientras se sabe); la instalación propia, todas
  const { features: site, text: siteText } = usePublicSite();
  const showCoupon = !!site?.coupons;
  // Botón destacado de la cabecera (web de una empresa): el de serie (presupuesto, si está contratado), uno propio o ninguno
  const headerCta = tenantTheme?.neutralSite ? tenantTheme.header : null;
  const customCta = headerCta?.cta === "custom" && headerCta.ctaLabel && headerCta.ctaUrl ? { label: headerCta.ctaLabel, href: headerCta.ctaUrl } : null;
  const showQuote = !!site?.quotes && headerCta?.cta !== "none" && !customCta;
  // Carrito: con la tienda contratada, salvo que la web lo oculte (Studio › Cabecera y pie; p. ej. solo por solicitud)
  const showCart = !!site?.store && headerCta?.showCart !== false;
  // Cabecera centrada (Studio › Cabecera y pie): logo al centro, sobre la portada y compacta al desplazarse
  const centered = !!overlay?.centered;
  const tone = tenantTheme?.header?.tone ?? "dark";
  // Color del texto del botón destacado (opcional; sin elegir, el de siempre)
  const ctaStyle = useHeaderCtaText(tenantTheme?.neutralSite ? tenantTheme.header?.ctaText : undefined);
  // Con color de cabecera propio no hay cabecera transparente sobre la portada
  const solid = !centered || !overlay?.overHero || overlay.scrolled || isOpen || !!tenantTheme?.appearance?.headerBg;
  // Cabecera clásica transparente: solo arriba del todo y con el menú cerrado
  const clear = !!overlay?.classic && overlay.overHero && !overlay.scrolled && !isOpen;
  // Selector claro/oscuro: con apariencia propia, solo si la web lo ofrece
  const look = useSiteAppearanceState();
  // «Canjear cupón» (naranja): oscuro sobre fondo claro y claro sobre fondo oscuro, según el fondo real de la cabecera
  // (color de cabecera propio si la paleta está activa; si no, el modo de la web). Sobre la portada decide el tono de la cabecera.
  const ap = tenantTheme?.appearance;
  const headerBgNow = ap && look && look.mode === ap.mode ? ap.headerBg : null;
  const overHeroNow = clear || (centered && !solid);
  const couponOnDark = overHeroNow ? tone === "light" : headerBgNow ? isDarkColor(headerBgNow) : look?.mode === "dark";
  const showToggle = !look || look.choice;
  const isDark = look ? look.mode === "dark" : publicTheme === "dark";
  const toggleMode = look ? look.toggle : togglePublicTheme;
  // Teléfono en la cabecera, si la empresa lo pide
  const headerPhone = headerCta?.showPhone ? tenantTheme?.contact.phone ?? null : null;
  const phoneIcon = !!headerCta?.phoneIcon;
  const phoneLink = (className: string) => headerPhone && (
    <a data-hdr-act="phone" href={`tel:${headerPhone.replace(/[^+\d]/g, "")}`} onClick={() => trackPhoneClick(headerPhone)} aria-label={phoneIcon ? headerPhone : undefined} title={phoneIcon ? headerPhone : undefined} className={cn(phoneIcon ? "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground hover:opacity-90" : "inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-display font-medium hover:text-primary", !phoneIcon && className)}>
      <Phone className="h-4 w-4" aria-hidden />{phoneIcon ? null : headerPhone}
    </a>
  );
  // Redes sociales (las del pie) también en la cabecera y en el menú móvil, si la web lo pide (Studio › Cabecera y pie)
  const headerSocial = tenantTheme?.neutralSite && headerCta?.showSocial ? tenantTheme.footer?.social ?? [] : [];
  const socialLinks = (className: string) => headerSocial.length > 0 && (
    <ul aria-label={siteUiText(site18n.locale).footerSocialLabel} className={cn("flex items-center gap-1", className)} data-testid="cabecera-redes" data-hdr-act="social">
      {headerSocial.map((s) => (
        <li key={s.network}>
          <a href={s.url} target="_blank" rel="noopener noreferrer" aria-label={`${SOCIAL_LABELS[s.network]} (${siteUiText(site18n.locale).footerNewTab})`} className="inline-flex h-10 w-10 items-center justify-center rounded-full hover:bg-muted hover:text-primary transition-colors">
            <SocialIcon network={s.network} className="h-[18px] w-[18px]" />
          </a>
        </li>
      ))}
    </ul>
  );
  const modeButton = (className: string) => showToggle && (
    <button data-hdr-act="mode" onClick={toggleMode} title={isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro"} aria-label={isDark ? "Cambiar a modo claro" : "Cambiar a modo oscuro"} className={cn("p-2 rounded-full hover:bg-muted transition-colors", className)}>
      {isDark ? <Sun className="w-4 h-4 text-amber-500" /> : <Moon className="w-4 h-4 opacity-60" />}
    </button>
  );
  const txt = solid || tone === "dark" ? "text-foreground" : "text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.45)]";

  // Cargar menú desde la BD
  const site18n = useSiteLocale();
  // Vista previa del equipo de una traducción (`/admin/cms/paginas/vista-previa/<página>?locale=de`): menú de ese idioma,
  // también en borrador. La web pública no usa este camino.
  const previewLocale = teamPreviewLocale();
  const { data: publicMenu } = trpc.public.getMenuItems.useQuery(
    { zone: "header", ...(site18n.prefix ? { locale: site18n.prefix } : {}) },
    { staleTime: 5 * 60 * 1000, enabled: !previewLocale } // 5 min cache
  );
  const { data: previewMenu } = trpc.cms.menuPreview.useQuery(
    { zone: "header", locale: previewLocale ?? "" },
    { enabled: !!previewLocale, retry: false, refetchOnWindowFocus: false }
  );
  // Borrador de cabecera y pie (solo vista previa y lienzo): su menú, ya en el idioma de la vista
  const chromePreview = useChromePreview();
  const menuData: any[] | undefined = chromePreview?.header ?? (previewLocale ? previewMenu : publicMenu);

  // Construir estructura de navegación a partir de los datos de BD
  const navLinks: NavItem[] = (() => {
    // Web de una empresa: solo su propio menú (vacío mientras no tenga), nunca el de respaldo de la instalación
    if (tenantTheme?.neutralSite) {
      if (!menuData) return [];
    } else if (!menuData || menuData.length === 0) return FALLBACK_NAV;

    // Ítems raíz (sin parentId), activos, ordenados
    const roots = menuData
      .filter((item: any) => !item.parentId && item.isActive)
      .sort((a: any, b: any) => a.sortOrder - b.sortOrder);

    return roots.map((root: any) => {
      const children = menuData
        .filter((item: any) => item.parentId === root.id && item.isActive)
        .sort((a: any, b: any) => a.sortOrder - b.sortOrder)
        .map((child: any) => ({ label: child.label, href: ownMenuUrl(child.url) || "/", target: child.target }));

      return {
        label: root.label,
        // Sin URL propia: ""; si tiene subelementos solo despliega (no navega a "/")
        href: children.length > 0 ? ownMenuUrl(root.url) : ownMenuUrl(root.url) || "/",
        target: root.target,
        ...(children.length > 0 ? { children } : {}),
      };
    });
  })();

  useEffect(() => {
    setIsOpen(false);
    setExpandedMobile(null);
  }, [location]);

  // Menú desplegado: Escape lo cierra y el foco vuelve al botón que lo abrió
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setIsOpen(false);
      menuButton.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);

  // Tienda de la pyme: accesible desde el menú aunque la empresa aún no la haya añadido a sus enlaces
  // (no si la web oculta el carrito: no vende en línea)
  const showShopLink = !!site?.licensed && site.store && headerCta?.showCart !== false && !navLinks.some((l) => l.href === siteText.shopHref);
  // Contacto siempre a mano, salvo que la empresa ya lo tenga en su menú (sin repetirlo)
  // (su página de contacto en cualquier idioma: «/kontakt», «/es/contacto»…; también dentro de un submenú)
  const isContact = (l: { href: string; label: string }) => isContactUrl(l.href) || /^(contacto|contact|kontakt)$/i.test(l.label.trim());
  const showContactLink = headerCta?.autoContact !== false && !navLinks.some((l) => isContact(l) || (l.children ?? []).some(isContact));

  // Con muchas opciones (más de 5 en el menú) el escritorio de la cabecera centrada empieza en 1280 px: a 1024 el logo y el
  // selector de idioma no caben junto al menú y se cortaban; hasta entonces se usa el menú desplegable.
  const wide = navLinks.length + (showContactLink ? 1 : 0) > 5;
  // Cabecera clásica de la web de una empresa: si las opciones no caben, menú desplegable (antes se cortaba el carrito)
  const fitted = centered || !!tenantTheme?.neutralSite;
  const fit = useHeaderFit(
    fitted,
    JSON.stringify([navLinks.map((l) => l.label), customCta?.label, headerPhone, showCart, showQuote, showContactLink, showShopLink, showCoupon, showToggle, siteText.quoteCta, tenantTheme?.logoUrl]),
  );
  const { rowRef, endRef } = fit;
  const collapsed = fit.collapsed || forcedMobile;
  // Acabado editorial: barra marfil más alta, enlace actual subrayado y, en el móvil, menú a la izquierda e idiomas a la derecha
  const editorial = centered && tenantTheme?.finish === "editorial";
  const centeredLinkCls =cn("font-display text-sm lg:text-[15px] font-medium tracking-wide whitespace-nowrap transition-colors duration-200 hover:text-primary", txt);
  const isCurrent = (href: string) => location === href;
  const currentCls = editorial ? "underline underline-offset-8 decoration-1 text-foreground font-semibold" : "text-primary";
  const renderCentered = (link: NavItem) =>
    link.children || isMegaItem(link.href) ? (
      <NavDropdown key={link.href || link.label} label={link.label} href={link.href} target={link.target} children={link.children ?? []} isActive={isRouteActive(location, link.href)} />
    ) : isExternalUrl(link.href) ? (
      <a key={link.href} href={link.href} data-featured={featuredAttr(link.href)} target={link.target ?? "_self"} rel={link.target === "_blank" ? "noreferrer" : undefined} className={centeredLinkCls}>{labelOf(link.href, link.label)}</a>
    ) : (
      <Link key={link.href} href={link.href} data-featured={featuredAttr(link.href)} aria-current={isCurrent(link.href) ? "page" : undefined} className={cn(centeredLinkCls, isCurrent(link.href) && (solid ? currentCls : "underline underline-offset-8 decoration-1"))}>{labelOf(link.href, link.label)}</Link>
    );

  const keepOpenOnLink = adv?.mobile?.closeOnLink === false;
  const mobileNavigate = (to: string) => {
    if (!keepOpenOnLink) { setIsOpen(false); setExpandedMobile(null); }
    setLocation(to);
  };
  // ES-044: un clic fuera de la cabecera cierra el menú móvil, si la web lo pide (de serie, no)
  const closeOutside = !!adv?.mobile?.closeOnOutside;
  useEffect(() => {
    if (!isOpen || !closeOutside) return;
    const on = (e: PointerEvent) => { if (!headerRef.current?.contains(e.target as Node | null)) setIsOpen(false); };
    document.addEventListener("pointerdown", on);
    return () => document.removeEventListener("pointerdown", on);
  }, [isOpen, closeOutside]);

  return (
    <>
    <header
      ref={headerRef}
      data-site-header
      data-hdr-layout={centered ? "centered" : "classic"}
      data-hdr-open={isOpen ? "" : undefined}
      data-over-hero={clear ? tone : undefined}
      className={cn(
        "fixed top-0 left-0 right-0 z-50",
        !centered && (clear ? "bg-transparent transition-[background] duration-300" : "bg-white shadow-md border-b border-border/50"),
        centered && "transition-[background,box-shadow] duration-300",
        centered && solid && "bg-muted shadow-[0_1px_14px_rgba(60,40,10,0.07)] border-b border-border/40",
        centered && !solid && (tone === "dark" ? "bg-gradient-to-b from-white/70 via-white/35 to-transparent" : "bg-gradient-to-b from-black/55 via-black/25 to-transparent"),
      )}
    >
      {/* ── Barra superior de información (solo la instalación propia: en la web neutra de cada empresa, nada ajeno) ── */}
      {!tenantTheme?.neutralSite && (
      <div className="hidden lg:block border-b border-border/40 bg-primary/5">
        <div className="container flex items-center justify-between py-1.5">
          <div className="flex items-center gap-6 text-xs font-display text-muted-foreground">
            <a href={phoneTel} onClick={() => trackPhoneClick(phone)} className="flex items-center gap-1.5 hover:text-foreground transition-colors">
              <Phone className="w-3 h-3" />
              {phone}
            </a>
            <span>reservas@nayadeexperiences.es</span>
            <span>Los Ángeles de San Rafael, Segovia · A 45 min de Madrid</span>
          </div>
          <div className="text-xs font-display font-semibold text-accent-text">
            🌊 Temporada Abril — Octubre 2026 · Reserva online con 10% dto.
          </div>
        </div>
      </div>
      )}

      {composed && composeCfg?.mode !== "below" && composed}
      {!replaceStd && centered && tenantTheme && (
        <div className="container" data-hdr="wrap">
          <div ref={rowRef} data-hdr="row" className={cn("relative grid grid-cols-1 items-center transition-[height] duration-300 ease-out", !collapsed && (wide ? "xl:grid-cols-[1fr_auto_1fr]" : "lg:grid-cols-[1fr_auto_1fr]"), solid ? (editorial ? (wide ? "h-16 xl:h-[92px]" : "h-16 lg:h-[92px]") : wide ? "h-16 xl:h-[76px]" : "h-16 lg:h-[76px]") : (wide ? "h-24 xl:h-36" : "h-24 lg:h-36"))}>
            <nav data-hdr="nav" className={cn("hidden items-center justify-end gap-6 pr-10 xl:gap-7 xl:pr-12", !collapsed && (wide ? "xl:flex" : "lg:flex"))} aria-label="Menú principal">
              {navLinks.slice(0, Math.ceil(navLinks.length / 2)).map(renderCentered)}
            </nav>
            <Link href={site18n.home} data-hdr="logo" aria-label={tenantTheme.brandName ?? "Inicio"} className={cn("shrink-0 justify-self-center", !collapsed && (wide ? "xl:col-start-2" : "lg:col-start-2"))}>
              {tenantTheme.logoUrl && (
                <img src={!solid && tone === "light" && tenantTheme.header?.logoLight ? tenantTheme.header.logoLight : tenantTheme.logoUrl} alt={tenantTheme.brandName ?? ""} className={cn("w-auto max-w-none shrink-0 object-contain transition-[height,filter] duration-300 ease-out", solid ? (editorial ? (wide ? "h-14 xl:h-[74px]" : "h-14 lg:h-[74px]") : wide ? "h-11 xl:h-12" : "h-11 lg:h-12") : (wide ? "h-16 xl:h-28" : "h-16 lg:h-28"), // Sobre la fotografía de portada el logotipo lleva un halo suave del tono contrario para no perder contraste
                  !solid && (tone === "light" ? "[filter:drop-shadow(0_1px_2px_rgba(0,0,0,0.55))_drop-shadow(0_0_14px_rgba(0,0,0,0.45))]" : "[filter:drop-shadow(0_1px_2px_rgba(255,255,255,0.75))_drop-shadow(0_0_14px_rgba(255,255,255,0.6))]"))} />
              )}
            </Link>
            <div ref={endRef} data-hdr="end" className={cn("hidden items-center justify-start gap-6 pl-10 xl:gap-7 xl:pl-12", !collapsed && (wide ? "xl:flex" : "lg:flex"))}>
              <nav data-hdr="nav" className="flex items-center gap-6 xl:gap-7" aria-label="Menú principal (continuación)">
                {navLinks.slice(Math.ceil(navLinks.length / 2)).map(renderCentered)}
              </nav>
              <div className={cn("flex items-center gap-1", txt)}>
                {phoneLink("px-1")}
                {socialLinks("")}
                {look?.choice && modeButton("")}
                <span data-hdr-act="lang" className="flex items-center"><LanguageSwitcher inherit short={editorial} /></span>
                {showCart && <span data-hdr-act="cart" className="flex items-center"><CartIcon /></span>}
              </div>
            </div>
            <button
              ref={menuButton}
              onClick={() => setIsOpen(!isOpen)}
              aria-label={isOpen ? "Cerrar el menú" : "Abrir el menú"}
              aria-expanded={isOpen}
              aria-controls={panelId}
              data-hdr="burger"
              className={cn("absolute top-1/2 -translate-y-1/2 p-2 rounded-lg transition-colors", editorial ? "left-0 flex h-11 w-11 items-center justify-center" : "right-0", !collapsed && (wide ? "xl:hidden" : "lg:hidden"), txt)}
            >
              {isOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            {editorial && (
              <div className={cn("absolute right-0 top-1/2 -translate-y-1/2", !collapsed && (wide ? "xl:hidden" : "lg:hidden"), txt)}>
                <LanguageSwitcher inherit short />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Barra de navegación principal ─────────────────────────── */}
      {!replaceStd && !centered && (
      <div className="container" data-hdr="wrap">
        <div ref={rowRef} data-hdr="row" className="flex items-center justify-between h-20">

          {/* Logo */}
          <Link href={site18n.home} data-hdr="logo" className="flex items-center gap-2.5 cursor-pointer">
            {tenantTheme?.neutralSite ? (
              <TenantBrand theme={clear && tone === "light" && tenantTheme.header?.logoLight ? { ...tenantTheme, logoUrl: tenantTheme.header.logoLight } : tenantTheme} />
            ) : (
              <>
            <img
              src="https://d2xsxph8kpxj0f.cloudfront.net/310519663410228097/AV298FS8t5SaTurBBRqhgQ/nayade_blue_e9563f49.png"
              alt="Náyade Experiences"
              className="h-14 w-auto object-contain"
            />
            <div className="flex flex-col leading-none">
              <span className="font-heading font-bold text-lg leading-none text-primary">
                NÁYADE
              </span>
              <span className="font-display text-[10px] uppercase tracking-widest leading-none text-muted-foreground">
                Experiences
              </span>
            </div>
              </>
            )}
          </Link>

          {/* Navegación desktop */}
          <nav data-hdr="nav" aria-label="Menú principal" className={cn("hidden items-center gap-0.5", !collapsed && "lg:flex")}>
            {navLinks.map((link) =>
              link.children ? (
                <NavDropdown
                  key={link.href || link.label}
                  label={labelOf(link.href, link.label)}
                  href={link.href}
                  target={link.target}
                  children={link.children}
                  isActive={isRouteActive(location, link.href)}
                />
              ) : isExternalUrl(link.href) ? (
                <a key={link.href} href={link.href} target={link.target ?? "_self"} rel={link.target === "_blank" ? "noreferrer" : undefined}>
                  <button data-featured={featuredAttr(link.href)} aria-current={location === link.href ? "page" : undefined} className={cn(
                    "flex items-center gap-1 px-3 py-2 rounded-lg font-display text-sm font-medium transition-all duration-200",
                    "text-foreground hover:text-primary hover:bg-primary/8",
                    location === link.href && "text-primary font-semibold"
                  )}>
                    {labelOf(link.href, link.label)}
                  </button>
                </a>
              ) : (
                <Link key={link.href} href={link.href}>
                  <button data-featured={featuredAttr(link.href)} aria-current={location === link.href ? "page" : undefined} className={cn(
                    "flex items-center gap-1 px-3 py-2 rounded-lg font-display text-sm font-medium transition-all duration-200",
                    "text-foreground hover:text-primary hover:bg-primary/8",
                    location === link.href && "text-primary font-semibold"
                  )}>
                    {labelOf(link.href, link.label)}
                  </button>
                </Link>
              )
            )}
          </nav>

          {/* CTAs desktop */}
          <div ref={endRef} data-hdr="end" className={cn("hidden items-center gap-2", !collapsed && "lg:flex")}>
            {phoneLink("px-2 text-foreground")}
            {socialLinks("text-foreground")}
            <span data-hdr-act="lang" className="flex items-center"><LanguageSwitcher /></span>
            {showShopLink && (
              <Button data-hdr-act="shop" asChild data-chrome="nav" variant="ghost" size="sm" className="font-display font-medium rounded-full text-foreground hover:text-primary">
                <Link href={siteText.shopHref}>
                  {actIcon("shop", siteText.shopLabel)}
                </Link>
              </Button>
            )}
            {showContactLink && (
            <Button data-hdr-act="contact" asChild data-chrome="nav" variant="ghost" size="sm" className="font-display font-medium rounded-full text-foreground hover:text-primary">
              <Link href="/contacto">
                {actIcon("contact", "Contacto")}
              </Link>
            </Button>
            )}
            {showCoupon && (
            <Button data-hdr-act="coupon" asChild data-chrome="nav" variant="ghost" size="sm" className={cn("font-display font-medium rounded-full gap-1.5 hover:bg-orange-50", couponOnDark ? "text-orange-400 hover:text-orange-300" : overHeroNow ? "text-orange-800 hover:text-orange-900" : "text-orange-700 hover:text-orange-800")}>
              <Link href="/canjear-cupon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-3.5 h-3.5 flex-shrink-0"><path d="M20 12V22H4V12"/><path d="M22 7H2v5h20V7z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
                {actIcon("coupon", siteText.couponCta)}
              </Link>
            </Button>
            )}
            {showQuote && (
            <Button data-hdr-act="cta" asChild data-chrome="cta" style={ctaStyle} size="sm" className="bg-accent hover:bg-accent/90 text-[color:var(--cta-fg,#fff)] font-display font-semibold rounded-full px-5 shadow-md">
              <Link href="/presupuesto">
                {actIcon("cta", siteText.quoteCta)}
              </Link>
            </Button>
            )}
            {customCta &&
              (/^(https?:|mailto:|tel:)/i.test(customCta.href) ? (
                <Button data-hdr-act="cta" data-chrome="cta" style={ctaStyle} asChild size="sm" className="bg-accent hover:bg-accent/90 text-[color:var(--cta-fg,#fff)] font-display font-semibold rounded-full px-5 shadow-md">
                  <a href={customCta.href} {...(/^https?:/i.test(customCta.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                    {actIcon("cta", customCta.label)}
                  </a>
                </Button>
              ) : (
                <Button data-hdr-act="cta" asChild data-chrome="cta" style={ctaStyle} size="sm" className="bg-accent hover:bg-accent/90 text-[color:var(--cta-fg,#fff)] font-display font-semibold rounded-full px-5 shadow-md">
                  <Link href={customCta.href}>
                    {actIcon("cta", customCta.label)}
                  </Link>
                </Button>
              ))}
            <HeaderExtras />
            {/* Toggle tema público */}
            {modeButton("text-foreground")}
            {showCart && <span data-hdr-act="cart" className="flex items-center"><CartIcon /></span>}
          </div>
          {/* Botón hamburguesa mobile */}
          <div data-hdr="mobile" className={cn("flex items-center gap-1", !collapsed && "lg:hidden")}>
          {/* Con el teléfono como icono o la cabecera sobre la portada, lo principal sigue a la vista junto al menú */}
          {phoneIcon && phoneLink("")}
          {(phoneIcon || overlay?.classic) && customCta && (
            <Button data-hdr-act="cta" data-chrome="cta" style={ctaStyle} asChild size="sm" className="hidden rounded-full bg-accent px-5 font-display font-semibold text-[color:var(--cta-fg,#fff)] shadow-md hover:bg-accent/90 sm:inline-flex">
              {/^(https?:|mailto:|tel:)/i.test(customCta.href) ? <a href={customCta.href} {...(/^https?:/i.test(customCta.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{actIcon("cta", customCta.label)}</a> : <Link href={customCta.href}>{actIcon("cta", customCta.label)}</Link>}
            </Button>
          )}
          {/* Sin sitio para el escritorio, el carrito sigue a la vista junto al menú */}
          {fitted && showCart && <CartIcon />}
          <button
            ref={menuButton}
            onClick={() => setIsOpen(!isOpen)}
            aria-label={isOpen ? "Cerrar el menú" : "Abrir el menú"}
            aria-expanded={isOpen}
              aria-controls={panelId}
              data-hdr="burger"
            className="p-2 rounded-lg transition-colors text-foreground hover:bg-muted"
          >
            {isOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          </div>
        </div>
      </div>
      )}

      {composed && composeCfg?.mode === "below" && composed}
      {/* ── Menú mobile ───────────────────────────────────────────── */}
      {!replaceStd && (
      <div id={panelId} data-hdr="panel" data-open={isOpen ? "true" : "false"} data-site-surface className={cn(
        !collapsed && (centered && wide ? "xl:hidden" : "lg:hidden"),
        "bg-white border-t border-border shadow-xl overflow-hidden transition-all duration-300",
        isOpen ? "max-h-[80vh] overflow-y-auto" : "max-h-0"
      )}
        // Cerrado: los enlaces siguen en el DOM (animación) pero no se enfocan ni se leen
        aria-hidden={!isOpen}
        inert={!isOpen || undefined}
      >
        <div className="container py-4 space-y-1">
          {navLinks.map((link) => (
            <div key={link.href || link.label}>
              <div className="flex items-center justify-between">
                {/* El label siempre navega a la ruta principal del ítem */}
                {isToggleOnly(link.href, !!link.children || isMegaItem(link.href)) ? (
                  <button
                    type="button"
                    className="flex-1 text-left px-4 py-3 rounded-xl hover:bg-muted font-display font-medium text-foreground cursor-pointer"
                    aria-expanded={expandedMobile === link.label}
                    onClick={() => setExpandedMobile(expandedMobile === link.label ? null : link.label)}
                  >
                    {link.label}
                  </button>
                ) : isExternalUrl(link.href) ? (
                  <a
                    href={link.href}
                    target={link.target ?? "_self"}
                    rel={link.target === "_blank" ? "noreferrer" : undefined}
                    onClick={() => { setIsOpen(false); setExpandedMobile(null); }}
                    className="flex-1 text-left px-4 py-3 rounded-xl hover:bg-muted font-display font-medium text-foreground cursor-pointer block"
                  >
                    {link.label}
                  </a>
                ) : (
                  <button
                    data-featured={featuredAttr(link.href)}
                    className="flex-1 text-left px-4 py-3 rounded-xl hover:bg-muted font-display font-medium text-foreground cursor-pointer"
                    onClick={() => mobileNavigate(link.href)}
                  >
                    {link.label}
                  </button>
                )}
                {/* Si tiene hijos, el chevron expande/colapsa el submenú */}
                {(link.children || isMegaItem(link.href)) && (
                  <button
                    className="p-3 text-muted-foreground hover:text-primary"
                    aria-label={link.label}
                    aria-expanded={expandedMobile === link.label}
                    {...(isMegaItem(link.href) ? { "aria-controls": `${panelId}-mega-${link.label.replace(/[^a-zA-Z0-9]/g, "")}` } : {})}
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedMobile(expandedMobile === link.label ? null : link.label);
                    }}
                  >
                    <ChevronDown className={cn("w-4 h-4 transition-transform duration-200", expandedMobile === link.label && "rotate-180")} />
                  </button>
                )}
              </div>
              {isMegaItem(link.href) && expandedMobile === link.label && (
                // Megamenú con contenido libre en el panel móvil: se despliega como un acordeón; Escape lo cierra y devuelve el foco al botón
                <div
                  id={`${panelId}-mega-${link.label.replace(/[^a-zA-Z0-9]/g, "")}`}
                  data-hdr="mega-mobile"
                  className="ml-2 pb-2"
                  onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setExpandedMobile(null); (e.currentTarget.parentElement?.querySelector("button[aria-expanded]") as HTMLElement | null)?.focus(); } }}
                  onClick={(e) => { if ((e.target as Element).closest("a[href]")) { setIsOpen(false); setExpandedMobile(null); } }}
                >
                  <ComposedBlocks blocks={megaBlocksOf(link.href)!} />
                </div>
              )}
              {link.children && !isMegaItem(link.href) && expandedMobile === link.label && (
                <div className="ml-4 space-y-0.5 pb-2">
                  {link.children.map((child) =>
                    isExternalUrl(child.href) ? (
                      <a
                        key={child.href}
                        href={child.href}
                        target={child.target ?? "_self"}
                        rel={child.target === "_blank" ? "noreferrer" : undefined}
                        onClick={() => { setIsOpen(false); setExpandedMobile(null); }}
                        className="w-full text-left px-4 py-2.5 text-sm font-display text-muted-foreground hover:text-primary hover:bg-primary/5 rounded-lg cursor-pointer transition-colors block"
                      >
                        {child.label}
                      </a>
                    ) : (
                      <button
                        key={child.href}
                        onClick={() => mobileNavigate(child.href)}
                        className="w-full text-left px-4 py-2.5 text-sm font-display text-muted-foreground hover:text-primary hover:bg-primary/5 rounded-lg cursor-pointer transition-colors block"
                      >
                        {child.label}
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
          <div data-hdr="panel-actions" className="pt-3 border-t border-border space-y-2">
            {/* Selector de idioma también en el menú desplegable (antes solo existía en la cabecera de escritorio) */}
            <span data-hdr-act="lang" className="block"><LanguageSwitcher className="px-2 text-foreground" /></span>
            {phoneLink("px-4 py-2 text-foreground")}
            {socialLinks("px-2 text-foreground")}
            {look?.choice && modeButton("text-foreground")}
            {showShopLink && (
              <Button data-hdr-act="shop" data-chrome="nav" variant="outline" className="w-full font-display font-medium rounded-full" onClick={() => mobileNavigate(siteText.shopHref)}>
                {actIcon("shop", siteText.shopLabel)}
              </Button>
            )}
            {showContactLink && (
            <Button data-hdr-act="contact" data-chrome="nav" variant="outline" className="w-full font-display font-medium rounded-full" onClick={() => mobileNavigate("/contacto")}>
              {actIcon("contact", "Contacto")}
            </Button>
            )}
            {showCoupon && (
            <Button data-hdr-act="coupon" data-chrome="nav" variant="outline" className={cn("w-full font-display font-medium rounded-full border-orange-200 hover:bg-orange-50 gap-2", couponOnDark ? "text-orange-400" : "text-orange-700")} onClick={() => mobileNavigate("/canjear-cupon")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4 flex-shrink-0"><path d="M20 12V22H4V12"/><path d="M22 7H2v5h20V7z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>
              {actIcon("coupon", siteText.couponCta)}
            </Button>
            )}
            {showQuote && (
            <Button data-hdr-act="cta" data-chrome="cta" style={ctaStyle} className="w-full bg-accent hover:bg-accent/90 text-[color:var(--cta-fg,#fff)] font-display font-semibold rounded-full" onClick={() => mobileNavigate("/presupuesto")}>
              {actIcon("cta", siteText.quoteCta)}
            </Button>
            )}
            {customCta &&
              (/^(https?:|mailto:|tel:)/i.test(customCta.href) ? (
                <Button data-hdr-act="cta" data-chrome="cta" style={ctaStyle} asChild className="w-full bg-accent hover:bg-accent/90 text-[color:var(--cta-fg,#fff)] font-display font-semibold rounded-full">
                  <a href={customCta.href} {...(/^https?:/i.test(customCta.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                    {actIcon("cta", customCta.label)}
                  </a>
                </Button>
              ) : (
                <Button data-hdr-act="cta" data-chrome="cta" style={ctaStyle} className="w-full bg-accent hover:bg-accent/90 text-[color:var(--cta-fg,#fff)] font-display font-semibold rounded-full" onClick={() => mobileNavigate(customCta.href)}>
                  {actIcon("cta", customCta.label)}
                </Button>
              ))}
            <HeaderExtras mobile onNavigate={mobileNavigate} />
          </div>
        </div>
      </div>
      )}
    </header>
    {/* CartDrawer: fuera del header para no quedar cortado por overflow:hidden */}
    <CartDrawer />
    </>
  );
}

/**
 * BE-01: hasta que la identidad de la empresa está resuelta (cargando o con error) no se pinta ninguna marca:
 * la cabecera de la instalación original (Náyade) solo se usa con el tema ya resuelto y `neutralSite` falso.
 */
export default function PublicNav({ overlay }: { overlay?: HeaderOverlayState }) {
  const { theme } = useTenantTheme();
  if (!theme) return <PublicNavPending />;
  return <PublicNavReady overlay={overlay} />;
}
