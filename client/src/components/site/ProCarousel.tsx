/**
 * Elephant Studio ES-046: carrusel profesional. Pista con `transform` (deslizar, con bucle real) o fundido, arrastre táctil y de
 * ratón con ajuste a la diapositiva, teclado, avance automático con pausas (ratón, foco, fuera de pantalla, pestaña oculta,
 * botón de pausa y «reducir movimiento»), flechas, puntos, progreso y miniaturas. Es el motor del bloque «Carrusel de imágenes»
 * con las opciones profesionales activadas; sin ellas se sigue usando `Carousel.tsx`.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Pause, Play, StepBack, StepForward } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIx } from "@/lib/interactions/IxRuntime";
import { tabKey } from "@shared/studio/interactions";
import { deviceAtWidth, getActiveBreakpoints } from "@shared/studio/siteBreakpoints";
import { canLoop, externalIndex, slideLabel, slideStops, stepIndex, trackPosition, visibleRange, withAlpha, ownBreakpoints, type CarouselPro } from "@shared/studio/carrusel";
import { bestTextColor } from "@shared/studio/contrast";
import { prefersReducedMotion } from "./Carousel";

const TEXT = {
  es: { region: "carrusel", slide: "diapositiva", word: "Diapositiva", of: "de", prev: "Anterior", next: "Siguiente", pause: "Detener el avance automático", play: "Reanudar el avance automático", pages: "Diapositivas del carrusel", goto: "Ir a la diapositiva" },
  de: { region: "Karussell", slide: "Folie", word: "Folie", of: "von", prev: "Zurück", next: "Weiter", pause: "Automatischen Wechsel anhalten", play: "Automatischen Wechsel fortsetzen", pages: "Folien des Karussells", goto: "Zur Folie" },
  en: { region: "carousel", slide: "slide", word: "Slide", of: "of", prev: "Previous", next: "Next", pause: "Pause automatic advance", play: "Resume automatic advance", pages: "Carousel slides", goto: "Go to slide" },
} as const;
const textFor = (locale: string | undefined) => (locale?.startsWith("de") ? TEXT.de : locale?.startsWith("en") ? TEXT.en : TEXT.es);

type Dev = "mobile" | "tablet" | "desktop";
const deviceNow = (own: CarouselPro["breaks"]): Dev => (typeof window === "undefined" ? "desktop" : deviceAtWidth(window.innerWidth, ownBreakpoints(own, getActiveBreakpoints())));
function useDevice(own: CarouselPro["breaks"]): Dev {
  const [d, setD] = useState<Dev>(() => deviceNow(own));
  const tablet = own?.tablet, desktop = own?.desktop;
  useEffect(() => {
    const on = () => setD(deviceNow({ tablet, desktop }));
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [tablet, desktop]);
  return d;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;
const ARROW_SIZE = { s: "h-8 w-8", m: "h-10 w-10", l: "h-12 w-12" } as const;
const ARROW_ICON = { s: "h-4 w-4", m: "h-5 w-5", l: "h-6 w-6" } as const;
const DOT_SIZE = { s: "h-1.5", m: "h-2", l: "h-3" } as const;

export interface ProCarouselProps {
  slides: ReactNode[];
  /** Imagen de cada miniatura (por posición); vacío = sin imagen */
  thumbs?: string[];
  label: string;
  pro: CarouselPro;
  autoplay: boolean;
  intervalMs: number;
  itemSeconds?: Array<number | undefined>;
  blockId?: string;
  /** En el editor: el elemento en el que se trabaja se trae a la vista; sin avance ni arrastre */
  editing?: boolean;
  activeIndex?: number;
  locale?: string;
  className?: string;
  /** Pinta cada diapositiva sabiendo si es la activa (p. ej. para el acercamiento lento de la imagen) */
  renderSlide?: (index: number, active: boolean) => ReactNode;
  /** Sin esquinas redondeadas (diapositivas a todo el ancho, como la portada) */
  flat?: boolean;
  /** 030: no recortar lo que sobresale (giro, placa, sombra, pie flotante); las diapositivas fuera de la vista se ocultan con `visibility` */
  overflowVisible?: boolean;
  /** Editor: el tamaño que se está diseñando (el lienzo no mide la ventana del navegador) */
  device?: Dev;
}

