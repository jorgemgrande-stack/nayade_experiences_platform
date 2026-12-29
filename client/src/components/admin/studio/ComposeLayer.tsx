/**
 * Elephant Studio: arrastrar y redimensionar directamente sobre el lienzo (ES-035/036). Capa del editor (no del marco) que pinta el
 * contorno del bloque seleccionado (o de la selección múltiple), un asa de movimiento, ocho asas de tamaño y las guías de ajuste.
 * Todo lo que hace termina escrito en `pos` y `box` del dispositivo activo, con un único paso de «Deshacer» por gesto.
 * Ctrl/Cmd desactiva el ajuste a guías; Mayús bloquea la proporción al redimensionar (o el eje al mover).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { measureForCompose, type Measured } from "@/lib/studioCompose";
import { HANDLES, applyLayoutPatches, isDraggable, resizeRect, snapMove, snapResize, type Guide, type Handle, type LayoutPatch, type Rect } from "@shared/studio/composition";
import { findBlock } from "@shared/studio/tree";
import type { Device, PageBlock } from "@shared/pageBlocks";

const SNAP_PX = 6;
const CURSOR: Record<Handle, string> = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize" };
const HANDLE_POS: Record<Handle, [number, number]> = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };

interface Drag {
  kind: "move" | "resize";
  handle?: Handle;
  sx: number; sy: number;
  items: Measured[];
  others: Rect[];
  base: PageBlock[];
  key: string;
}

export function ComposeLayer({ ids, scale, device, blocks, keepRatio, onChange }: {
  ids: string[];
  scale: number;
  device: Device;
  blocks: PageBlock[];
  keepRatio: boolean;
  onChange: (blocks: PageBlock[], coalesceKey: string) => void;
}) {
  const tx = useStudioText();
  const [items, setItems] = useState<Measured[]>([]);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [preview, setPreview] = useState<Rect[] | null>(null);
  const drag = useRef<Drag | null>(null);
  const idsKey = ids.join("|");

  const read = useCallback(() => {
    if (drag.current) return;
    const m = measureForCompose(ids);
    setItems((cur) => {
      const next = m?.items ?? [];
      return JSON.stringify(cur.map((c) => c.rect)) === JSON.stringify(next.map((c) => c.rect)) && cur.length === next.length ? cur : next;
    });
  }, [idsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    read();
    const t = setInterval(read, 250);
    return () => clearInterval(t);
  }, [read]);

  const locked = (id: string) => !!findBlock(blocks, id)?.block.locked;
  const posOf = (id: string) => findBlock(blocks, id)?.block.pos?.[device];

  const begin = (e: React.PointerEvent<HTMLElement>, kind: Drag["kind"], handle?: Handle) => {
    if (e.button !== 0) return;
    const m = measureForCompose(ids);
    if (!m || !m.items.length) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const movable = m.items.filter((i) => !locked(i.id) && (kind === "resize" || isDraggable(posOf(i.id))));
    if (!movable.length) return;
    // Líneas de ajuste: los demás bloques y los bordes/centro del contenedor
    const targets = m.others.slice();
    for (const i of movable) targets.push(i.container);
    drag.current = { kind, handle, sx: e.clientX, sy: e.clientY, items: movable, others: targets, base: blocks, key: `compose:${movable[0].id}:${Date.now()}` };
  };

  const move = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    let dx = (e.clientX - d.sx) / scale;
    let dy = (e.clientY - d.sy) / scale;
    const snapOn = !(e.ctrlKey || e.metaKey);
    const patches: Record<string, LayoutPatch> = {};
    if (d.kind === "move") {
      if (e.shiftKey) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
      const rects = d.items.map((i) => i.rect);
      const x1 = Math.min(...rects.map((r) => r.x)), y1 = Math.min(...rects.map((r) => r.y));
      const x2 = Math.max(...rects.map((r) => r.x + r.w)), y2 = Math.max(...rects.map((r) => r.y + r.h));
      const union: Rect = { x: x1 + dx, y: y1 + dy, w: x2 - x1, h: y2 - y1 };
      let g: Guide[] = [];
      if (snapOn) {
        const s = snapMove(union, d.others, SNAP_PX);
        if (!(e.shiftKey && dx === 0)) dx += s.dx;
        if (!(e.shiftKey && dy === 0)) dy += s.dy;
        g = s.guides;
      }
      setGuides(g);
      for (const i of d.items) patches[i.id] = { dx: dx / i.k.x, dy: dy / i.k.y, ctx: i.ctx };
      setPreview(d.items.map((i) => ({ ...i.rect, x: i.rect.x + dx, y: i.rect.y + dy })));
    } else if (d.handle) {
      const it = d.items[0];
      const ratio = keepRatio || e.shiftKey;
      let rect: Rect;
      if (ratio) { rect = resizeRect(it.rect, d.handle, dx, dy, { ratio: true }); setGuides([]); }
      else if (snapOn) { const s = snapResize(it.rect, d.handle, dx, dy, d.others, SNAP_PX); rect = s.rect; setGuides(s.guides); }
      else { rect = resizeRect(it.rect, d.handle, dx, dy); setGuides([]); }
      const horiz = d.handle.includes("e") || d.handle.includes("w");
      const vert = d.handle.includes("n") || d.handle.includes("s");
      patches[it.id] = { dx: (rect.x - it.rect.x) / it.k.x, dy: (rect.y - it.rect.y) / it.k.y, ...(horiz || ratio ? { w: rect.w / it.k.x } : {}), ...(vert || ratio ? { h: rect.h / it.k.y } : {}), ctx: it.ctx };
      setPreview([rect]);
    }
    onChange(applyLayoutPatches(d.base, device, patches), d.key);
  };

  const end = () => {
    if (!drag.current) return;
    drag.current = null;
    setGuides([]);
    setPreview(null);
    window.setTimeout(read, 120);
  };

  const nudge = (e: React.KeyboardEvent<HTMLElement>) => {
    const step = e.shiftKey ? 10 : 1;
    const v: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const k = v[e.key];
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    const m = measureForCompose(ids);
    if (!m) return;
    const patches: Record<string, LayoutPatch> = {};
    for (const i of m.items) if (!locked(i.id) && isDraggable(posOf(i.id))) patches[i.id] = { dx: k[0] / i.k.x, dy: k[1] / i.k.y, ctx: i.ctx };
    onChange(applyLayoutPatches(blocks, device, patches), `nudge:${ids[0]}`);
  };

  const shown = items.filter((i) => i.rect.w > 0 && i.rect.h > 0);
  if (!shown.length) return null;
  const primary = shown.find((i) => i.id === ids[0]) ?? shown[0];
  const single = ids.length === 1;
  const anyFree = shown.some((i) => !locked(i.id));
  const rects = (preview ?? shown.map((i) => i.rect)).map((r) => ({ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale }));
  const main = rects[0];
  const canResize = single && !locked(primary.id) && !primary.rotated;
  const gripTop = main.top < 26 ? main.top + 2 : main.top - 24;

  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-compose-layer>
      {rects.map((r, i) => (
        <span key={i} aria-hidden className={`absolute border ${i === 0 && single ? "border-primary" : "border-dashed border-primary"}`} style={r} />
      ))}
      {guides.map((g, i) => (
        <span key={i} aria-hidden className="absolute bg-danger" style={g.axis === "v" ? { left: g.at * scale, top: g.from * scale, width: 1, height: (g.to - g.from) * scale } : { top: g.at * scale, left: g.from * scale, height: 1, width: (g.to - g.from) * scale }} />
      ))}
      {anyFree && (
        <button
          type="button"
          data-compose-grip
          aria-label={tx("Mover el bloque: arrastra o usa las flechas (Mayús, de 10 en 10)")}
          title={tx("Mover el bloque: arrastra o usa las flechas (Mayús, de 10 en 10)")}
          className="pointer-events-auto absolute flex h-5 w-7 cursor-move items-center justify-center rounded bg-primary text-xs leading-none text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ left: Math.max(0, main.left), top: Math.max(0, gripTop), touchAction: "none" }}
          onPointerDown={(e) => begin(e, "move")}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onKeyDown={nudge}
        >
          <span aria-hidden>✥</span>
        </button>
      )}
      {canResize && HANDLES.map((h) => (
        <span
          key={h}
          aria-hidden
          data-compose-handle={h}
          className="pointer-events-auto absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border border-primary bg-background"
          style={{ left: main.left + main.width * HANDLE_POS[h][0], top: main.top + main.height * HANDLE_POS[h][1], cursor: CURSOR[h], touchAction: "none" }}
          onPointerDown={(e) => begin(e, "resize", h)}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
        />
      ))}
    </div>
  );
}
