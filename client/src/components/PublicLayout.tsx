import { useEditorialReveal } from "@/lib/useEditorialReveal";
import { useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useLocation } from "wouter";
import PublicNav from "./PublicNav";
import SkipToContent, { MAIN_CONTENT_ID } from "./site/SkipToContent";
import { rememberCampaign } from "@/lib/campaign";
import PublicFooter from "./PublicFooter";
import WhatsAppFloatingButton from "./WhatsAppFloatingButton";
import BackToTopButton from "./BackToTopButton";
import { useTheme } from "@/contexts/ThemeContext";
import { cn } from "@/lib/utils";
import { useTenantTheme } from "./TenantTheme";
import { brandTokens } from "@shared/loginBrand";
import { siteAccentVars } from "@shared/siteAppearance";
import { useSiteAppearance } from "@/lib/useSiteAppearance";

/** Tiempo máximo que el pie permanece oculto mientras carga la página (después vuelve a ser visible y enfocable). */
export const FOOTER_HOLD_MS = 2500;

interface PublicLayoutProps {
  children: React.ReactNode;
  fullWidthHero?: boolean;
  darkContent?: boolean;
  /** Fuerza siempre light mode eliminando html.dark mientras el componente está montado */
  forcePublicLight?: boolean;
  /** La página aún está cargando: el pie no se pinta hasta que llegue el contenido (así no salta de sitio). Sin efecto en el diseño final. */
  loading?: boolean;
}

/**
 * Cabecera centrada: ¿la primera pieza de la página es una portada a todo el ancho (foto o vídeo pegados arriba)? Si lo es,
 * la cabecera se superpone y es transparente; si no, es una barra compacta fija. Y si ya se ha desplazado, pasa a barra.
 */
function useHeaderOverlay(enabled: boolean) {
  const [overHero, setOverHero] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [location] = useLocation();
  // useLayoutEffect: la primera detección se hace antes del primer pintado; si no, el margen superior se reserva un instante y luego desaparece (CLS)
  useLayoutEffect(() => {
    if (!enabled) {
      setOverHero(false);
      setScrolled(false);
      return;
    }
    const onScroll = () => setScrolled(window.scrollY > 48);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    let raf = 0;
    const measure = (): boolean => {
        const first = document.querySelector("main")?.firstElementChild as HTMLElement | null;
        let hero = false;
        if (first) {
          const nodes = [first, ...Array.from(first.querySelectorAll<HTMLElement>("img,video,div")).slice(0, 80)];
          hero = nodes.some((el) => {
            const r = el.getBoundingClientRect();
            // Portada dividida: su foto no cuenta como portada a todo el ancho (en el móvil ocupa toda la línea)
            if (el.closest("[data-solid-header]")) return false;
            if (r.width < window.innerWidth * 0.9 || r.height < 200 || r.top + window.scrollY > 160) return false;
            return el.tagName === "IMG" || el.tagName === "VIDEO" || getComputedStyle(el).backgroundImage.includes("url(");
          });
        }
        return hero;
    };
    const check = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setOverHero(measure()));
    };
    setOverHero(measure());
    // Cuando el contenido llega con el diseño ya montado (p. ej. tras el indicador de carga), se mide en la misma microtarea y se aplica antes del pintado: con rAF el margen se retiraba un fotograma tarde (CLS)
    let queued = false;
    const checkNow = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        const hero = measure();
        flushSync(() => setOverHero(hero));
      });
    };
    const main = document.querySelector("main");
    const mo = main ? new MutationObserver(checkNow) : null;
    if (main) mo!.observe(main, { childList: true, subtree: true });
    window.addEventListener("resize", check);
    return () => {
      cancelAnimationFrame(raf);
      mo?.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", check);
    };
  }, [enabled, location]);
  return { overHero, scrolled };
}

