/**
 * Elephant Studio: detección de desbordes en la vista activa del lienzo (ES-021). La parte pura: recibe medidas ya tomadas
 * (el lienzo las mide) y decide qué avisar. Solo avisa; nunca bloquea ni toca el contenido.
 */

export interface OverflowSample {
  /** Bloque de primer nivel que contiene el elemento */
  blockId: string;
  /** Anchura de la caja que se ve (offsetWidth) */
  width: number;
  /** Posición izquierda y derecha respecto al borde de la página */
  left: number;
  right: number;
  /** Anchura del contenido real (scrollWidth) de la caja */
  scrollWidth: number;
  /** El elemento hace scroll a propósito (carrusel, tabla…): su contenido interno no cuenta */
  scrolls: boolean;
  /** Una imagen cuya forma natural no es la que se pinta (deformada) */
  distorted?: boolean;
  /** BE-11: texto solo para lectores de pantalla (o dentro de uno): no es contenido visible y no cuenta */
  hidden?: boolean;
}

/** `overlap` (ES-047): dos bloques que no están uno dentro del otro se pisan (lo detecta el informe del lienzo, no el aviso de publicar). */
export type OverflowKind = "page" | "block" | "outside" | "distorted" | "overlap";
export interface OverflowIssue { blockId: string; kind: OverflowKind; by: number }

/** Margen de tolerancia en píxeles: los redondeos del navegador no son un desborde. */
export const OVERFLOW_TOLERANCE = 2;

/**
 * `viewport` = anchura visible de la página; `pageScrollWidth` = anchura real del documento.
 * Devuelve como mucho un aviso por bloque y tipo, ordenados por gravedad.
 */
export function overflowIssues(samples: OverflowSample[], viewport: number, pageScrollWidth: number): OverflowIssue[] {
  samples = samples.filter((s) => !s.hidden);
  const out = new Map<string, OverflowIssue>();
  const put = (i: OverflowIssue) => {
    const k = `${i.blockId}|${i.kind}`;
    const cur = out.get(k);
    if (!cur || i.by > cur.by) out.set(k, i);
  };
  const pageBy = Math.round(pageScrollWidth - viewport);
  if (pageBy > OVERFLOW_TOLERANCE) {
    // Culpables: los elementos que sobresalen por la derecha. Si no se identifica ninguno, el aviso va sin bloque.
    for (const s of samples) {
      const by = Math.round(s.right - viewport);
      if (!s.scrolls && by > OVERFLOW_TOLERANCE) put({ blockId: s.blockId, kind: "outside", by });
    }
    if (out.size === 0) put({ blockId: "", kind: "page", by: pageBy });
  }
  for (const s of samples) {
    const inner = Math.round(s.scrollWidth - s.width);
    if (!s.scrolls && inner > OVERFLOW_TOLERANCE && s.width > 0) put({ blockId: s.blockId, kind: "block", by: inner });
    if (s.distorted) put({ blockId: s.blockId, kind: "distorted", by: 0 });
  }
  return Array.from(out.values()).sort((a, b) => b.by - a.by);
}
