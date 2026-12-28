/** Elephant Studio: visualización de espacios del bloque seleccionado (ES-010). Parte pura: cajas a dibujar sobre el lienzo. */
export interface BoxMeasure {
  /** Posición y tamaño visibles del bloque dentro del lienzo, sin zoom */
  left: number; top: number; width: number; height: number;
  padding: [number, number, number, number]; margin: [number, number, number, number]; // arriba, derecha, abajo, izquierda
}
export interface Zone { kind: "margin" | "padding"; left: number; top: number; width: number; height: number }

/** Cuatro franjas por cada espacio (arriba, derecha, abajo, izquierda), ya con el zoom aplicado. Franjas de 0 px no se dibujan. */
export function spacingZones(b: BoxMeasure, scale: number): Zone[] {
  const s = (n: number) => n * scale;
  const out: Zone[] = [];
  const [mt, mr, mb, ml] = b.margin.map((v) => Math.max(0, v)) as [number, number, number, number];
  const [pt, pr, pb, pl] = b.padding.map((v) => Math.max(0, v)) as [number, number, number, number];
  const L = s(b.left), T = s(b.top), W = s(b.width), H = s(b.height);
  const add = (kind: Zone["kind"], left: number, top: number, width: number, height: number) => { if (width > 0.5 && height > 0.5) out.push({ kind, left, top, width, height }); };
  // margen: alrededor de la caja
  add("margin", L - s(ml), T - s(mt), W + s(ml) + s(mr), s(mt));
  add("margin", L - s(ml), T + H, W + s(ml) + s(mr), s(mb));
  add("margin", L - s(ml), T, s(ml), H);
  add("margin", L + W, T, s(mr), H);
  // relleno: dentro de la caja
  add("padding", L, T, W, s(pt));
  add("padding", L, T + H - s(pb), W, s(pb));
  add("padding", L, T + s(pt), s(pl), Math.max(0, H - s(pt) - s(pb)));
  add("padding", L + W - s(pr), T + s(pt), s(pr), Math.max(0, H - s(pt) - s(pb)));
  return out;
}
