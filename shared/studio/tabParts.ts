/** Partes del interior de una pestaña, en su orden de serie (ES-039): se pueden reordenar por bloque y por pestaña. */
export const TAB_PARTS = [
  { value: "image", label: "Imagen" }, { value: "title", label: "Título del panel" }, { value: "text", label: "Descripción" },
  { value: "bullets", label: "Puntos destacados" }, { value: "badge", label: "Etiquetas" }, { value: "link", label: "Enlace" },
] as const;
export const TAB_PARTS_DEFAULT = TAB_PARTS.map((p) => p.value).join(",");
