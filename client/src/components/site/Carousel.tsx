/**
 * Carrusel de la web de la empresa (imágenes, tarjetas, opiniones, productos). Sin dependencias: desplazamiento
 * nativo con ajuste por elemento (funciona con el dedo, el ratón y el trackpad), flechas, indicadores, teclado y
 * avance automático opcional que se detiene al pasar el ratón, al tocar o al enfocar, y que nunca se activa si la
 * persona prefiere menos movimiento.
 */
import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { railOffset, railPage, railPages } from "@shared/railPagination";

/** Elementos a la vista por tamaño de pantalla (móvil, tableta, ordenador). */
export type PerView = { mobile: number; tablet: number; desktop: number };

const ITEM_WIDTH: Record<number, string> = { 1: "basis-full", 2: "basis-1/2", 3: "basis-1/3", 4: "basis-1/4" };
const ITEM_WIDTH_MD: Record<number, string> = { 1: "md:basis-full", 2: "md:basis-1/2", 3: "md:basis-1/3", 4: "md:basis-1/4" };
const ITEM_WIDTH_LG: Record<number, string> = { 1: "lg:basis-full", 2: "lg:basis-1/2", 3: "lg:basis-1/3", 4: "lg:basis-1/4" };

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function Carousel({ children, perView, label, autoplay = false, intervalMs = 5000, itemSeconds, className, activeIndex }: { children: ReactNode; perView: PerView; label: string; autoplay?: boolean; intervalMs?: number; /** CAP-10: segundos propios de cada elemento (por posición); sin dato, `intervalMs` */ itemSeconds?: Array<number | undefined>; className?: string; activeIndex?: number }) {
  const items = Children.toArray(children);
  const track = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [paused, setPaused] = useState(false);
  // Se renueva tras cada avance: el siguiente temporizador arranca aunque la posición no cambie
  const [beat, setBeat] = useState(0);
  // Fuera de la pantalla no avanza (nadie lo ve ni puede detenerlo)
  const [inView, setInView] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  // Botón de detener/reanudar el avance automático (WCAG 2.2.2): la decisión de la persona prevalece sobre el ratón y el foco
  // null: automático (se detiene con el ratón/foco); true: detenido por la persona; false: reanudado por la persona (ignora ratón y foco)
  const [stopped, setStopped] = useState<boolean | null>(null);

  const measure = useCallback(() => {
    const el = track.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setPages(railPages(scrollWidth, clientWidth));
    setPage(railPage(scrollLeft, scrollWidth, clientWidth));
  }, []);

  useEffect(() => {
    measure();
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, items.length]);

  const go = useCallback((p: number) => {
    const el = track.current;
    if (!el) return;
    const target = ((p % pages) + pages) % pages;
    el.scrollTo({
      left: railOffset(target, el.scrollWidth, el.clientWidth),
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [pages]);

  // En el editor: el elemento en el que se trabaja se trae a la vista (solo en horizontal, sin mover la página)
  useEffect(() => {
    const el = track.current;
    const item = activeIndex === undefined ? null : (el?.children[activeIndex] as HTMLElement | undefined);
    if (el && item) el.scrollTo({ left: item.offsetLeft - el.offsetLeft, behavior: "auto" });
  }, [activeIndex, items.length]);

  useEffect(() => {
    if (!autoplay || !inView || stopped === true || (stopped === null && paused) || pages < 2 || prefersReducedMotion()) return;
    // Cada elemento permanece sus propios segundos; el de la página actual decide cuándo pasa al siguiente
    const own = itemSeconds?.[Math.min(page, Math.max(0, items.length - 1))];
    const t = setTimeout(() => { go(page + 1); setBeat((n) => n + 1); }, own && own > 0 ? own * 1000 : intervalMs);
    return () => clearTimeout(t);
  }, [autoplay, inView, stopped, paused, pages, page, beat, intervalMs, itemSeconds, items.length, go]);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const many = pages > 1;
  const moving = autoplay && stopped !== true && !prefersReducedMotion();
  return (
    <div
      ref={root}
      className={cn("relative", className)}
      role="region"
      aria-roledescription="carrusel"
      aria-label={label}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          go(page + 1);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          go(page - 1);
        }
      }}
    >
      <div
        ref={track}
        tabIndex={0}
        aria-live={moving ? "off" : "polite"}
        onScroll={measure}
        className="-mx-2 flex snap-x snap-mandatory overflow-x-auto scroll-smooth pb-1 outline-none [scrollbar-width:none] focus-visible:ring-2 focus-visible:ring-primary/50 motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden"
      >
        {items.map((child, i) => (
          <div
            key={i}
            className={cn("shrink-0 snap-start px-2", ITEM_WIDTH[perView.mobile], ITEM_WIDTH_MD[perView.tablet], ITEM_WIDTH_LG[perView.desktop])}
            role="group"
            aria-roledescription="elemento"
            aria-label={`${i + 1} de ${items.length}`}
          >
            {child}
          </div>
        ))}
      </div>
      {many && (
        <>
          <button
            type="button"
            onClick={() => go(page - 1)}
            aria-label="Anterior"
            className="absolute left-1 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background/95 text-foreground shadow-md transition hover:bg-background sm:left-0 sm:h-10 sm:w-10 sm:-translate-x-1/2"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => go(page + 1)}
            aria-label="Siguiente"
            className="absolute right-1 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background/95 text-foreground shadow-md transition hover:bg-background sm:right-0 sm:h-10 sm:w-10 sm:translate-x-1/2"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
          <div className="mt-4 flex items-center justify-center gap-2">
          {autoplay && !prefersReducedMotion() && (
            <button
              type="button"
              onClick={() => setStopped((v) => v !== true)}
              aria-pressed={stopped === true}
              aria-label={stopped === true ? "Reanudar el avance automático" : "Detener el avance automático"}
              className="mr-1 flex h-8 w-8 items-center justify-center rounded-full border border-border bg-background text-foreground hover:bg-muted"
            >
              {stopped === true ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
            </button>
          )}
          <div className="flex justify-center gap-4" role="tablist" aria-label="Páginas del carrusel">
            {Array.from({ length: pages }, (_, i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={i === page}
                aria-label={`Ir a la página ${i + 1}`}
                onClick={() => go(i)}
                className={cn("h-2 rounded-full transition-all relative before:absolute before:-inset-2 before:content-[''] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary", i === page ? "w-6 bg-primary" : "w-2 bg-foreground/25 hover:bg-foreground/40")}
              />
            ))}
          </div>
          </div>
        </>
      )}
    </div>
  );
}
