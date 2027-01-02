/**
 * Capa vectorial de un bloque contenedor (ES-040): formas y conectores como SVG construido solo desde números validados. Los
 * conectores miden los componentes reales a los que apuntan y se recalculan cuando cambian de tamaño o de posición (también por
 * interacciones). El estilo cambia con el estado de la página (reacciones) para resaltar la conexión seleccionada.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { partColorCss } from "@shared/studio/parts";
import { connectorGeometry, dashPattern, effectiveVecStyle, vectorEmits, type BlockVector, type Rect, type VecConnector, type VecEmit, type VecShape, type VecStyle } from "@shared/studio/vector";
import { maskClipPath } from "@shared/studio/vectorEdit";
import { vecFrameCss } from "@shared/studio/vectorFrame";
import { hideCss } from "@shared/studio/siteBreakpoints";
import { VectorCanvasOverlay } from "@/components/admin/studio/VectorCanvasOverlay";
import { useIx } from "@/lib/interactions/IxRuntime";

const FLOW_CSS = "@media (prefers-reduced-motion:no-preference){@keyframes studio-vec-flow{to{stroke-dashoffset:var(--vec-flow)}}.studio-vec-flow{animation:studio-vec-flow 1s linear infinite}}";

const col = (c: string | undefined, fallback: string): string => (!c ? fallback : c === "none" ? "none" : partColorCss(c));

function svgStyleProps(s: VecStyle, gradientId?: string) {
  const width = s.width ?? 2;
  return {
    stroke: col(s.stroke, "currentColor"),
    strokeWidth: width,
    strokeDasharray: dashPattern(s),
    strokeLinecap: s.cap ?? "butt",
    fill: gradientId ? `url(#${gradientId})` : col(s.fill, "none"),
    fillOpacity: s.fillOpacity === undefined ? undefined : s.fillOpacity / 100,
    opacity: s.opacity === undefined ? undefined : s.opacity / 100,
    vectorEffect: "non-scaling-stroke" as const,
    // El desfase recorre un patrón completo por vuelta, así el bucle no salta
    ...(s.flow ? { className: "studio-vec-flow", style: { "--vec-flow": String(-(dashPattern(s) ?? "").split(" ").reduce((a, x) => a + Number(x), 0)) } as React.CSSProperties } : {}),
  };
}

/**
 * Origen de eventos (ES-038): una forma o un conector que pone un estado al pulsarla o al pasar el cursor. Es un control real:
 * se alcanza con el teclado, tiene nombre y se activa con Intro o Espacio. Solo actúa en la web y en la Vista previa (con ejecutor).
 */
function emitProps(e: VecEmit | undefined, ix: ReturnType<typeof useIx>) {
  if (!e || !ix) return {};
  const base = { "data-vec-emit": e.key, style: { pointerEvents: "all" as const, cursor: e.on === "click" ? "pointer" : undefined }, tabIndex: 0 };
  if (e.on === "click") {
    return {
      ...base, role: "button" as const, "aria-label": e.label || e.key, onClick: () => ix.setKey(e.key, e.value),
      onKeyDown: (ev: React.KeyboardEvent) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ix.setKey(e.key, e.value); } },
    };
  }
  return { ...base, role: "img" as const, "aria-label": e.label || e.key, onPointerEnter: () => ix.setKey(e.key, e.value), onPointerLeave: () => ix.setKey(e.key, null), onFocus: () => ix.setKey(e.key, e.value), onBlur: () => ix.setKey(e.key, null) };
}

function gradientCoords(angle: number) {
  const a = ((angle - 90) * Math.PI) / 180;
  return { x1: 50 - Math.cos(a) * 50, y1: 50 - Math.sin(a) * 50, x2: 50 + Math.cos(a) * 50, y2: 50 + Math.sin(a) * 50 };
}

