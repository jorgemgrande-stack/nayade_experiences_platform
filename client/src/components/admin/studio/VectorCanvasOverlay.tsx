/**
 * Edición directa de gráficos vectoriales sobre el lienzo de Elephant Studio (ES-040). Con la sección seleccionada, cada forma muestra
 * asas: esquinas y centro (rectángulo, elipse), puntos (polígono, línea, flecha) y nodos con manejadores de curva (trazado Bézier).
 * Se arrastran con el puntero o se mueven con las flechas (1 %, con Mayús 5 %); doble clic sobre la línea añade un punto y doble clic
 * en un punto (o Supr) lo quita. Los extremos de un conector se arrastran hasta otro módulo de la sección para reconectarlo y se
 * anclan al lado más cercano. Todo escribe en la misma propiedad `vec` que el inspector, así que se guarda y se publica igual.
 */
import { useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { connectorGeometry, type BlockVector, type Pt, type Rect, type VecConnector, type VecShape } from "@shared/studio/vector";
import { clampCoord, editPathShape, insertPoint, movePathPoint, movePoint, nearestAnchor, nearestOnPath, nearestSegment, parsePath, pathHandles, removePathNode, removePoint, splitPathSegment } from "@shared/studio/vectorEdit";

interface Handle {
  key: string;
  x: number;
  y: number;
  label: string;
  tone: "node" | "ctrl" | "box" | "end";
  /** Nuevo `vec` al llevar el asa al punto (x, y) en % de la sección */
  drag: (base: BlockVector, x: number, y: number) => BlockVector;
  remove?: (base: BlockVector) => BlockVector;
}

const withShape = (v: BlockVector, i: number, s: VecShape): BlockVector => ({ ...v, shapes: (v.shapes ?? []).map((q, j) => (j === i ? s : q)) });
const TONE: Record<Handle["tone"], string> = {
  node: "h-3.5 w-3.5 rounded-full bg-primary",
  ctrl: "h-3 w-3 rotate-45 rounded-[2px] bg-info",
  box: "h-3 w-3 rounded-[2px] bg-primary",
  end: "h-4 w-4 rounded-full bg-success",
};

export function VectorCanvasOverlay({ vec, rects, size, k = { x: 1, y: 1 }, owner, onDraft, onCommit }: { vec: BlockVector; /** BE-09: escala de pantalla de la composición (1 = sin escalar) */ k?: { x: number; y: number }; rects: Record<string, Rect>; size: { w: number; h: number }; owner: string; onDraft: (v: BlockVector | null) => void; onCommit: (v: BlockVector) => void }) {
  const tx = useStudioText();
  const root = useRef<HTMLDivElement>(null);
  const base = useRef<BlockVector>(vec);
  const latest = useRef<BlockVector>(vec);
  const active = useRef<Handle | null>(null);
  const [ghost, setGhost] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const shapes = (vec.shapes ?? []).map((s, i) => [s, i] as const).filter(([s]) => !s.maskOf && !s.frames);

  const pct = (e: { clientX: number; clientY: number }): Pt => {
    const r = root.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / (r.width || 1)) * 100, y: ((e.clientY - r.top) / (r.height || 1)) * 100 };
  };

  const handles: Handle[] = [];
  for (const [s, i] of shapes) {
    const at = (fn: (s: VecShape, x: number, y: number) => VecShape) => (v: BlockVector, x = 0, y = 0) => withShape(v, i, fn((v.shapes ?? [])[i], x, y));
    if (s.kind === "rect" || s.kind === "ellipse") {
      const x = s.x ?? 0, y = s.y ?? 0, w = s.w ?? 0, h = s.h ?? 0;
      const min = 1;
      handles.push({ key: `${s.id}:m`, x: x + w / 2, y: y + h / 2, label: tx("Mover la forma"), tone: "box", drag: at((q, px, py) => ({ ...q, x: clampCoord(px - (q.w ?? 0) / 2), y: clampCoord(py - (q.h ?? 0) / 2) })) });
      const corner = (id: string, cx: number, cy: number, west: boolean, north: boolean): Handle => ({
        key: `${s.id}:${id}`, x: cx, y: cy, label: tx("Cambiar el tamaño de la forma"), tone: "box",
        drag: at((q, px, py) => {
          const qx = q.x ?? 0, qy = q.y ?? 0, qw = q.w ?? 0, qh = q.h ?? 0;
          const nx = west ? Math.min(px, qx + qw - min) : qx;
          const ny = north ? Math.min(py, qy + qh - min) : qy;
          const nw = west ? qx + qw - nx : Math.max(min, px - qx);
          const nh = north ? qy + qh - ny : Math.max(min, py - qy);
          return { ...q, x: clampCoord(nx), y: clampCoord(ny), w: clampCoord(nw), h: clampCoord(nh) };
        }),
      });
      handles.push(corner("nw", x, y, true, true), corner("ne", x + w, y, false, true), corner("sw", x, y + h, true, false), corner("se", x + w, y + h, false, false));
    } else if (s.kind === "path") {
      const segs = s.d ? parsePath(s.d) : undefined;
      if (!segs) continue;
      for (const hd of pathHandles(segs)) {
        handles.push({
          key: `${s.id}:${hd.si}:${hd.ni}`, x: hd.x, y: hd.y, tone: hd.kind, label: hd.kind === "node" ? tx("Punto del trazado") : tx("Manejador de curva"),
          drag: at((q, px, py) => editPathShape(q, (g) => movePathPoint(g, hd.si, hd.ni, px, py))),
          remove: hd.kind === "node" ? at((q) => editPathShape(q, (g) => removePathNode(g, hd.si))) : undefined,
        });
      }
    } else {
      const pts = s.points ?? [];
      const min = s.kind === "polygon" ? 3 : 2;
      for (let k = 0; k < pts.length / 2; k++) {
        handles.push({ key: `${s.id}:p${k}`, x: pts[k * 2], y: pts[k * 2 + 1], tone: "node", label: tx("Punto de la forma"), drag: at((q, px, py) => ({ ...q, points: movePoint(q.points ?? [], k, px, py) })), remove: at((q) => ({ ...q, points: removePoint(q.points ?? [], k, min) })) });
      }
    }
  }

  // Extremos de los conectores
  const conns = vec.connectors ?? [];
  const ends = conns.flatMap((c, ci) => {
    const a = rects[c.from], b = rects[c.to];
    if (!a || !b || !size.w || !size.h) return [];
    const g = connectorGeometry(a, b, c);
    return [{ c, ci, end: "from" as const, p: g.start }, { c, ci, end: "to" as const, p: g.end }];
  });

  const down = (h: Handle) => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    active.current = h;
    base.current = vec;
    latest.current = vec;
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const h = active.current;
    if (!h) return;
    const p = pct(e);
    latest.current = h.drag(base.current, p.x, p.y);
    onDraft(latest.current);
  };
  const up = () => {
    if (!active.current) return;
    active.current = null;
    if (latest.current !== base.current) onCommit(latest.current);
    else onDraft(null);
  };
  const key = (h: Handle) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 5 : 1;
    const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
    const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
    if (dx || dy) { e.preventDefault(); e.stopPropagation(); onCommit(h.drag(vec, h.x + dx, h.y + dy)); }
    else if ((e.key === "Delete" || e.key === "Backspace") && h.remove) { e.preventDefault(); e.stopPropagation(); onCommit(h.remove(vec)); }
  };

  // Conectores: arrastrar un extremo hasta otro módulo
  const endDown = (c: VecConnector, end: "from" | "to") => (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = root.current!.getBoundingClientRect();
    const other = end === "from" ? rects[c.to] : rects[c.from];
    const o = other ? { x: other.x + other.w / 2, y: other.y + other.h / 2 } : { x: 0, y: 0 };
    const px = (e.clientX - r.left) / k.x, py = (e.clientY - r.top) / k.y;
    setGhost({ x1: o.x, y1: o.y, x2: px, y2: py });
  };
  const endMove = (c: VecConnector, end: "from" | "to") => (e: PointerEvent<HTMLButtonElement>) => {
    if (!ghost || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const r = root.current!.getBoundingClientRect();
    setGhost({ ...ghost, x2: (e.clientX - r.left) / k.x, y2: (e.clientY - r.top) / k.y });
    void c; void end;
  };
  const endUp = (c: VecConnector, ci: number, end: "from" | "to") => (e: PointerEvent<HTMLButtonElement>) => {
    if (!ghost) return;
    setGhost(null);
    const section = root.current?.parentElement;
    const r = root.current!.getBoundingClientRect();
    let target: { id: string; rect: Rect } | null = null;
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      const host = el.closest('[id^="bloque-"]');
      if (!host || !section || !section.contains(host)) continue;
      const id = host.id.slice("bloque-".length);
      if (id === owner) continue;
      const b = host.getBoundingClientRect();
      target = { id, rect: { x: (b.left - r.left) / k.x, y: (b.top - r.top) / k.y, w: b.width / k.x, h: b.height / k.y } };
      break;
    }
    if (!target) return;
    const otherId = end === "from" ? c.to : c.from;
    if (target.id === otherId) return;
    const anchor = nearestAnchor(target.rect, { x: (e.clientX - r.left) / k.x, y: (e.clientY - r.top) / k.y });
    const next: VecConnector = end === "from" ? { ...c, from: target.id, fromAnchor: anchor } : { ...c, to: target.id, toAnchor: anchor };
    onCommit({ ...vec, connectors: conns.map((q, j) => (j === ci ? next : q)) });
  };
  const endKey = (c: VecConnector, ci: number, end: "from" | "to") => (e: KeyboardEvent<HTMLButtonElement>) => {
    const order = ["t", "r", "b", "l"] as const;
    const cur = (end === "from" ? c.fromAnchor : c.toAnchor) ?? "auto";
    const idx = order.indexOf(cur as (typeof order)[number]);
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const nextA = order[(((idx < 0 ? 0 : idx) + dir) % 4 + 4) % 4];
    onCommit({ ...vec, connectors: conns.map((q, j) => (j === ci ? { ...q, [end === "from" ? "fromAnchor" : "toAnchor"]: nextA } : q)) });
  };

  // Añadir un punto con doble clic sobre la línea
  const addAt = (s: VecShape, i: number) => (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const p = pct(e);
    let next: VecShape = s;
    if (s.kind === "path") {
      const segs = s.d ? parsePath(s.d) : undefined;
      const near = segs && nearestOnPath(segs, p);
      if (segs && near) next = editPathShape(s, () => splitPathSegment(segs, near.si, near.t));
    } else if (s.points) {
      const closed = s.kind === "polygon";
      const seg = nearestSegment(s.points, p, closed);
      next = { ...s, points: insertPoint(s.points, seg, closed, p) };
    }
    if (next !== s) onCommit(withShape(vec, i, next));
  };

  const guides = shapes.flatMap(([s]) => {
    const segs = s.kind === "path" && s.d ? parsePath(s.d) : undefined;
    return segs ? pathHandles(segs).filter((h) => h.kind === "ctrl" && h.anchor).map((h) => ({ k: `${s.id}:${h.si}:${h.ni}`, x1: h.anchor!.x, y1: h.anchor!.y, x2: h.x, y2: h.y })) : [];
  });

  return (
    <div ref={root} data-vec-overlay="" className="pointer-events-none absolute inset-0" style={{ zIndex: 40 }}>
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false" aria-hidden>
        {guides.map((g) => <line key={g.k} x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke="currentColor" className="text-info" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />)}
        {shapes.filter(([s]) => s.kind === "polygon" || s.kind === "line" || s.kind === "arrow" || s.kind === "path").map(([s, i]) => {
          const hit = { stroke: "rgba(0,0,0,0.001)", strokeWidth: 14, fill: "none", vectorEffect: "non-scaling-stroke" as const, pointerEvents: "stroke" as const, onDoubleClick: addAt(s, i), style: { cursor: "copy" } };
          if (s.kind === "path") return <path key={s.id} d={s.d} {...hit} />;
          const list = (s.points ?? []).reduce<string[]>((a, n, k) => (k % 2 ? a : [...a, `${n},${(s.points ?? [])[k + 1]}`]), []).join(" ");
          return s.kind === "polygon" ? <polygon key={s.id} points={list} {...hit} /> : <polyline key={s.id} points={list} {...hit} />;
        })}
      </svg>
      {size.w > 0 && ghost && (
        <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${size.w} ${size.h}`} focusable="false" aria-hidden>
          <line x1={ghost.x1} y1={ghost.y1} x2={ghost.x2} y2={ghost.y2} stroke="currentColor" className="text-success" strokeWidth={2} strokeDasharray="5 4" />
        </svg>
      )}
      {handles.map((h) => (
        <button
          key={h.key}
          type="button"
          aria-label={h.label}
          title={h.remove ? tx("Arrastra para mover. Doble clic o Supr para quitar.") : tx("Arrastra para mover.")}
          onPointerDown={down(h)}
          onPointerMove={move}
          onPointerUp={up}
          onKeyDown={key(h)}
          onDoubleClick={h.remove ? (e) => { e.stopPropagation(); onCommit(h.remove!(vec)); } : undefined}
          className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 touch-none cursor-move border-2 border-background shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${TONE[h.tone]}`}
          style={{ left: `${h.x}%`, top: `${h.y}%` }}
        />
      ))}
      {size.w > 0 && ends.map(({ c, ci, end, p }) => (
        <button
          key={`${c.id}:${end}`}
          type="button"
          aria-label={end === "from" ? tx("Origen del conector: arrastra a otro módulo") : tx("Destino del conector: arrastra a otro módulo")}
          title={tx("Arrastra hasta otro módulo para reconectar; las flechas cambian el lado de anclaje.")}
          onPointerDown={endDown(c, end)}
          onPointerMove={endMove(c, end)}
          onPointerUp={endUp(c, ci, end)}
          onKeyDown={endKey(c, ci, end)}
          className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 touch-none cursor-grab border-2 border-background shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${TONE.end}`}
          style={{ left: `${(p.x / size.w) * 100}%`, top: `${(p.y / size.h) * 100}%` }}
        />
      ))}
    </div>
  );
}
