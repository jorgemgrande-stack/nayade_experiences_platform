/** Elephant Studio: medidas efectivas de un bloque en el lienzo (ES-030). Parte pura: da forma a lo que midió el navegador. */
export interface RawMeasures {
  width: number; height: number;
  padding: [number, number, number, number]; margin: [number, number, number, number]; // arriba, derecha, abajo, izquierda
  fontSize: number; lineHeight: number | null; fontWeight: string;
  maxWidth: string; position: string; display: string;
  /** Ancho de la caja que lo contiene (para explicar por qué no crece más) */
  parentWidth: number | null;
}

const px = (n: number) => `${Math.round(n * 10) / 10} px`;
const sides = (v: [number, number, number, number]) => (v.every((x) => x === v[0]) ? px(v[0]) : v.map((x) => Math.round(x * 10) / 10).join(" · ") + " px");

export interface MeasureRow { label: string; value: string }

/** Filas legibles (las etiquetas se traducen en el editor). */
export function measureRows(m: RawMeasures): MeasureRow[] {
  const rows: MeasureRow[] = [
    { label: "Tamaño visible", value: `${Math.round(m.width)} × ${Math.round(m.height)} px` },
    { label: "Relleno interior", value: sides(m.padding) },
    { label: "Margen exterior", value: sides(m.margin) },
    { label: "Letra", value: `${px(m.fontSize)}${m.lineHeight ? ` · ${px(m.lineHeight)}` : ""} · ${m.fontWeight}` },
  ];
  if (m.maxWidth && m.maxWidth !== "none") rows.push({ label: "Ancho máximo", value: m.maxWidth });
  return rows;
}

/** Por qué un bloque no ocupa más ancho: sin jerga, o null si no hay límite que explicar. */
export function widthLimit(m: RawMeasures): "max" | "parent" | null {
  if (m.maxWidth && m.maxWidth !== "none") return "max";
  if (m.parentWidth && m.width < m.parentWidth - 2) return "parent";
  return null;
}
