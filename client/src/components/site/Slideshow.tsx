/**
 * Presentación de diapositivas (portada) de la web de la empresa. Sin dependencias:
 *   - transición de deslizamiento o fundido; avance automático opcional con su intervalo;
 *   - flechas, indicadores, gesto táctil (deslizar) y teclado (flechas izquierda y derecha);
 *   - el avance automático se pausa al pasar el ratón, al enfocar o al tocar, y no existe si la persona prefiere
 *     menos movimiento; en el editor tampoco avanza solo (`editing`);
 *   - imagen específica para móvil opcional; la primera imagen se carga al momento y el resto, sin bloquear.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SlideItem } from "@shared/pageBlocks";
import type { PartStyles } from "@shared/studio/parts";
import { IMAGE_SIZES, responsiveImage } from "@shared/studio/responsiveImage";
import { prefersReducedMotion } from "./Carousel";
import { MobileSource } from "./MobileSource";

const HEIGHT: Record<string, string> = {
  s: "min-h-[340px] md:min-h-[420px]",
  m: "min-h-[440px] md:min-h-[540px]",
  l: "min-h-[520px] md:min-h-[660px]",
  full: "min-h-[560px] md:min-h-[calc(100svh-5rem)]",
};
const OVERLAY: Record<string, string> = { none: "", light: "bg-black/25", medium: "bg-black/45", strong: "bg-black/65" };
const H_ALIGN: Record<string, string> = { left: "items-start text-left", center: "items-center text-center mx-auto", right: "items-end text-right ml-auto" };
/** Punto focal de la imagen: encuadre (object-position) y origen del acercamiento */
const FOCUS: Record<string, string> = { center: "50% 50%", top: "50% 15%", bottom: "50% 85%", left: "15% 50%", right: "85% 50%" };
const V_ALIGN: Record<string, string> = { top: "justify-start", center: "justify-center", bottom: "justify-end" };

export interface SlideshowProps {
  slides: SlideItem[];
  height: string;
  transition: "slide" | "fade";
  autoplay: boolean;
  intervalMs: number;
  arrows: boolean;
  dots: boolean;
  overlay: string;
  /** Oscurecido exacto 0–100 % (manda sobre `overlay`) */
  overlayPct?: number;
  /** Acercamiento lento y continuo de la imagen de la diapositiva activa */
  zoom?: boolean;
  /** Intensidad (%) y duración (s) del acercamiento */
  zoomAmount?: number;
  zoomSeconds?: number;
  editing?: boolean;
  /** Ajustes propios de las partes del bloque (imagen de fondo y velo de cada diapositiva) */
  parts?: PartStyles;
  /** En el editor: la diapositiva en la que se está trabajando, y aviso cuando se navega sobre la página */
  activeIndex?: number;
  onIndexChange?: (index: number) => void;
  /** Contenido de cada diapositiva (títulos y botones), lo pinta quien la usa */
  renderContent: (slide: SlideItem, index: number) => ReactNode;
}

/**
 * ES-046: una diapositiva suelta (imagen, velo y contenido) para usarla dentro del carrusel profesional. Alto mínimo como el de la
 * presentación; el contenido se centra con el mismo reparto de siempre.
 */
