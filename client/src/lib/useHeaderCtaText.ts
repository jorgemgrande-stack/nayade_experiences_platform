import { useEffect, useState, type CSSProperties } from "react";
import { DARK_TEXT, LIGHT_TEXT, bestTextColor } from "@shared/studio/contrast";
import { primaryOf } from "@/lib/colorProbe";

export type HeaderCtaText = "keep" | "auto" | "light" | "dark";

/**
 * Color del texto del botón destacado de la cabecera. «keep» no toca nada (el aspecto de siempre); «light» y «dark» lo fijan;
 * «auto» mira el color de acento que de verdad tiene la web (el propio o el heredado de la marca) y elige el de más contraste.
 * Se recalcula si cambia el tema (claro/oscuro) o los colores de la web.
 */
export function useHeaderCtaText(mode: HeaderCtaText | undefined): CSSProperties | undefined {
  const [auto, setAuto] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== "auto") { setAuto(null); return; }
    const calc = () => { const c = primaryOf(document.body, "--accent"); setAuto(c ? bestTextColor(c) : null); };
    calc();
    const obs = new MutationObserver(calc);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    return () => obs.disconnect();
  }, [mode]);
  if (mode === "light") return { color: LIGHT_TEXT };
  if (mode === "dark") return { color: DARK_TEXT };
  if (mode === "auto" && auto) return { color: auto };
  return undefined;
}
