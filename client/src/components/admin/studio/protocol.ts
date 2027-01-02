/**
 * Elephant Studio: mensajes entre el editor y su lienzo.
 *
 * El lienzo es la propia web de la empresa (cabecera, pie, colores y tipografía) dentro de un marco del mismo
 * origen, para que el ancho de tableta o móvil active su diseño adaptable real. El editor le envía el documento y el
 * lienzo le devuelve lo que la persona hace sobre la página. Solo se aceptan mensajes del mismo origen y de la
 * ventana esperada (el marco o su editor).
 */
import type { Device, PageBlock } from "@shared/pageBlocks";
import type { WhatsappButtonConfig } from "@shared/whatsappButton";
import type { BlockVector } from "@shared/studio/vector";
import type { PartStyles } from "@shared/studio/parts";
import type { SiteTokens } from "./tokens";

export const STUDIO_CANVAS_PATH = "/admin/studio-lienzo";
/** Tipo de los datos que arrastra la biblioteca (módulo o sección prediseñada). */
export const DRAG_MIME = "application/x-elephant-studio";

/** edit/design: abrir el inspector en Contenido o Diseño; save: guardar en Mis diseños */
export type BlockAction = "duplicate" | "delete" | "up" | "down" | "edit" | "design" | "save";

/** Del editor al lienzo */
export type ToCanvas = {
  kind: "state";
  blocks: PageBlock[];
  selectedId: string | null;
  device: Device;
  tokens: SiteTokens;
  pageTitle: string;
  readOnly: boolean;
  /** «Ver como en producción»: los bloques ocultos en el dispositivo activo no se pintan (no ocupan espacio). Por defecto, se ven atenuados para poder administrarlos. */
  productionView?: boolean;
  /** Elemento del bloque en el que se trabaja (diapositiva, imagen, tarjeta…) */
  itemFocus: { blockId: string; index: number } | null;
  /** Parte seleccionada (titular, subtítulo, botón…) dentro del bloque seleccionado */
  selectedPart?: { blockId: string; key: string } | null;
  /** Ajustes de cabecera y pie (de toda la web, aún sin guardar si se editan) y la parte seleccionada */
  chromeParts?: PartStyles | null;
  chromeSelected?: string | null;
  /** Ruta pública de la página (alcance del botón de WhatsApp) y su configuración aún sin guardar, si se edita */
  pagePath: string;
  /** Migas de la página (para el bloque «Migas de pan», la cabecera y la franja superior) */
  pageCrumbs?: import("@/lib/pageCrumbs").PageCrumbs | null;
  whatsapp: { config: WhatsappButtonConfig; whatsapp: string } | null;
  /** Prueba de efectos: en marcha como en la web, o una orden de reproducir */
  fx?: { live: boolean; play: { nonce: number; blockId: string; step?: number; effectId?: string } | null };
  /** ES-037: capas ocultas SOLO en el editor (no se publican ni se guardan): no se pintan en el lienzo */
  editorHidden?: string[];
  /** ES-037: «Localizar en el lienzo»: lleva el bloque a la vista y lo resalta un momento (cada orden, un `nonce` nuevo) */
  locate?: { nonce: number; id: string } | null;
};

/** Del lienzo al editor */
export type FromCanvas =
  | { kind: "ready" }
  | { kind: "select"; id: string | null }
  | { kind: "text"; id: string; key: string; value: string }
  /** Se está escribiendo un texto sobre la página y aún no se ha confirmado (true) o ya se confirmó (false) */
  | { kind: "typing"; pending: boolean }
  /** Se ha navegado sobre la página hasta ese elemento del bloque */
  | { kind: "item"; id: string; index: number }
  /** Se ha pulsado una parte (texto) de un bloque: titular, subtítulo, botón… */
  | { kind: "part"; id: string; key: string }
  /** Se ha pulsado una parte de la cabecera o del pie (logotipo, navegación, teléfono, botón, enlaces) */
  | { kind: "chromePart"; key: string; menuItem?: number }
  | { kind: "whatsapp" }
  /** Elegir una imagen de la biblioteca multimedia para el campo `key` del bloque (pulsando la imagen o su hueco) */
  | { kind: "pickImage"; id: string; key: string }
  | { kind: "action"; id: string; action: BlockAction }
  /** `parent` null: la página; si no, la columna `col` de esa sección */
  | { kind: "drop"; payload: string; index: number; parent: string | null; col: number }
  | { kind: "move"; id: string; index: number; parent: string | null; col: number }
  | { kind: "navigate"; href: string }
  /** Abrir el selector rápido para añadir un módulo en ese sitio (el «+» entre bloques o una zona vacía) */
  | { kind: "addAt"; index: number; parent: string | null; col: number }
  | { kind: "key"; key: string; ctrl: boolean; shift: boolean }
  /** ES-037: Alt+clic: los bloques que hay bajo el puntero, del más interno al más externo */
  | { kind: "stack"; ids: string[] }
  /** ES-040: se han editado sobre el lienzo los gráficos vectoriales de una sección (valor completo de `vec`) */
  | { kind: "vec"; id: string; vec: BlockVector }
  /** ES-035: Mayús/Ctrl + clic: añade o quita el bloque de la selección múltiple */
  | { kind: "multi"; id: string };

export function isFromCanvas(v: unknown): v is FromCanvas {
  return !!v && typeof v === "object" && typeof (v as { kind?: unknown }).kind === "string" && (v as { studio?: unknown }).studio === 1;
}

export function isToCanvas(v: unknown): v is ToCanvas {
  return !!v && typeof v === "object" && (v as { kind?: unknown }).kind === "state" && (v as { studio?: unknown }).studio === 1;
}

/** Datos del arrastre: `module:<tipo>`, `preset:<clave>` o `block:<id>` (reordenar). */
/** `saved:<id>` es un bloque de «Mis bloques» (se inserta una copia). `global:<clave>` es un bloque global (se inserta VINCULADO, por referencia). */
export function parseDragPayload(p: string): { what: "module" | "preset" | "block" | "saved" | "global"; value: string } | null {
  const m = /^(module|preset|block|saved|global):([a-z0-9_-]{1,64})$/i.exec(p);
  return m ? { what: m[1] as "module" | "preset" | "block" | "saved" | "global", value: m[2] } : null;
}