export default function PublicLayout({
  children,
  fullWidthHero = false,
  darkContent = false,
  forcePublicLight = false,
  loading = false,
}: PublicLayoutProps) {
  const { adminTheme, publicTheme } = useTheme();
  // Web neutra de una empresa: sin la barra superior de la instalación propia (32 px menos de cabecera)
  const { theme } = useTenantTheme();
  const neutral = !!theme?.neutralSite;
  // Marca de la empresa también dentro del modo claro forzado (force-light redefine los colores de la instalación propia)
  // Apariencia propia de la web (paleta y modo); sin ella, como hasta ahora
  const look = useSiteAppearance(theme?.appearance ?? null);
  const brand = neutral || look ? { ...(neutral ? brandTokens(theme) : null), ...(theme?.appearance ? siteAccentVars(theme.appearance) : null) } as React.CSSProperties : null;
  const centered = neutral && theme?.header?.style === "centered" && !!theme.logoUrl;
  // Cabecera clásica transparente sobre la portada: opción aparte de dónde va el logotipo
  const classicOverlay = neutral && !centered && !!theme?.header?.overlay;
  const hdr = useHeaderOverlay(centered || classicOverlay);
  const overlaid = (centered || classicOverlay) && hdr.overHero;
  // Acabado editorial: la barra compacta es más alta (logo legible) y el contenido empieza debajo de ella
  const editorialBar = centered && theme?.finish === "editorial";
  const [location] = useLocation();
  // CAP-24: la campaña de la visita se recuerda (solo con permiso de analítica o publicidad) para los enlaces que la conservan
  useEffect(() => { rememberCampaign(); }, [location]);
  useEditorialReveal(neutral && theme?.finish === "editorial", location);

  // Cuando forcePublicLight=true: retirar dark de <html> mientras la página esté montada.
  // Al desmontar, restablecer si el admin estaba en oscuro.
  useEffect(() => {
    if (!forcePublicLight) return;
    const root = document.documentElement;
    const hadDark = root.classList.contains("dark");
    root.classList.remove("dark");
    return () => {
      if (hadDark) root.classList.add("dark");
    };
  }, [forcePublicLight]);

  // El pie solo se retiene un tiempo acotado: si la petición no termina, vuelve a ser accesible (teclado y lectores)
  const [footerWaitOver, setFooterWaitOver] = useState(false);
  useEffect(() => {
    if (!loading) { setFooterWaitOver(false); return; }
    const t = window.setTimeout(() => setFooterWaitOver(true), FOOTER_HOLD_MS);
    return () => window.clearTimeout(t);
  }, [loading]);
  const holdFooter = loading && !footerWaitOver;

  // admin oscuro + public claro → forzar variables de light mode en la sección pública
  const forceLight = !look && !forcePublicLight && adminTheme === "dark" && publicTheme === "light";
  // admin claro + public oscuro → añadir clase dark al wrapper para que dark: active
  const addDark = !look && !forcePublicLight && adminTheme === "light" && publicTheme === "dark";

  return (
    <div className={cn(addDark && "dark")}>
      <div
        data-site-root
        data-page-loading={holdFooter ? "" : undefined}
        className={cn(
          "min-h-screen flex flex-col",
          forceLight && "force-light",
          // El texto hereda el color del tema de esta sección (no el del panel): contraste correcto sobre su fondo
          darkContent ? "bg-slate-900" : "bg-background text-foreground"
        )}
        style={brand ?? undefined}
      >
        <SkipToContent />
        <PublicNav overlay={{ centered, classic: classicOverlay, ...hdr }} />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} data-finish={neutral && theme?.finish === "editorial" ? "editorial" : undefined} data-hero-overlay={centered && hdr.overHero ? "" : undefined} className={cn("flex-1 focus:outline-none", !fullWidthHero && !overlaid && (editorialBar ? "pt-16 xl:pt-[92px]" : centered ? "pt-16 lg:pt-[76px]" : neutral || !theme ? "pt-20" : "pt-20 lg:pt-[112px]"))}>
          {children}
        </main>
        <PublicFooter />
        <WhatsAppFloatingButton />
        {neutral && theme?.backToTop?.enabled && <BackToTopButton side={theme.backToTop.side} />}
      </div>
    </div>
  );
}