function ShapeEl({ shape, uid }: { shape: VecShape; uid: string }) {
  const ix = useIx();
  const s = effectiveVecStyle(shape.style, shape.react, ix?.state ?? {});
  const gid = s.gradient ? `${uid}-g-${shape.id}` : undefined;
  const props = svgStyleProps(s, gid);
  const tf = shape.rotate ? `rotate(${shape.rotate} ${(shape.x ?? 0) + (shape.w ?? 0) / 2} ${(shape.y ?? 0) + (shape.h ?? 0) / 2})` : undefined;
  const g = s.gradient && gid ? (() => { const c = gradientCoords(s.gradient.angle); return <linearGradient id={gid} x1={`${c.x1}%`} y1={`${c.y1}%`} x2={`${c.x2}%`} y2={`${c.y2}%`}><stop offset="0" stopColor={col(s.gradient.from, "currentColor")} /><stop offset="1" stopColor={col(s.gradient.to, "currentColor")} /></linearGradient>; })() : null;
  let el;
  if (shape.kind === "rect") el = <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} transform={tf} {...props} />;
  else if (shape.kind === "ellipse") el = <ellipse cx={(shape.x ?? 0) + (shape.w ?? 0) / 2} cy={(shape.y ?? 0) + (shape.h ?? 0) / 2} rx={(shape.w ?? 0) / 2} ry={(shape.h ?? 0) / 2} transform={tf} {...props} />;
  else if (shape.kind === "path") el = <path d={shape.d} {...props} />;
  else {
    const pts = shape.points ?? [];
    const list = pts.reduce<string[]>((a, n, i) => (i % 2 ? a : [...a, `${n},${pts[i + 1]}`]), []).join(" ");
    el = shape.kind === "polygon" ? <polygon points={list} {...props} /> : <polyline points={list} markerEnd={shape.kind === "arrow" ? `url(#${uid}-m-${shape.id})` : undefined} {...props} fill="none" />;
  }
  return (
    <>
      <defs>
        {s.flow && <style>{FLOW_CSS}</style>}
        {g}
        {shape.kind === "arrow" && <marker id={`${uid}-m-${shape.id}`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill={col(s.stroke, "currentColor")} /></marker>}
      </defs>
      {shape.emit && ix ? <g {...emitProps(shape.emit, ix)}>{el}</g> : el}
    </>
  );
}

