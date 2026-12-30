/**
 * BE-17: reparto del ancho de la barra superior de Elephant Studio.
 *
 * El navegador no avisa de que los controles no caben: la barra desbordaba por la derecha y cortaba «Volver a publicar».
 * Esta lógica pura decide, según el ancho REAL de la barra (no el de la ventana), qué herramientas secundarias quedan en
 * línea, cuáles con etiqueta y cuáles pasan al menú «Más opciones». Las acciones principales (Guardar, Vista previa,
 * Publicar, estado de los cambios y «Más opciones») nunca entran en el reparto: están siempre reservadas.
 */

/** Herramientas secundarias del centro de la barra (en orden de prioridad: la primera es la última en irse al menú). */
export const HEADER_TOOL_ORDER = ["compose", "zoom", "production", "spacing", "width", "overflow", "responsive", "reference", "focus", "mode"] as const;
export type HeaderToolId = (typeof HEADER_TOOL_ORDER)[number];

/** Acciones principales: reservadas, jamás van al menú ni quedan fuera. */
export const HEADER_CORE_ACTIONS = ["save", "preview", "publish", "status", "more"] as const;

export interface HeaderToolSpec {
  /** Ancho (px) en forma de icono, con margen para el hueco entre controles */
  icon: number;
  /** Ancho (px) extra al mostrar la etiqueta (medido con el texto más largo entre español y alemán); 0 = sin forma con etiqueta */
  label: number;
}

/** Anchos conservadores (fuente de 12-14 px, español y alemán). */
export const HEADER_TOOL_SPECS: Record<HeaderToolId, HeaderToolSpec> = {
  compose: { icon: 44, label: 190 },
  zoom: { icon: 140, label: 0 },
  production: { icon: 44, label: 160 },
  spacing: { icon: 44, label: 70 },
  width: { icon: 118, label: 0 },
  overflow: { icon: 44, label: 80 },
  responsive: { icon: 44, label: 100 },
  reference: { icon: 44, label: 90 },
  focus: { icon: 44, label: 0 },
  mode: { icon: 196, label: 0 },
};

/** Bloque imprescindible del centro: deshacer, rehacer y selector de dispositivo (con huecos y separador) */
export const HEADER_ESSENTIAL_WIDTH = 216;

export interface HeaderPlan {
  inline: HeaderToolId[];
  menu: HeaderToolId[];
  labeled: HeaderToolId[];
  used: number;
}

/**
 * @param available ancho (px) del grupo central de la barra
 */
export function planHeaderTools(available: number, essential = HEADER_ESSENTIAL_WIDTH): HeaderPlan {
  const room = Math.max(0, Math.floor(available)) - essential;
  const inline: HeaderToolId[] = [];
  let used = 0;
  let full = false;
  for (const id of HEADER_TOOL_ORDER) {
    const w = HEADER_TOOL_SPECS[id].icon;
    if (!full && used + w <= room) {
      inline.push(id);
      used += w;
    } else {
      full = true; // orden estable: tras el primero que no cabe, el resto va al menú
    }
  }
  const labeled: HeaderToolId[] = [];
  for (const id of inline) {
    const extra = HEADER_TOOL_SPECS[id].label;
    if (extra > 0 && used + extra <= room) {
      labeled.push(id);
      used += extra;
    }
  }
  return { inline, menu: HEADER_TOOL_ORDER.filter((id) => !inline.includes(id)), labeled, used: used + essential };
}

/** Etiquetas de las acciones principales según el ancho de la barra (nunca desaparecen: sin etiqueta quedan como icono con nombre accesible) */
export function headerActionLabels(headerWidth: number): { publish: boolean; saveAndPreview: boolean; status: boolean; studioName: boolean } {
  return {
    publish: headerWidth >= 1200,
    saveAndPreview: headerWidth >= 1760,
    status: headerWidth >= 1400 || headerWidth < 1024,
    studioName: headerWidth >= 1760,
  };
}