export function SlideFrame({ slide: s, index: i, overlay, overlayPct, parts, height, renderContent, zoom, zoomAmount = 9, zoomSeconds = 20, active, sizes }: { /** BE-04: espacio real de la diapositiva; con él la imagen propia ofrece variantes (srcset) */ sizes?: string; slide: SlideItem; index: number; overlay: string; overlayPct?: number; zoom?: boolean; zoomAmount?: number; zoomSeconds?: number; active?: boolean; parts?: PartStyles; height: string; renderContent: (slide: SlideItem, index: number) => ReactNode }) {
  const part = parts?.[`slides.${i}.imageUrl`];
  return (
    <div className={cn("relative flex flex-col overflow-hidden bg-slate-900 text-white", height === "custom" ? "" : HEIGHT[height] ?? HEIGHT.l)} data-qr-height>
      {s.imageUrl && !part?.hidden ? (
        <picture>
          {s.mobileImageUrl && <source media="(max-width: 767px)" srcSet={s.mobileImageUrl} />}
          <img key={zoom ? (active ? "on" : "off") : undefined} data-qs-frame={i} data-part={part ? `slides.${i}.imageUrl` : undefined} {...(sizes ? responsiveImage(s.imageUrl, sizes) : { src: s.imageUrl })} alt={s.imageAlt} className={cn("absolute inset-0 h-full w-full object-cover", zoom && "slide-zoom", zoom && active && "slide-zoom-active slide-zoom-t0")} style={{ objectPosition: FOCUS[s.focus ?? "center"], ...(zoom ? ({ transformOrigin: FOCUS[s.focus ?? "center"], animationDuration: `${zoomSeconds}s`, "--zoom-to": 1 + zoomAmount / 100 } as CSSProperties) : null) }} loading={i === 0 ? "eager" : "lazy"} decoding="async" draggable={false} />
        </picture>
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-primary via-primary/80 to-slate-900" aria-hidden />
      )}
      {s.imageUrl && !part?.hidden && (OVERLAY[overlay] || part?.veil || overlayPct !== undefined) && <div data-veil={`slides.${i}.imageUrl`} className={cn("absolute inset-0", overlayPct === undefined && OVERLAY[overlay])} style={overlayPct !== undefined ? { backgroundColor: `rgba(0,0,0,${overlayPct / 100})` } : undefined} aria-hidden />}
      <div className={cn("container relative flex flex-1 flex-col py-16 md:py-20", V_ALIGN[s.valign] ?? V_ALIGN.center)}>
        <div data-qr-box className={cn("flex max-w-2xl flex-col gap-4", H_ALIGN[s.align] ?? H_ALIGN.left)}>{renderContent(s, i)}</div>
      </div>
    </div>
  );
}

