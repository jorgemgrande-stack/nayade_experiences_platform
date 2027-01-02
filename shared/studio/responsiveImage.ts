/**
 * Imágenes adaptativas (CAP-19): `srcset` y `sizes` para las fotos propias de la empresa (`/files/<id>/<nombre>`), que el
 * servidor sirve redimensionadas y en WebP/AVIF con `?w=<ancho>&f=<formato>` (server/imageVariants.ts, solo ficheros públicos
 * de la propia empresa). Las imágenes de otra web, los SVG y los GIF se pintan como siempre, sin variantes.
 *
 * Lógica pura: sin red ni base de datos.
 */

/** Anchos que se ofrecen (px). Cualquier otro valor se ignora en el servidor: nadie puede pedir tamaños arbitrarios. */
export const VARIANT_WIDTHS = [480, 960, 1600, 2400] as const;
export const VARIANT_FORMATS = ["webp", "avif"] as const;
export type VariantFormat = (typeof VARIANT_FORMATS)[number];

const OWN_PUBLIC = /^((?:https?:\/\/[^/\s?#]+)?\/files\/[0-9a-z]{26}(?:\/[^?#\s"'<>]*)?)$/;
const RASTER = /\.(jpe?g|png|webp|avif)$/i;

/** ¿Es una foto propia (pública) de la que el servidor puede dar variantes? */
export function hasVariants(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const m = OWN_PUBLIC.exec(url.trim());
  if (!m) return false;
  const path = m[1].split("/").pop() ?? "";
  // Sin extensión conocida (p. ej. `/files/<id>` a secas) tampoco: no se sabe si es un SVG o un GIF
  return RASTER.test(path);
}

export function variantUrl(url: string, width: number, format: VariantFormat = "webp"): string {
  return `${url}?w=${width}&f=${format}`;
}

export interface ResponsiveImage {
  src: string;
  srcSet?: string;
  sizes?: string;
}

/**
 * Atributos de una imagen: `src` es siempre la original (respaldo y lo que ven los rastreadores sin `srcset`); con variantes
 * disponibles se añaden `srcSet` (WebP a 480, 960, 1600 y 2400) y `sizes`. `sizes` dice cuánto ocupa la imagen en pantalla.
 */
export function responsiveImage(url: string, sizes: string): ResponsiveImage {
  if (!hasVariants(url)) return { src: url };
  const base = url.trim();
  return { src: url, srcSet: VARIANT_WIDTHS.map((w) => `${variantUrl(base, w)} ${w}w`).join(", "), sizes };
}

/** `sizes` habituales. */
export const IMAGE_SIZES = {
  /** Ocupa todo el ancho (portadas, fondos) */
  full: "100vw",
  /** Imagen de contenido: ancho de página en móvil y hasta 1100 px en ordenador */
  content: "(max-width: 768px) 100vw, 1100px",
  /** Una columna de dos */
  half: "(max-width: 768px) 100vw, 50vw",
  /** Tarjeta de una rejilla de tres */
  card: "(max-width: 768px) 100vw, 400px",
  /** Miniatura de galería */
  thumb: "(max-width: 768px) 50vw, 360px",
  /** Fondo que rellena una caja más alta que ancha en el móvil: se recorta, así que necesita más píxeles que la pantalla */
  cover: "(max-width: 768px) 200vw, 100vw",
  /** Logotipos y carátulas pequeñas */
  logo: "160px",
  /** Fotos de persona redondas */
  avatar: "48px",
} as const;

/** `sizes` de una tarjeta según las columnas de su rejilla: con una o dos ocupa mucho más que con tres. */
export function cardSizes(columns: string | number | undefined): string {
  const n = Number(columns) || 3;
  return n <= 1 ? IMAGE_SIZES.content : n === 2 ? "(max-width: 768px) 100vw, 600px" : IMAGE_SIZES.card;
}

/** Lectura de `?w=&f=` en el servidor: solo valores de la lista; otra cosa = sin variante. */
export function parseVariantQuery(q: { w?: unknown; f?: unknown }): { width: number; format: VariantFormat } | null {
  const w = typeof q.w === "string" ? Number(q.w) : NaN;
  if (!(VARIANT_WIDTHS as readonly number[]).includes(w)) return null;
  const f = typeof q.f === "string" ? q.f.toLowerCase() : "webp";
  if (!(VARIANT_FORMATS as readonly string[]).includes(f)) return null;
  return { width: w, format: f as VariantFormat };
}

/** Dimensiones de una proporción elegida (para `width`/`height` y evitar saltos al cargar); `auto` no tiene. */
const RATIO_DIMS: Record<string, [number, number]> = { "1-1": [1200, 1200], "5-4": [1200, 960], "4-3": [1200, 900], "3-2": [1200, 800], "2-1": [1200, 600] };
export function ratioDimensions(ratio: string | undefined): { width: number; height: number } | null {
  const d = ratio ? RATIO_DIMS[ratio] : undefined;
  return d ? { width: d[0], height: d[1] } : null;
}
