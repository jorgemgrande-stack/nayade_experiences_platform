/**
 * BE-03: pestañas por dispositivo. Ocultar el selector propio solo en escritorio, tableta o móvil, y ordenar el interior de la
 * ficha de forma distinta en tableta y móvil. Todo es CSS sobre un único componente: cruzar el punto de ruptura no reinicia la
 * pestaña elegida. Puntos de ruptura: escritorio ≥1024 px, tableta 768–1023 px, móvil ≤767 px.
 */
export const TAB_SELECTOR_HIDDEN = [
  { value: "none", label: "Visible en todos los dispositivos" },
  { value: "d", label: "Oculto en escritorio" },
  { value: "t", label: "Oculto en tableta" },
  { value: "m", label: "Oculto en móvil" },
  { value: "dt", label: "Oculto en escritorio y tableta" },
  { value: "tm", label: "Oculto en tableta y móvil" },
  { value: "dm", label: "Oculto en escritorio y móvil" },
  { value: "dtm", label: "Oculto en todos los dispositivos" },
] as const;

export type TabDevice = "d" | "t" | "m";
const MEDIA: Record<TabDevice, string> = { d: "(min-width:1024px)", t: "(min-width:768px) and (max-width:1023px)", m: "(max-width:767px)" };
const PARTS = ["image", "title", "text", "bullets", "badge", "link"];

/** Dispositivos en los que el selector propio está oculto. `selector: "hide"` (anterior) = todos. */
export function hiddenDevices(selector: unknown, hidden: unknown): TabDevice[] {
  if (selector === "hide") return ["d", "t", "m"];
  const s = typeof hidden === "string" ? hidden : "";
  return (["d", "t", "m"] as const).filter((k) => s.includes(k));
}

const partsOf = (v: string | undefined): string[] => {
  const given = (v ?? "").split(",").filter((x, i, a) => PARTS.includes(x) && a.indexOf(x) === i);
  return [...given, ...PARTS.filter((x) => !given.includes(x))];
};
const orderRules = (scope: string, order: string[]) => order.map((k, i) => `${scope} [data-part="${k}"]{order:${i}}`).join("");

export interface TabResponsiveInput {
  id: string;
  selector?: string; selectorHidden?: string; selectorFallback?: string;
  panelOrder?: string; panelOrderTablet?: string; panelOrderMobile?: string;
  /** Orden propio de cada pestaña (esas no cambian por dispositivo) */
  tabOrders: Array<string | undefined>;
}

/** ¿Hay orden por dispositivo? (entonces cada parte lleva `data-part`) */
export const hasDeviceOrder = (d: { panelOrderTablet?: string; panelOrderMobile?: string }) => !!(d.panelOrderTablet || d.panelOrderMobile);

/**
 * CSS por dispositivo. Vacío si no hay ajustes por dispositivo (la página no cambia).
 * Con el selector oculto en un dispositivo, aparece un selector compacto de respaldo (salvo `selectorFallback: "off"`),
 * para que las fichas no queden inaccesibles cuando no hay otro selector visible.
 */
export function tabResponsiveCss(i: TabResponsiveInput): string {
  const scope = `:root [data-tabs="${i.id}"]`;
  const out: string[] = [];
  const hidden = i.selector === "hide" ? [] : hiddenDevices(i.selector, i.selectorHidden);
  if (hidden.length) {
    const fb = i.selectorFallback !== "off";
    if (fb) out.push(`${scope} [data-tabs-fb]{display:none}`);
    for (const dev of hidden) {
      out.push(`@media ${MEDIA[dev]}{${scope} [data-tabs-list]{display:none}${scope} [data-tabs-wrap]{grid-template-columns:minmax(0,1fr)}${fb ? `${scope} [data-tabs-fb]{display:block}` : ""}}`);
    }
  }
  if (hasDeviceOrder(i)) {
    const tablet = i.panelOrderTablet ? partsOf(i.panelOrderTablet) : null;
    const mobile = i.panelOrderMobile ? partsOf(i.panelOrderMobile) : null;
    i.tabOrders.forEach((own, idx) => {
      const p = `${scope} [id="${i.id}-p${idx}"]`;
      out.push(orderRules(p, partsOf(own || i.panelOrder)));
      if (own) return;
      if (tablet) out.push(`@media (max-width:1023px){${orderRules(p, tablet)}}`);
      if (mobile) out.push(`@media (max-width:767px){${orderRules(p, mobile)}}`);
    });
  }
  return out.join("");
}
