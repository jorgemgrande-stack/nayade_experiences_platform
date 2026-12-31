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
const orderRules = (scope: string, order: string[]) => order.map((k, i) => `${scope} [data-tab-part="${k}"]{order:${i}}`).join("");

/** Selector de respaldo: automático (de serie), siempre o nunca. */
export const TAB_FALLBACK_MODES = [
  { value: "auto", label: "Automático: solo si ninguna regla de interacciones elige estas pestañas" },
  { value: "always", label: "Siempre donde el selector esté oculto" },
  { value: "never", label: "Nunca" },
] as const;

const DEV_OF_DEVICE: Record<string, TabDevice> = { desktop: "d", tablet: "t", mobile: "m" };

/**
 * «Otro mecanismo» de selección (ES-038) para el modo automático: una regla de interacciones de la página con una acción
 * «Seleccionar pestaña» que apunte a este bloque, o que escriba su estado `tab:<bloque>` (setState/toggleState). Cuenta en los
 * dispositivos en los que la regla se aplica (sin dispositivos = todos). No se puede saber si el elemento que dispara la regla
 * está visible en ese dispositivo: si el diseñador lo oculta en móvil, debe elegir «Siempre».
 */
export function tabAltMechanismDevices(rules: ReadonlyArray<{ devices?: ReadonlyArray<string>; do: ReadonlyArray<{ kind: string; target?: string; key?: string }> }>, blockId: string): TabDevice[] {
  const found = new Set<TabDevice>();
  for (const r of rules) {
    if (!r.do.some((a) => (a.kind === "selectTab" && a.target === blockId) || ((a.kind === "setState" || a.kind === "toggleState") && a.key === `tab:${blockId}`))) continue;
    const devs = r.devices && r.devices.length ? r.devices.map((x) => DEV_OF_DEVICE[x]).filter(Boolean) : (["d", "t", "m"] as TabDevice[]);
    devs.forEach((x) => found.add(x));
  }
  return (["d", "t", "m"] as const).filter((x) => found.has(x));
}

/** Dispositivos donde se muestra el desplegable de respaldo. */
export function fallbackDevices(selector: unknown, hidden: unknown, mode: unknown, covered: ReadonlyArray<TabDevice>): TabDevice[] {
  if (selector === "hide" || mode === "never") return [];
  const h = hiddenDevices(selector, hidden);
  return mode === "always" ? h : h.filter((x) => !covered.includes(x));
}

export interface TabOrderInput { panelOrder?: string; panelOrderTablet?: string; panelOrderMobile?: string }
export interface TabItemOrderInput { order?: string; orderTablet?: string; orderMobile?: string; side?: boolean }

/** ¿Hay orden por dispositivo, global o de alguna pestaña? (entonces cada parte lleva `data-tab-part`) */
export const hasDeviceOrder = (d: TabOrderInput, items: ReadonlyArray<{ orderTablet?: string; orderMobile?: string }> = []) =>
  !!(d.panelOrderTablet || d.panelOrderMobile || items.some((t) => t.orderTablet || t.orderMobile));

/** Orden efectivo de una pestaña por dispositivo: el propio (móvil → tableta → escritorio) y, si falta, el general con la misma herencia. */
export function effectiveOrders(g: TabOrderInput, t: TabItemOrderInput): { d: string[]; t: string[]; m: string[] } {
  const gd = g.panelOrder, gt = g.panelOrderTablet || gd, gm = g.panelOrderMobile || gt;
  const d = t.order || gd, tt = t.orderTablet || t.order || gt, m = t.orderMobile || t.orderTablet || t.order || gm;
  return { d: partsOf(d), t: partsOf(tt), m: partsOf(m) };
}

export interface TabResponsiveInput extends TabOrderInput {
  id: string;
  selector?: string; selectorHidden?: string; selectorFallback?: string;
  /** Dispositivos con otro mecanismo de selección (ver tabAltMechanismDevices) */
  covered?: ReadonlyArray<TabDevice>;
  items: ReadonlyArray<TabItemOrderInput>;
}

const sideRules = (scope: string, o: string[]) => {
  const first = o.indexOf("image") <= o.indexOf("text");
  return `${scope} [data-side="image"]{order:${first ? 0 : 1}}${scope} [data-side="rest"]{order:${first ? 1 : 0}}`;
};

/**
 * CSS por dispositivo. Vacío si no hay ajustes por dispositivo (la página no cambia).
 * Con el selector oculto en un dispositivo aparece un desplegable de respaldo según `selectorFallback`.
 */
export function tabResponsiveCss(i: TabResponsiveInput): string {
  const scope = `:root [data-tabs="${i.id}"]`;
  const out: string[] = [];
  const hidden = i.selector === "hide" ? [] : hiddenDevices(i.selector, i.selectorHidden);
  if (hidden.length) {
    const fb = fallbackDevices(i.selector, i.selectorHidden, i.selectorFallback, i.covered ?? []);
    if (fb.length) out.push(`${scope} [data-tabs-fb]{display:none}`);
    for (const dev of hidden) {
      out.push(`@media ${MEDIA[dev]}{${scope} [data-tabs-list]{display:none}${scope} [data-tabs-wrap]{grid-template-columns:minmax(0,1fr)}${fb.includes(dev) ? `${scope} [data-tabs-fb]{display:block}` : ""}}`);
    }
  }
  if (hasDeviceOrder(i, i.items)) {
    i.items.forEach((it, idx) => {
      const p = `${scope} [id="${i.id}-p${idx}"]`;
      const e = effectiveOrders(i, it);
      out.push(orderRules(p, e.d));
      if (it.side) out.push(sideRules(p, e.d));
      if (e.t.join() !== e.d.join()) out.push(`@media (max-width:1023px){${orderRules(p, e.t)}${it.side ? sideRules(p, e.t) : ""}}`);
      if (e.m.join() !== e.t.join()) out.push(`@media (max-width:767px){${orderRules(p, e.m)}${it.side ? sideRules(p, e.m) : ""}}`);
    });
  }
  return out.join("");
}
