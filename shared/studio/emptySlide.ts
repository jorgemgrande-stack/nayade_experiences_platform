/**
 * Diapositivas vacías (decisión de Dirección, 30/12): se permiten mientras se edita, se avisa antes de publicar y la web publicada
 * no pinta las que no tienen nada, salvo que quien edita marque «Conservarla aunque esté vacía» (`keep: "on"`).
 * Nunca se borra ni se modifica el documento guardado: solo cambia lo que se muestra al publicar.
 * Contenido válido = texto, botones, fondo (imagen o color), imágenes, vídeos, gráficos y composiciones, aunque no haya texto.
 */
import { videoEmbedUrl } from "../videoEmbed";
import type { CarouselMedia, SlideItem } from "../pageBlocks";
import type { PartStyles } from "./parts";

const s = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** ¿Este HTML con formato dice algo? Texto visible, o un elemento gráfico (imagen, vídeo, audio, SVG, marco, línea). */
export function htmlHasContent(html: unknown): boolean {
  const h = s(html);
  if (!h) return false;
  if (/<(img|picture|video|audio|iframe|svg|canvas|hr|object|embed)\b/i.test(h)) return true;
  return h.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;|\u00a0/gi, " ").replace(/\s+/g, "").length > 0;
}

const plain = (v: unknown) => htmlHasContent(v);

/** Diapositiva de la presentación sin imagen, texto ni botones. */
export function slideshowSlideEmpty(sl: Partial<SlideItem> & { keep?: string }): boolean {
  if (sl.keep === "on") return false;
  if (s(sl.imageUrl) || s(sl.mobileImageUrl)) return false;
  if (plain(sl.eyebrow) || plain(sl.title) || plain(sl.text)) return false;
  if (s(sl.buttonLabel) || s(sl.button2Label)) return false;
  return true;
}

/** Elemento del carrusel de imágenes sin nada que mostrar (foto sin archivo, vídeo sin enlace válido, diapositiva libre en blanco). */
export function carouselItemEmpty(g: Partial<CarouselMedia> & { keep?: string }): boolean {
  if (g.keep === "on" && g.kind === "free") return false;
  if (g.kind === "free") return !(htmlHasContent(g.html) || s(g.url) || s(g.bg) || s(g.caption));
  if (g.kind === "video") return !videoEmbedUrl(s(g.videoUrl)) && !s(g.url);
  return !s(g.url);
}

/**
 * Lo que se publica de la presentación: sin las diapositivas vacías. Los estilos propios de cada parte (`slides.N.…`) se
 * renumeran para seguir a su diapositiva. Sin vacías devuelve lo mismo, sin copiar.
 */
export function publishedSlides(slides: SlideItem[], parts: PartStyles | undefined): { slides: SlideItem[]; parts: PartStyles | undefined; removed: number[] } {
  const keepIdx: number[] = [];
  const removed: number[] = [];
  slides.forEach((sl, i) => (slideshowSlideEmpty(sl) ? removed.push(i) : keepIdx.push(i)));
  if (!removed.length) return { slides, parts, removed };
  let np: PartStyles | undefined = parts;
  if (parts) {
    const map = new Map(keepIdx.map((o, n) => [o, n]));
    np = {} as PartStyles;
    for (const [k, v] of Object.entries(parts)) {
      const m = /^slides\.(\d+)\.(.+)$/.exec(k);
      if (!m) { (np as Record<string, unknown>)[k] = v; continue; }
      const n = map.get(Number(m[1]));
      if (n !== undefined) (np as Record<string, unknown>)[`slides.${n}.${m[2]}`] = v;
    }
  }
  return { slides: keepIdx.map((i) => slides[i]), parts: np, removed };
}