function Connector({ c, rects, uid }: { c: VecConnector; rects: Record<string, Rect>; uid: string }) {
  const ix = useIx();
  const a = rects[c.from];
  const b = rects[c.to];
  if (!a || !b) return null;
  const s = effectiveVecStyle(c.style, c.react, ix?.state ?? {});
  const geo = connectorGeometry(a, b, c);
  const props = svgStyleProps({ ...s, fill: "none" });
  const mid = `${uid}-cm-${c.id}`;
  const color = col(s.stroke, "currentColor");
  return (
    <g data-vec-connector={c.id} {...emitProps(c.emit, ix)}>
      <defs>
        {s.flow && <style>{FLOW_CSS}</style>}
        <marker id={`${mid}-e`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill={color} /></marker>
        <marker id={`${mid}-s`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill={color} /></marker>
      </defs>
      {c.emit && ix && <path d={geo.d} fill="none" stroke="transparent" strokeWidth={16} />}
      <path d={geo.d} {...props} fill="none" vectorEffect={undefined} markerEnd={c.arrow === "end" || c.arrow === "both" ? `url(#${mid}-e)` : undefined} markerStart={c.arrow === "both" ? `url(#${mid}-s)` : undefined} />
    </g>
  );
}

/** Marca y regla de las formas ocultas en algún tamaño de pantalla. */
function Hideable({ hideOn, children }: { hideOn: VecShape["hideOn"]; children: React.ReactNode }) {
  if (!hideOn?.length) return <>{children}</>;
  const mark = hideOn.join("-");
  return <g data-vec-hide={mark}><style>{hideCss(hideOn, [`[data-vec-hide="${mark}"]`])}</style>{children}</g>;
}

/** Forma con tamaño propio: su propio lienzo anclado a la sección. Rectángulos y elipses lo llenan entero. */
function FramedShape({ shape, uid, blockId }: { shape: VecShape; uid: string; blockId: string }) {
  const full = shape.kind === "rect" || shape.kind === "ellipse" ? { ...shape, x: 0, y: 0, w: 100, h: 100 } : shape;
  return (
    <>
      <style>{vecFrameCss(shape.frames!, `[data-vec-layer="${blockId}"] [data-vec-frame="${shape.id}"]`)}</style>
      <svg data-vec-frame={shape.id} className="overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
        <Hideable hideOn={shape.hideOn}><ShapeEl shape={full} uid={uid} /></Hideable>
      </svg>
    </>
  );
}

/** `edit`: solo en el lienzo de Elephant Studio con la sección seleccionada; permite arrastrar puntos, manejadores y extremos de conectores. */
export function VectorLayer({ vec: saved, blockId, edit }: { vec: BlockVector; blockId: string; edit?: { onChange: (v: BlockVector) => void } }) {
  const [draft, setDraft] = useState<BlockVector | null>(null);
  useEffect(() => setDraft(null), [saved]);
  const vec = draft ?? saved;
  const uid = `vec-${useId().replace(/[^a-z0-9]/gi, "")}`;
  const ix = useIx();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [k, setK] = useState({ x: 1, y: 1 });
  const [rects, setRects] = useState<Record<string, Rect>>({});
  const conns = vec.connectors ?? [];
  const key = conns.map((c) => `${c.from}>${c.to}`).join("|");

  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const base = el.getBoundingClientRect();
    // BE-09: dentro de una composición escalada las medidas de pantalla se devuelven al sistema de coordenadas sin escalar
    const kx = el.offsetWidth > 0 && base.width > 0 ? base.width / el.offsetWidth : 1;
    const ky = el.offsetHeight > 0 && base.height > 0 ? base.height / el.offsetHeight : 1;
    const next: Record<string, Rect> = {};
    for (const c of conns) {
      for (const id of [c.from, c.to]) {
        const t = document.getElementById(`bloque-${id}`);
        if (!t || t.closest("[hidden]") || getComputedStyle(t).display === "none") continue;
        const r = t.getBoundingClientRect();
        if (r.width || r.height) next[id] = { x: (r.left - base.left) / kx, y: (r.top - base.top) / ky, w: r.width / kx, h: r.height / ky };
      }
    }
    setSize({ w: base.width / kx, h: base.height / ky });
    setK((p) => (Math.abs(p.x - kx) < 0.0005 && Math.abs(p.y - ky) < 0.0005 ? p : { x: kx, y: ky }));
    setRects((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useLayoutEffect(() => {
    if (!conns.length) return;
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (ro && box.current) {
      ro.observe(box.current);
      conns.forEach((c) => [c.from, c.to].forEach((id) => { const t = document.getElementById(`bloque-${id}`); if (t) ro.observe(t); }));
    }
    window.addEventListener("resize", measure);
    window.addEventListener("load", measure);
    // Los cambios de posición por interacciones o transformaciones no cambian el tamaño: se reexamina en cada fotograma de forma ligera
    let raf = 0;
    let last = "";
    const tick = () => {
      const sig = conns.map((c) => [c.from, c.to].map((id) => { const t = document.getElementById(`bloque-${id}`); const r = t?.getBoundingClientRect(); return r ? `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}` : "-"; }).join(">")).join("|");
      if (sig !== last) { last = sig; measure(); }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); window.removeEventListener("load", measure); window.cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure]);

  // Máscaras: la forma recorta el módulo al que apunta (sus medidas son % de ese módulo) y no se dibuja
  const maskKey = JSON.stringify((vec.shapes ?? []).filter((s) => s.maskOf).map((s) => [s.maskOf, maskClipPath(s)]));
  useLayoutEffect(() => {
    const applied: Array<[HTMLElement, string]> = [];
    (vec.shapes ?? []).forEach((s) => {
      const css = s.maskOf ? maskClipPath(s) : undefined;
      const el = s.maskOf && css ? document.getElementById(`bloque-${s.maskOf}`) : null;
      if (el && css) { applied.push([el, el.style.clipPath]); el.style.clipPath = css; }
    });
    return () => applied.forEach(([el, prev]) => { el.style.clipPath = prev; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [maskKey]);
  const drawn = (vec.shapes ?? []).filter((s) => !s.maskOf);
  const editable = !!edit && (drawn.length > 0 || conns.length > 0);

  return (
    <>
    <div ref={box} aria-hidden={vectorEmits(vec) && ix ? undefined : true} data-vec-layer={blockId} className="pointer-events-none absolute inset-0 text-foreground" style={{ zIndex: vec.layer === "front" ? 5 : -1 }}>
      {drawn.filter((s) => s.frames).map((s) => <FramedShape key={s.id} shape={s} uid={uid} blockId={blockId} />)}
      {drawn.some((s) => !s.frames) && (
        <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
          {drawn.filter((s) => !s.frames).map((s) => <Hideable key={s.id} hideOn={s.hideOn}><ShapeEl shape={s} uid={uid} /></Hideable>)}
        </svg>
      )}
      {conns.length > 0 && size.w > 0 && (
        <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${size.w} ${size.h}`} focusable="false">
          {conns.map((c) => <Connector key={c.id} c={c} rects={rects} uid={uid} />)}
        </svg>
      )}
    </div>
    {editable && edit && <VectorCanvasOverlay vec={vec} rects={rects} size={size} k={k} owner={blockId} onDraft={setDraft} onCommit={(v) => { setDraft(v); edit.onChange(v); }} />}
    </>
  );
}
