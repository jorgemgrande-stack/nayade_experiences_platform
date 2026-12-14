import { useLayoutEffect, useSyncExternalStore } from "react";
import { SITE_CHOICE_KEY, type SiteAppearance, type SiteMode } from "@shared/siteAppearance";

export interface SiteAppearanceState {
  /** La web ofrece el selector claro/oscuro. */
  choice: boolean;
  /** Modo que se está viendo. */
  mode: SiteMode;
  toggle: () => void;
}

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
const stored = (): SiteMode | null => {
  const v = localStorage.getItem(SITE_CHOICE_KEY);
  return v === "light" || v === "dark" ? v : null;
};

let current: SiteAppearanceState | null = null;
const publish = (next: SiteAppearanceState | null) => {
  current = next;
  listeners.forEach((fn) => fn());
};

/** Estado de la apariencia de la web para la cabecera (null = la web no tiene apariencia propia). */
export const useSiteAppearanceState = () => useSyncExternalStore(subscribe, () => current, () => null);

/**
 * Aplica la apariencia de la web mientras la página pública está montada: clase de la paleta y modo claro u oscuro en
 * <html>. Al salir se restaura el tema del panel. Devuelve true si la web tiene apariencia propia.
 */
export function useSiteAppearance(appearance: SiteAppearance | null): boolean {
  const choice = useSyncExternalStore(subscribe, stored, () => null);
  const active = !!appearance;
  const mode: SiteMode = appearance ? (appearance.choice && choice ? choice : appearance.mode) : "light";
  const palette = !!appearance && mode === appearance.mode;
  const offers = !!appearance?.choice;
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.dataset.siteMode = mode;
    root.classList.toggle("dark", mode === "dark");
    root.classList.toggle("site-palette", palette);
    publish({
      choice: offers,
      mode,
      toggle: () => {
        localStorage.setItem(SITE_CHOICE_KEY, mode === "dark" ? "light" : "dark");
        listeners.forEach((fn) => fn());
      },
    });
    return () => {
      delete root.dataset.siteMode;
      root.classList.remove("site-palette");
      root.classList.toggle("dark", (localStorage.getItem("nayade-admin-theme") ?? "dark") === "dark");
      publish(null);
    };
  }, [active, mode, palette, offers]);
  return active;
}