export function Slideshow({ slides, height, transition, autoplay, intervalMs, arrows, dots, overlay, overlayPct, zoom, zoomAmount = 9, zoomSeconds = 20, editing, parts, activeIndex, onIndexChange, renderContent }: SlideshowProps) {
  const [index, setIndex] = useState(activeIndex ?? 0);
  const [paused, setPaused] = useState(false);
  // Botón de detener/reanudar el avance automático (WCAG 2.2.2)
  // null: automático (se detiene con el ratón/foco); true: detenido por la persona; false: reanudado por la persona
  const [stopped, setStopped] = useState<boolean | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const n = slides.length;
  // Zoom por diapositiva: la activa arranca el suyo (alternando dos animaciones para reiniciarlo) y la que sale lo termina durante el fundido
  const zoomState = useRef({ index, prev: -1, tick: 0 });
  if (zoomState.current.index !== index) zoomState.current = { index, prev: zoomState.current.index, tick: zoomState.current.tick + 1 };
  const zs = zoomState.current;
  const go = useCallback((i: number) => {
    const to = ((i % n) + n) % n;
    setIndex(to);
    onIndexChange?.(to);
  }, [n, onIndexChange]);

  useEffect(() => {
    if (activeIndex !== undefined && activeIndex < n) setIndex(activeIndex);
  }, [activeIndex, n]);

  useEffect(() => {
    if (index >= n) setIndex(0);
  }, [n, index]);

  useEffect(() => {
    if (!autoplay || editing || stopped === true || (stopped === null && paused) || n < 2 || prefersReducedMotion()) return;
    const t = setTimeout(() => go(index + 1), intervalMs);
    return () => clearTimeout(t);
  }, [autoplay, editing, stopped, paused, n, index, intervalMs, go]);

  if (!n) return null;
  const fade = transition === "fade";
  return (
    <section
      data-qr-height
      className={cn("relative overflow-hidden bg-slate-900 text-white", height === "custom" ? "" : HEIGHT[height] ?? HEIGHT.l, height === "full" && "hero-full")}
      role="region"
      aria-roledescription="presentación"
      aria-label="Presentación de diapositivas"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(index + 1);
        else if (e.key === "ArrowLeft") go(index - 1);
      }}
      onTouchStart={(e) => {
        setPaused(true);
        touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }}
      onTouchEnd={(e) => {
        const t0 = touch.current;
        touch.current = null;
        if (!t0) return;
        const dx = e.changedTouches[0].clientX - t0.x;
        const dy = e.changedTouches[0].clientY - t0.y;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(index + (dx < 0 ? 1 : -1));
      }}
    >
      <div
        aria-live={autoplay && !editing && stopped !== true ? "off" : "polite"}
        className={cn("absolute inset-0", !fade && "flex transition-transform duration-700 ease-out motion-reduce:transition-none")}
        style={fade ? undefined : { transform: `translateX(-${index * 100}%)` }}
      >
        {slides.map((s, i) => {
          const active = i === index;
          return (
            <div
              key={i}
              role="group"
              aria-roledescription="diapositiva"
              aria-label={`${i + 1} de ${n}`}
              aria-hidden={!active}
              inert={!active || undefined}
              className={cn(
                "relative h-full w-full shrink-0",
                fade && "absolute inset-0 transition-opacity duration-700 motion-reduce:transition-none",
                fade && (active ? "opacity-100" : "pointer-events-none opacity-0"),
              )}
            >
              {s.imageUrl && !parts?.[`slides.${i}.imageUrl`]?.hidden ? (
                <picture>
                  {s.mobileImageUrl && <MobileSource src={s.mobileImageUrl} />}
                  <img
                    data-qs-frame={i}
                    data-part={parts?.[`slides.${i}.imageUrl`] ? `slides.${i}.imageUrl` : undefined}
                    {...responsiveImage(s.imageUrl, IMAGE_SIZES.cover)}
                    alt={s.imageAlt}
                    className={cn("absolute inset-0 h-full w-full object-cover", zoom && "slide-zoom", zoom && active && `slide-zoom-active slide-zoom-t${zs.tick % 2}`, zoom && !active && i === zs.prev && `slide-zoom-active slide-zoom-t${(zs.tick + 1) % 2}`)}
                    style={{
                      objectPosition: FOCUS[s.focus ?? "center"],
                      ...(zoom ? ({ transformOrigin: FOCUS[s.focus ?? "center"], animationDuration: `${zoomSeconds}s`, "--zoom-to": 1 + zoomAmount / 100 } as CSSProperties) : null),
                    }}
                    loading={i === 0 ? "eager" : "lazy"} decoding="async" />
                </picture>
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-primary via-primary/80 to-slate-900" aria-hidden />
              )}
              {s.imageUrl && !parts?.[`slides.${i}.imageUrl`]?.hidden && (OVERLAY[overlay] || parts?.[`slides.${i}.imageUrl`]?.veil || overlayPct !== undefined) && (
                <div data-veil={`slides.${i}.imageUrl`} className={cn("absolute inset-0", overlayPct === undefined && OVERLAY[overlay])} style={overlayPct !== undefined ? { backgroundColor: `rgba(0,0,0,${overlayPct / 100})` } : undefined} aria-hidden />
              )}
              <div className={cn("container relative flex h-full flex-col py-16 md:py-20", V_ALIGN[s.valign] ?? V_ALIGN.center)}>
                <div data-qr-box className={cn("flex max-w-2xl flex-col gap-4", H_ALIGN[s.align] ?? H_ALIGN.left)}>{renderContent(s, i)}</div>
              </div>
            </div>
          );
        })}
      </div>
      {n > 1 && arrows && (
        <>
          <button
            type="button"
            aria-label="Diapositiva anterior"
            onClick={() => go(index - 1)}
            className="absolute left-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white shadow-md ring-1 ring-white/70 backdrop-blur transition hover:bg-black/75 md:left-6"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            aria-label="Diapositiva siguiente"
            onClick={() => go(index + 1)}
            className="absolute right-3 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white shadow-md ring-1 ring-white/70 backdrop-blur transition hover:bg-black/75 md:right-6"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        </>
      )}
      {n > 1 && autoplay && !editing && !prefersReducedMotion() && (
        <button
          type="button"
          onClick={() => setStopped((v) => v !== true)}
          aria-pressed={stopped === true}
          aria-label={stopped === true ? "Reanudar el avance automático" : "Detener el avance automático"}
          className="absolute bottom-4 right-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white shadow-md ring-1 ring-white/70 backdrop-blur transition hover:bg-black/75 md:right-6"
        >
          {stopped === true ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
        </button>
      )}
      {n > 1 && dots && (
        <div className="absolute inset-x-0 bottom-5 z-10 flex justify-center gap-4" role="tablist" aria-label="Diapositivas">
          {slides.map((_, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Ir a la diapositiva ${i + 1}`}
              onClick={() => go(i)}
              className={cn("relative h-2.5 rounded-full shadow-[0_0_0_1px_rgba(0,0,0,.45)] transition-all before:absolute before:-inset-2 before:content-[''] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white", i === index ? "w-8 bg-white" : "w-2.5 bg-white/50 hover:bg-white/80")}
            />
          ))}
        </div>
      )}
    </section>
  );
}