export function ProCarousel({ slides, thumbs, label, pro, autoplay, intervalMs, itemSeconds, blockId, editing = false, activeIndex, locale, className, flat = false, renderSlide, overflowVisible = false, device: forced }: ProCarouselProps) {
  const T = textFor(locale);
  const n = slides.length;
  const detected = useDevice(pro.breaks);
  const device = forced ?? detected;
  const arrowPos = pro.arrowPosBy?.[device] ?? pro.arrowPos;
  const at = pro.arrowAt?.[device];
  const view = pro.fade ? 1 : pro.view[device];
  const gapPx = pro.gapBy[device];
  // Anchuras propias por diapositiva: la pista se mide y se desplaza por posición real, no por fracciones
  const varW = !pro.fade && pro.widths.some((w) => w !== undefined);
  const loop = pro.loop && (pro.fade ? n > 1 : varW ? n > 1 : canLoop(n, view));
  const center = pro.center && !pro.fade;
  const stops = pro.fade ? n : varW ? n : slideStops(n, view, loop, center);
  const ix = useIx();
  const reduced = prefersReducedMotion();

  // Posición virtual (con bucle puede salirse de 0..n-1 mientras dura la transición)
  const [vi, setVi] = useState(() => Math.min(Math.max(0, pro.start), Math.max(0, stops - 1)));
  const [animate, setAnimate] = useState(true);
  const idx = loop ? mod(vi, stops) : Math.min(Math.max(vi, 0), Math.max(0, stops - 1));
  const [dragPx, setDragPx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [touching, setTouching] = useState(false);
  const [inView, setInView] = useState(true);
  const [hiddenTab, setHiddenTab] = useState(false);
  const [stopped, setStopped] = useState<boolean | null>(null);
  const [beat, setBeat] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const port = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; id: number; moved: boolean } | null>(null);
  const vref = useRef({ vi, idx, stops, loop });
  vref.current = { vi, idx, stops, loop };

  const goTo = useCallback((target: number) => {
    const c = vref.current;
    if (c.stops < 1) return;
    let delta = target - c.idx;
    if (c.loop) {
      if (delta > c.stops / 2) delta -= c.stops;
      else if (delta < -c.stops / 2) delta += c.stops;
      setVi(c.vi + delta);
    } else setVi(Math.min(c.stops - 1, Math.max(0, target)));
    setBeat((b) => b + 1);
  }, []);
  const move = useCallback((dir: number) => {
    const c = vref.current;
    if (c.loop) { setVi(c.vi + dir); setBeat((b) => b + 1); } else goTo(stepIndex(c.idx, dir, c.stops, false));
  }, [goTo]);

  // Con bucle: al acabar la transición se vuelve a la copia central sin animar
  useEffect(() => {
    if (!loop || (vi >= 0 && vi < stops)) return;
    const t = setTimeout(() => {
      setAnimate(false);
      setVi((v) => mod(v, stops));
      requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)));
    }, (pro.fade || reduced ? 0 : pro.speedMs) + 30);
    return () => clearTimeout(t);
  }, [vi, loop, stops, pro.speedMs, pro.fade, reduced]);

  // Si cambian las diapositivas o lo que se ve y el índice se sale, se corrige
  useEffect(() => { if (!loop && vi !== idx) setVi(idx); }, [loop, vi, idx]);

  // Editor: traer a la vista el elemento en el que se trabaja
  useEffect(() => { if (activeIndex !== undefined && n > 0) goTo(Math.min(activeIndex, stops - 1)); }, [activeIndex, n, stops, goTo]);

  // ES-038: control externo (ir a n, siguiente, anterior) y diapositiva activa como estado `tab:<bloque>`
  const raw = !editing && ix && blockId ? ix.state[tabKey(blockId)] : undefined;
  useEffect(() => {
    if (raw === undefined || !ix || !blockId) return;
    const t = externalIndex(raw, stops, loop);
    if (t === null) return;
    if (t !== vref.current.idx) goTo(t);
    if (raw !== String(t)) ix.setTab(blockId, t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw, stops, loop]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (editing || !ix || !blockId) return;
    if (ix.state[tabKey(blockId)] !== String(idx)) ix.setTab(blockId, idx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx]);

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    const vis = () => setHiddenTab(document.hidden);
    document.addEventListener("visibilitychange", vis);
    return () => { io.disconnect(); document.removeEventListener("visibilitychange", vis); };
  }, []);

  const paused = (pro.pauseHover && hover) || (pro.pauseFocus && focus) || touching || dragging || !inView || hiddenTab;
  const canRun = autoplay && !editing && !reduced && stops > 1;
  const moving = canRun && stopped !== true;
  useEffect(() => {
    if (!canRun || stopped === true || (stopped === null && paused) || (stopped === false && (!inView || hiddenTab))) return;
    const own = itemSeconds?.[Math.min(idx, n - 1)];
    const ms = own && own > 0 ? own * 1000 : intervalMs;
    const t = setTimeout(() => {
      const c = vref.current;
      if (c.loop) { setVi(c.vi + 1); setBeat((b) => b + 1); } else goTo(c.idx + 1 >= c.stops ? 0 : c.idx + 1);
    }, ms);
    return () => clearTimeout(t);
  }, [canRun, stopped, paused, idx, beat, intervalMs, itemSeconds, n, inView, hiddenTab, goTo]);

  // Arrastre y deslizamiento con el dedo o el ratón; al soltar se ajusta a la diapositiva más cercana
  const stepPx = () => ((port.current?.clientWidth ?? 1) + gapPx) / (pro.fade ? 1 : varW ? Math.max(1, Math.min(n, 2)) : view);
  const onPointerDown = (e: React.PointerEvent) => {
    if (editing || stops < 2 || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag.current = { x: e.clientX, id: e.pointerId, moved: false };
    if (e.pointerType !== "mouse") setTouching(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) > 6) {
      d.moved = true;
      setDragging(true);
      try { port.current?.setPointerCapture(e.pointerId); } catch { /* sin captura */ }
    }
    if (d.moved && !pro.fade) setDragPx(dx);
  };
  const endDrag = (e: React.PointerEvent, cancel = false) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setTouching(false);
    const dx = e.clientX - d.x;
    setDragging(false);
    setDragPx(0);
    if (!d.moved || cancel) return;
    const sp = stepPx();
    if (Math.abs(dx) > Math.min(40, sp * 0.15)) {
      const count = pro.fade ? 1 : Math.max(1, Math.round(Math.abs(dx) / sp));
      move(dx < 0 ? count : -count);
    }
    // el clic que sigue a un arrastre no debe abrir enlaces ni el visor
    setTimeout(() => { if (drag.current === null) suppress.current = false; }, 0);
    suppress.current = true;
  };
  const suppress = useRef(false);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget && (e.target as HTMLElement).closest("input, textarea, select, iframe")) return;
    if (e.key === "ArrowRight") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); move(-1); }
    else if (e.key === "Home") { e.preventDefault(); goTo(0); }
    else if (e.key === "End") { e.preventDefault(); goTo(stops - 1); }
  };

  const track = useRef<HTMLDivElement>(null);
  const [shiftPx, setShiftPx] = useState(0);
  const [portW, setPortW] = useState(0);
  useEffect(() => {
    const el = port.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setPortW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!varW) return;
    const t = track.current, p = port.current;
    const pos = loop ? n + vi : idx;
    const el = t?.children[pos] as HTMLElement | undefined;
    if (!t || !p || !el) return;
    let s = el.offsetLeft - (center ? (p.clientWidth - el.offsetWidth) / 2 : 0);
    if (!loop && !center) s = Math.min(s, Math.max(0, t.scrollWidth - p.clientWidth));
    setShiftPx(s);
  }, [varW, vi, idx, center, loop, portW, gapPx, n, device]);

  if (!n) return null;
  const many = stops > 1;
  const itemW = `calc((100% - ${gapPx * (view - 1)}px) / ${view})`;
  const copies = loop && !pro.fade ? [0, 1, 2] : [0];
  const pos = loop ? (copies.length === 3 ? n + vi : vi) : idx;
  const shown = loop || center ? (center ? pos - (view - 1) / 2 : pos) : trackPosition(pos, n, view, false);
  const speed = reduced || !animate || dragging ? 0 : pro.speedMs;
  const trackStyle: CSSProperties = pro.fade
    ? {}
    : {
        // BE-04: translateX en 2D (sin transformación 3D) y capa promovida solo mientras se arrastra: una capa propia en reposo, con desplazamiento fraccionario, rasteriza el texto con subpíxeles y lo emborrona
        transform: varW ? `translateX(${Math.round(-shiftPx + dragPx)}px)` : `translateX(calc(${-shown} * (${itemW} + ${gapPx}px) + ${dragPx}px))`,
        ...(dragging ? { willChange: "transform" } : {}),
        transition: speed ? `transform ${speed}ms ${pro.easing}` : "none",
        gap: gapPx,
        ...(varW ? { position: "relative" as const } : {}),
      };
  const slideH = pro.height[device];
  const slideStyle: CSSProperties | undefined = slideH ? { height: `${slideH.v}${slideH.u}` } : undefined;
  // Con proporción propia, una altura fija encaja la imagen entera en vez de recortarla
  const sizeCls = slideH ? cn("[&_img]:!aspect-auto [&_img]:!h-full [&>*]:h-full", pro.natural ? "[&_img]:object-contain" : "[&_img]:object-cover") : pro.natural ? "self-center" : "";
  // 034: dentro de la diapositiva, lo último arriba (pie sobre la foto, o los módulos de la columna al revés). Solo visual
  const slideCls = pro.stackBy?.[device] === "reverse" ? cn(sizeCls, "[&_[data-pc-stack]]:flex [&_[data-pc-stack]]:flex-col-reverse [&_[data-pc-stack]]:justify-end [&_[data-pc-stack]>p]:mt-0 [&_[data-pc-stack]>p]:mb-2") : sizeCls;
  const visible = pro.fade ? [idx] : visibleRange(idx, n, view, center, loop);
  const arrowCls = cn(
    "z-10 flex items-center justify-center text-foreground transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-40",
    ARROW_SIZE[pro.arrowSize],
    pro.arrowBg && !pro.arrowBorder && "border-0",
    pro.arrowStyle === "round" && "rounded-full border border-border bg-background/95 shadow-md hover:bg-background",
    pro.arrowStyle === "square" && "rounded-md border border-border bg-background/95 shadow-md hover:bg-background",
    pro.arrowStyle === "plain" && "rounded-full hover:bg-background/60",
    // Al pasar el ratón: el color propio va en línea, así que el de «encima» necesita imponerse
    pro.arrowHoverColor && "hover:text-[var(--pc-hover-color)]!",
    pro.arrowHoverBg && "hover:bg-[var(--pc-hover-bg)]!",
  );
  const noPrev = !loop && idx === 0;
  const noNext = !loop && idx >= stops - 1;
  const Prev = pro.arrowIcon === "arrow" ? ArrowLeft : pro.arrowIcon === "caret" ? StepBack : ChevronLeft;
  const Next = pro.arrowIcon === "arrow" ? ArrowRight : pro.arrowIcon === "caret" ? StepForward : ChevronRight;
  // BE-02: el botón de pausa lleva sus propios colores; sin ellos toma tinta y fondo de la misma familia (el texto de la sección), así nunca queda claro sobre claro
  const pauseStyle: CSSProperties | undefined = pro.pauseColor || pro.pauseBg ? { ...(pro.pauseColor ? { color: pro.pauseColor } : {}), ...(pro.pauseBg ? { backgroundColor: pro.pauseBg } : {}) } : undefined;
  const arrowBg = withAlpha(pro.arrowBg, pro.arrowBgAlpha);
  const arrowStyleOwn: CSSProperties = {
    ...(pro.arrowColor ? { color: pro.arrowColor } : {}),
    ...(arrowBg ? { backgroundColor: arrowBg } : {}),
    ...(pro.arrowBorder ? { borderWidth: 1, borderStyle: "solid", borderColor: withAlpha(pro.arrowBorder, pro.arrowBorderAlpha) } : {}),
    ...(pro.arrowBlur ? { backdropFilter: `blur(${pro.arrowBlur}px)` } : {}),
    ...(pro.arrowHoverColor ? { "--pc-hover-color": pro.arrowHoverColor } : {}),
    ...(pro.arrowHoverBg ? { "--pc-hover-bg": pro.arrowHoverBg } : {}),
  } as CSSProperties;
  const arrow = (dir: -1 | 1, cls?: string, place?: CSSProperties) => (
    <button type="button" onClick={() => move(dir)} disabled={dir < 0 ? noPrev : noNext} aria-label={dir < 0 ? T.prev : T.next} className={cn(arrowCls, cls)} style={place ? { ...arrowStyleOwn, ...place } : arrowStyleOwn} data-pc-arrow={dir < 0 ? "prev" : "next"}>
      {pro.arrowImage ? (
        <img src={pro.arrowImage} alt="" aria-hidden="true" draggable={false} className="h-full w-full object-contain p-1" style={dir < 0 ? { transform: "scaleX(-1)" } : undefined} />
      ) : dir < 0 ? <Prev className={ARROW_ICON[pro.arrowSize]} aria-hidden /> : <Next className={ARROW_ICON[pro.arrowSize]} aria-hidden />}
    </button>
  );
  const arrowsOn = pro.arrows && pro.arrowsBy[device] && many;
  const side = arrowsOn && arrowPos !== "below";
  const outside = arrowPos === "outside";
  const place = (dir: -1 | 1): CSSProperties | undefined => {
    const x = dir < 0 ? at?.prev : at?.next;
    if (x === undefined && at?.top === undefined) return undefined;
    return { ...(at?.top !== undefined ? { top: `${at.top}%` } : {}), ...(x !== undefined ? (dir < 0 ? { left: x } : { right: x }) : {}) };
  };
  // Flechas por fuera del borde: se ven sin crear desplazamiento horizontal en la página
  const arrowsOutBounds = side && ((at?.prev ?? 0) < 0 || (at?.next ?? 0) < 0);
  const dotBox = (on: boolean): CSSProperties | undefined => {
    if (pro.dotsStyle === "numbers") return undefined;
    const w = on ? pro.dotActivePx : pro.dotsStyle === "dots" ? pro.dotPx : undefined;
    return pro.dotPx || w ? { ...(pro.dotPx ? { height: pro.dotPx } : {}), ...(w ? { width: w } : {}) } : undefined;
  };
  // 033: degradado y halo del indicador activo
  const activeDeco = (on: boolean): CSSProperties | undefined => {
    if (!on || pro.dotsStyle === "numbers" || (!pro.dotActiveColor2 && !pro.dotHalo)) return undefined;
    const main = pro.dotActiveColor || "var(--primary)";
    return {
      ...(pro.dotActiveColor2 ? { backgroundImage: `linear-gradient(135deg, ${main}, ${pro.dotActiveColor2})` } : {}),
      ...(pro.dotHalo ? { boxShadow: `0 0 0 ${pro.dotHalo}px color-mix(in srgb, ${main} 30%, transparent)` } : {}),
    };
  };
  const dotGap = pro.dotGapPx !== undefined ? { gap: pro.dotGapPx } : undefined;
  const dots = pro.dots && pro.dotsBy[device] && many && (
    <div className={cn("flex flex-wrap items-center justify-center", pro.dotsStyle === "numbers" ? "gap-1" : pro.dotsStyle === "bars" ? "gap-2" : "gap-3", pro.dotsPos === "inside" && "absolute inset-x-0 bottom-3 z-10")} role="group" aria-label={T.pages}>
      <span className={cn("flex flex-wrap items-center justify-center", pro.dotsStyle === "numbers" ? "gap-1" : "gap-2", pro.dotsPos === "inside" && "rounded-full bg-background/70 px-3 py-1.5")} style={dotGap}>
        {Array.from({ length: stops }, (_, i) => (
          <button
            key={i}
            type="button"
            aria-current={i === idx ? "true" : undefined}
            aria-label={`${T.goto} ${i + 1}`}
            onClick={() => goTo(i)}
            style={pro.dotColor || pro.dotActiveColor || dotBox(i === idx) || activeDeco(i === idx) ? { backgroundColor: i === idx ? pro.dotActiveColor || undefined : pro.dotColor || undefined, ...(pro.dotsStyle === "numbers" && pro.dotActiveColor && i === idx ? { color: bestTextColor(pro.dotActiveColor) } : {}), ...dotBox(i === idx), ...activeDeco(i === idx) } : undefined}
            className={cn(
              "relative transition-all before:absolute before:-inset-2 before:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
              pro.dotsStyle === "numbers"
                ? cn("min-w-7 rounded-md px-1.5 text-xs font-medium", pro.dotsSize === "s" ? "h-6" : pro.dotsSize === "l" ? "h-9 text-sm" : "h-7", i === idx ? "bg-primary text-primary-foreground" : "text-foreground/70 hover:bg-muted")
                : cn("rounded-full", DOT_SIZE[pro.dotsSize], pro.dotsStyle === "bars" ? (i === idx ? "w-10" : "w-6") : i === idx ? "w-6" : pro.dotsSize === "l" ? "w-3" : pro.dotsSize === "s" ? "w-1.5" : "w-2", i === idx ? "bg-primary" : "bg-foreground/25 hover:bg-foreground/40"),
            )}
          >
            {pro.dotsStyle === "numbers" ? i + 1 : null}
          </button>
        ))}
      </span>
    </div>
  );
  const controlsAbove = pro.controlsPlace?.[device] === "above";
  const align = pro.controlsAlign?.[device] ?? "center";
  const inset = pro.controlsInset?.[device];
  const pauseBox = pro.pausePx !== undefined ? { width: pro.pausePx, height: pro.pausePx } : undefined;
  const controls = many && (pro.progress || (pro.dots && pro.dotsPos === "below") || (arrowsOn && arrowPos === "below") || moving || canRun) && (
    <div
      className={cn(controlsAbove ? "mb-4" : "mt-4", "flex flex-wrap items-center", align === "start" ? "justify-start" : align === "end" ? "justify-end" : "justify-center", "gap-3")}
      style={inset && align !== "center" ? (align === "start" ? { paddingLeft: `${inset}%` } : { paddingRight: `${inset}%` }) : undefined}
    >
      {arrowsOn && arrowPos === "below" && arrow(-1)}
      {canRun && (
        <button type="button" onClick={() => setStopped((v) => v !== true)} aria-pressed={stopped === true} aria-label={stopped === true ? T.play : T.pause} data-pc-pause style={pauseBox ? { ...pauseBox, ...pauseStyle } : pauseStyle} className="flex h-8 w-8 items-center justify-center rounded-full border border-foreground/30 bg-foreground/10 text-foreground hover:bg-foreground/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {stopped === true ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
        </button>
      )}
      {pro.dotsPos === "below" && dots}
      {arrowsOn && arrowPos === "below" && arrow(1)}
    </div>
  );
  const own = itemSeconds?.[Math.min(idx, n - 1)];
  const progressMs = own && own > 0 ? own * 1000 : intervalMs;
  return (
    <div
      ref={root}
      className={cn("relative", className)}
      role="region"
      aria-roledescription={T.region}
      aria-label={label}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocusCapture={() => setFocus(true)}
      onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false); }}
    >
      <style>{"@keyframes pc-progress{from{transform:scaleX(0)}to{transform:scaleX(1)}}"}</style>
      {/* Lo que sobresale se ve, pero no crea desplazamiento horizontal en la página */}
      {(overflowVisible || arrowsOutBounds) && <style>{"body{overflow-x:clip}"}</style>}
      {controlsAbove && controls}
      <div className={cn("relative", side && outside && "md:px-12")}>
        <div
          ref={port}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={(e) => endDrag(e, true)}
          onDragStart={(e) => e.preventDefault()}
          onClickCapture={(e) => { if (suppress.current) { e.preventDefault(); e.stopPropagation(); suppress.current = false; } }}
          className={cn(cn(overflowVisible ? "outline-none" : "overflow-hidden outline-none", !flat && "rounded-xl"), "focus-visible:ring-2 focus-visible:ring-primary/50 select-none", many && !editing && "cursor-grab active:cursor-grabbing")}
          style={{ touchAction: "pan-y" }}
        >
          {pro.fade ? (
            <div className="grid">
              {slides.map((s, i) => (
                <div
                  key={i}
                  role="group"
                  aria-roledescription={T.slide}
                  aria-label={slideLabel(i, n, T.word, T.of)}
                  aria-hidden={i !== idx || undefined}
                  inert={i !== idx}
                  className={cn("[grid-area:1/1]", slideCls)}
                  style={{ ...slideStyle, opacity: i === idx ? 1 : 0, ...(pro.scale && i !== idx ? { transform: "scale(0.9)" } : {}), transition: speed ? `opacity ${speed}ms ${pro.easing}${pro.scale ? `, transform ${speed}ms ${pro.easing}` : ""}` : "none", pointerEvents: i === idx ? "auto" : "none" }}
                >
                  {renderSlide ? renderSlide(i, i === idx) : s}
                </div>
              ))}
            </div>
          ) : (
            <div ref={track} className="flex flex-nowrap" style={trackStyle}>
              {copies.flatMap((c) =>
                slides.map((s, i) => {
                  const real = copies.length === 1 || c === 1;
                  // Sin recorte: se oculta lo que queda fuera de la ventana; la que sale se oculta al acabar la transición
                  const k = (copies.length === 3 ? c * n : 0) + i;
                  const away = overflowVisible && (varW ? !real || !visible.includes(i) : k + 1 <= shown + 0.001 || k >= shown + view - 0.001);
                  return (
                    <div
                      key={`${c}-${i}`}
                      role="group"
                      aria-roledescription={T.slide}
                      aria-label={slideLabel(i, n, T.word, T.of)}
                      aria-hidden={!real || !visible.includes(i) || undefined}
                      inert={!real || !visible.includes(i)}
                      className={cn("min-w-0 shrink-0 grow-0", slideCls)}
                      style={{ ...slideStyle, flexBasis: varW && pro.widths[i] ? `${pro.widths[i]}px` : itemW, ...(varW && pro.widths[i] ? { maxWidth: "100%" } : {}), ...(away ? { visibility: "hidden" as const, transition: speed ? `visibility 0s linear ${speed}ms` : "none" } : {}) }}
                    >
                      {renderSlide ? renderSlide(i, real && i === idx) : s}
                    </div>
                  );
                }),
              )}
            </div>
          )}
        </div>
        {side && (
          <>
            {arrow(-1, cn("absolute top-1/2 -translate-y-1/2", outside ? "left-1 md:left-0" : "left-2"), place(-1))}
            {arrow(1, cn("absolute top-1/2 -translate-y-1/2", outside ? "right-1 md:right-0" : "right-2"), place(1))}
          </>
        )}
        {pro.dotsPos === "inside" && dots}
      </div>
      <div aria-live={moving ? "off" : "polite"} aria-atomic="true" className="sr-only">{moving ? "" : slideLabel(idx, n, T.word, T.of)}</div>
      {!controlsAbove && controls}
      {pro.progress && many && (
        <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-foreground/15" role="presentation">
          {moving ? (
            <div key={`${idx}-${beat}`} className="h-full origin-left bg-primary" style={{ animation: `pc-progress ${progressMs}ms linear forwards`, animationPlayState: paused ? "paused" : "running" }} />
          ) : (
            <div className="h-full origin-left bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${((idx + 1) / stops) * 100}%` }} />
          )}
        </div>
      )}
      {pro.thumbs && many && thumbs && thumbs.length > 0 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label={T.pages}>
          {thumbs.slice(0, n).map((u, i) => (
            <button key={i} type="button" onClick={() => goTo(Math.min(i, stops - 1))} aria-current={i === idx ? "true" : undefined} aria-label={slideLabel(i, n, T.word, T.of)} className={cn("h-14 w-20 shrink-0 overflow-hidden rounded-md border-2 bg-muted transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary", i === idx ? "border-primary" : "border-transparent opacity-70 hover:opacity-100")}>
              {u ? <img src={u} alt="" aria-hidden="true" className="h-full w-full object-cover" loading="lazy" decoding="async" draggable={false} /> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
