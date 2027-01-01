/**
 * Borrador privado de «Cabecera y pie» (lógica pura; la persistencia está en server/studioChromeDraftDb.ts).
 *
 * Es OPCIONAL: sin borrador todo se comporta como siempre (cada guardado se publica al momento). Con borrador, los cambios
 * de la cabecera y el pie se acumulan aquí (solo lo que difiere de lo publicado) y la web no cambia hasta publicarlo.
 */

/** Ajustes que admite el borrador: los que edita «Cabecera y pie» y las partes pulsadas en el lienzo. El estilo global no entra. */
export const CHROME_DRAFT_KEYS = [
  "site_back_to_top", "site_back_to_top_side", "studio_site_ui", "site_header_cta", "site_header_cta_label", "site_header_cta_url",
  "site_header_style", "site_header_tone", "site_header_cta_text", "site_header_logo_light", "site_footer_style", "site_footer_text",
  "site_footer_contact", "site_footer_phone", "site_footer_social", "site_footer_payments", "site_finish", "site_header_cart",
  "site_header_brand", "site_header_phone", "site_header_contact", "site_header_overlay", "site_header_social", "site_header_bg_color",
  "site_header_text_color", "site_footer_bg_color", "site_footer_text_color", "site_chrome_parts",
] as const;

export const isChromeDraftKey = (k: string): boolean => (CHROME_DRAFT_KEYS as readonly string[]).includes(k);

/** Un ajuste vacío equivale a su valor de serie: el editor envía el valor de serie y no debe contar como cambio. */
const DEFAULTS: Readonly<Record<string, string>> = {
  site_header_cta: "auto", site_header_style: "classic", site_header_tone: "dark", site_header_cta_text: "keep", site_footer_style: "dark",
  site_finish: "standard", site_footer_contact: "true", site_footer_phone: "true", site_header_cart: "true", site_header_brand: "logo_name",
  site_header_phone: "false", site_header_contact: "true", site_header_overlay: "false", site_header_social: "false",
  site_back_to_top: "false", site_back_to_top_side: "right",
};
export const sameChromeValue = (key: string, a: string, b: string): boolean => (a || DEFAULTS[key] || "") === (b || DEFAULTS[key] || "");

export type MenuZone = "header" | "footer";
export const MENU_ZONES: readonly MenuZone[] = ["header", "footer"];

/** Un enlace de menú. Los que solo existen en el borrador llevan identificador negativo. */
export interface MenuEntry {
  id: number;
  parentId: number | null;
  label: string;
  url: string | null;
  target: "_self" | "_blank";
  sortOrder: number;
  isActive: boolean;
}

export const MENU_FIELDS = ["parentId", "label", "url", "target", "sortOrder", "isActive"] as const;

export const toMenuEntry = (r: { id: number; parentId?: number | null; label: string; url?: string | null; target?: string | null; sortOrder: number; isActive: boolean }): MenuEntry =>
  ({ id: r.id, parentId: r.parentId ?? null, label: r.label, url: r.url ?? null, target: r.target === "_blank" ? "_blank" : "_self", sortOrder: r.sortOrder, isActive: !!r.isActive });

export const sameEntry = (a: MenuEntry, b: MenuEntry): boolean => MENU_FIELDS.every((f) => a[f] === b[f]);

/**
 * Fusión a tres bandas: lo que se cambió en el borrador (respecto a `base`, la copia de lo publicado cuando se tocó)
 * gana; lo demás sigue como esté publicado AHORA (p. ej. una página que cambió de dirección). Los identificadores de
 * los enlaces existentes se conservan siempre (de ellos cuelgan las traducciones).
 */
export function mergeMenu(live: readonly MenuEntry[], base: readonly MenuEntry[], draft: readonly MenuEntry[]): MenuEntry[] {
  const inBase = new Map(base.map((e) => [e.id, e]));
  const inDraft = new Map(draft.map((e) => [e.id, e]));
  let out: MenuEntry[] = [];
  for (const l of live) {
    const b = inBase.get(l.id);
    if (!b) { out.push(l); continue; } // publicado después: se respeta
    const d = inDraft.get(l.id);
    if (!d) continue; // quitado en el borrador
    const next = { ...l } as unknown as Record<string, unknown>;
    for (const f of MENU_FIELDS) if (d[f] !== b[f]) next[f] = d[f];
    out.push(next as unknown as MenuEntry);
  }
  for (const d of draft) if (d.id < 0 && !inBase.has(d.id)) out.push(d);
  // Los enlaces que cuelgan de uno quitado se van con él (como al borrar en vivo)
  const kept = new Set(out.map((e) => e.id));
  const gone = new Set([...base.map((e) => e.id), ...draft.map((e) => e.id)].filter((id) => !kept.has(id)));
  for (let changed = true; changed; ) {
    changed = false;
    out = out.filter((e) => {
      if (e.parentId === null || !gone.has(e.parentId)) return true;
      gone.add(e.id);
      changed = true;
      return false;
    });
  }
  return out.sort((a, b) => a.sortOrder - b.sortOrder);
}
