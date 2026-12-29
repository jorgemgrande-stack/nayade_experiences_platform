/**
 * ES-044: comportamiento de la cabecera configurado en Studio › Cabecera y pie › Navegación avanzada.
 * Sin ajustes (`null`) no registra ningún oyente: las webs existentes se comportan exactamente igual que antes.
 * El aspecto sale de la hoja de estilos de shared/studio/chromeAdvanced.ts; aquí solo el estado que ese CSS necesita:
 * `data-hdr-state` (top / scrolled / hidden), la altura real (`--hdr-live`), la sección activa y los enlaces a anclas.
 */
import { useEffect, useState, type RefObject } from "react";
import { useLocation } from "wouter";
import { useTenantTheme } from "@/components/TenantTheme";
import { activeSectionId, chromeForPath, forcesMobileMenu, needsScroll, nextHeaderState, sameDocumentHash, type HeaderAdv, type HeaderScrollState } from "@shared/studio/chromeAdvanced";

export function useHeaderAdv(): HeaderAdv | null {
  const { theme } = useTenantTheme();
  const [location] = useLocation();
  // ES-044: cabecera distinta por página (los ajustes de la página, sobre los generales)
  return theme?.neutralSite ? chromeForPath(theme.siteUi?.chrome, location)?.header ?? null : null;
}

/** ¿La ventana es más estrecha que el punto de ruptura elegido? (fuerza el menú móvil; 1024 es el de serie) */
export function useForcedMobile(adv: HeaderAdv | null): boolean {
  const bp = adv?.mobile?.breakpoint;
  const [forced, setForced] = useState(() => typeof window !== "undefined" && forcesMobileMenu(bp, window.innerWidth));
  useEffect(() => {
    const on = () => setForced(forcesMobileMenu(bp, window.innerWidth));
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [bp]);
  return forced;
}

export function useHeaderBehavior(ref: RefObject<HTMLElement | null>, adv: HeaderAdv | null, menuOpen: boolean) {
  const [location] = useLocation();
  const keyed = adv ? JSON.stringify(adv) : "";

  // Estado según el desplazamiento: «top» arriba del todo, «scrolled» pasados N px, «hidden» al bajar (se muestra al subir)
  useEffect(() => {
    const el = ref.current;
    if (!el || !adv) return;
    el.dataset.hdrState = "top";
    if (!needsScroll(adv)) return;
    let cur: { y: number; state: HeaderScrollState } = { y: window.scrollY, state: "top" };
    let raf = 0;
    const run = () => {
      raf = 0;
      cur = nextHeaderState(cur, Math.max(0, window.scrollY), adv, menuOpen || el.contains(document.activeElement));
      if (el.dataset.hdrState !== cur.state) el.dataset.hdrState = cur.state;
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(run); };
    run();
    window.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("focusin", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      el.removeEventListener("focusin", onScroll);
      if (raf) cancelAnimationFrame(raf);
      delete el.dataset.hdrState;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, keyed, menuOpen]);

  // Altura real de la cabecera (para el desplazamiento a anclas y el panel móvil)
  useEffect(() => {
    const el = ref.current;
    if (!el || !adv || typeof ResizeObserver === "undefined") return;
    const set = () => document.documentElement.style.setProperty("--hdr-live", `${Math.round(el.getBoundingClientRect().height)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); document.documentElement.style.removeProperty("--hdr-live"); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, keyed]);

  // Anclas de la propia página: desplazamiento suave con la compensación de la cabecera (ScrollToTop escucha `hashchange`)
  useEffect(() => {
    const el = ref.current;
    if (!el || !adv) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self")) return;
      const href = a.getAttribute("href") ?? "";
      const id = sameDocumentHash(href, window.location.pathname);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      window.history.pushState(window.history.state, "", `${window.location.pathname}${window.location.search}#${encodeURIComponent(id)}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      el.querySelector<HTMLButtonElement>('[data-hdr="burger"][aria-expanded="true"]')?.click();
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [ref, keyed]);

  // Sección activa (scroll-spy): marca el enlace de la cabecera cuyo ancla ocupa la parte alta de la ventana
  useEffect(() => {
    const el = ref.current;
    if (!el || !adv?.active?.section) return;
    let raf = 0;
    const run = () => {
      raf = 0;
      const links = Array.from(el.querySelectorAll<HTMLAnchorElement>("a[href]"))
        .map((a) => ({ a, id: sameDocumentHash(a.getAttribute("href") ?? "", window.location.pathname) }))
        .filter((x): x is { a: HTMLAnchorElement; id: string } => !!x.id);
      const offset = el.getBoundingClientRect().height + 16;
      const sections = links.flatMap((l) => { const t = document.getElementById(l.id); return t ? [{ id: l.id, top: t.getBoundingClientRect().top }] : []; });
      const current = activeSectionId(sections, offset);
      links.forEach(({ a, id }) => {
        const on = id === current;
        if (on) { a.dataset.activeSection = "true"; a.setAttribute("aria-current", "location"); }
        else if (a.dataset.activeSection) { delete a.dataset.activeSection; if (a.getAttribute("aria-current") === "location") a.removeAttribute("aria-current"); }
      });
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(run); };
    run();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("hashchange", onScroll);
    const t = window.setTimeout(run, 600); // las secciones se pintan tras cargar los bloques
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("hashchange", onScroll);
      window.clearTimeout(t);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ref, keyed, location]);
}
