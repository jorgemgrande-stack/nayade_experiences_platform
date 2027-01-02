/**
 * Variantes de las fotos públicas de la empresa (CAP-19): `GET /files/<id>/<nombre>?w=960&f=webp`.
 *
 * Solo para ficheros PÚBLICOS de la empresa del host (la misma comprobación que el fichero original: otra empresa o un
 * fichero privado responden 404 antes de llegar aquí), solo JPEG, PNG, WebP o AVIF, solo los anchos de
 * `VARIANT_WIDTHS` (nadie pide tamaños arbitrarios) y sin ampliar. Se generan al pedirlas y quedan en una memoria
 * acotada; los navegadores y la CDN las guardan según `Cache-Control`. Sin metadatos EXIF ni GPS.
 * Si no se puede convertir (sharp no disponible, imagen dañada), se sirve el original: nunca falla la imagen.
 */
import { VARIANT_WIDTHS, type VariantFormat } from "../shared/studio/responsiveImage";

export const VARIANT_SOURCE_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp", "image/avif"]);
/** Por encima de este tamaño de original no se convierte en caliente (se sirve tal cual). */
export const VARIANT_MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const CACHE_MAX_BYTES = 48 * 1024 * 1024;
const CACHE_MAX_ENTRIES = 200;

export interface Variant {
  data: Buffer;
  contentType: string;
}

const cache = new Map<string, Variant>();
let cacheBytes = 0;

export const variantEtag = (sha256: string, width: number, format: VariantFormat) => `"${sha256}-${width}-${format}"`;

function remember(key: string, v: Variant) {
  if (v.data.length > CACHE_MAX_BYTES / 4) return;
  cache.set(key, v);
  cacheBytes += v.data.length;
  // El más antiguo primero (el orden de inserción del Map)
  for (const k of Array.from(cache.keys())) {
    if (cacheBytes <= CACHE_MAX_BYTES && cache.size <= CACHE_MAX_ENTRIES) break;
    const old = cache.get(k);
    cache.delete(k);
    cacheBytes -= old?.data.length ?? 0;
  }
}

/** La variante pedida, o null si no se puede (el llamador sirve el original). */
export async function makeVariant(input: { sha256: string; contentType: string; read: () => Promise<Buffer | null> }, width: number, format: VariantFormat): Promise<Variant | null> {
  if (!VARIANT_SOURCE_TYPES.has(input.contentType) || !(VARIANT_WIDTHS as readonly number[]).includes(width)) return null;
  const key = `${input.sha256}:${width}:${format}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const data = await input.read();
    if (!data || data.length > VARIANT_MAX_SOURCE_BYTES) return null;
    const { default: sharp } = await import("sharp");
    const base = sharp(data, { failOn: "error" }).rotate().resize({ width, withoutEnlargement: true });
    // Un PNG suele ser una captura, un logotipo o un dibujo: con la compresión de una foto, las letras y los bordes se emborronan
    const png = input.contentType === "image/png";
    const out = format === "avif" ? await base.avif({ quality: png ? 70 : 55 }).toBuffer() : await base.webp({ quality: png ? 92 : 80, alphaQuality: 100 }).toBuffer();
    const v: Variant = { data: out, contentType: format === "avif" ? "image/avif" : "image/webp" };
    remember(key, v);
    return v;
  } catch {
    return null;
  }
}

export function _clearVariantCache() {
  cache.clear();
  cacheBytes = 0;
}
