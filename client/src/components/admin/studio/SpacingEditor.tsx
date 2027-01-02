/**
 * Elephant Studio: espaciado de precisión (ES-010). Márgenes exteriores y rellenos interiores por lado, con valor exacto y unidad,
 * de la vista activa (escritorio, tableta o móvil). Sin valor propio se usa el predefinido; «Restablecer» lo quita.
 */
import { useContext, useState } from "react";
import { Link2, Link2Off } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { StudioDeviceContext, ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import type { PageBlock } from "@shared/pageBlocks";
import { SPACE_UNITS, copySpaceToAll, normalizeSpaceValue, setSpaceSide, type SpaceSide, type SpaceUnit } from "@shared/studio/spacing";

const GROUPS: ReadonlyArray<{ title: string; sides: ReadonlyArray<[SpaceSide, string]> }> = [
  { title: "Margen exterior", sides: [["mt", "Arriba"], ["mr", "Derecha"], ["mb", "Abajo"], ["ml", "Izquierda"]] },
  { title: "Espacio interior", sides: [["pt", "Arriba"], ["pr", "Derecha"], ["pb", "Abajo"], ["pl", "Izquierda"]] },
];
const linkClass = "text-xs font-medium text-primary underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline";

export function SpacingEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const [linked, setLinked] = useState<Record<string, boolean>>({ "Margen exterior": false, "Espacio interior": false });
  const own = block.space?.[device] ?? {};
  const has = Object.keys(own).length > 0;

  const setSide = (group: (typeof GROUPS)[number], side: SpaceSide, raw: string, unit: SpaceUnit) => {
    const targets = linked[group.title] ? group.sides.map(([s]) => s) : [side];
    update((b) => {
      let space = b.space;
      for (const t of targets) {
        const n = raw.trim() === "" ? NaN : Number(raw);
        space = setSpaceSide(space, device, t, Number.isFinite(n) ? normalizeSpaceValue(t, { v: n, u: unit }) ?? undefined : undefined);
      }
      const { space: _old, ...rest } = b as PageBlock & { space?: unknown };
      return (space ? { ...rest, space } : rest) as PageBlock;
    }, `${block.id}:${device}:space:${side}`);
  };

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Espaciado exacto")} data-studio-spacing>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Espaciado exacto")}</h3>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Valores exactos por lado para este tamaño. Vacío = el espaciado predefinido. Los márgenes pueden ser negativos (hasta -120 px).")}</p>
      {GROUPS.map((g) => (
        <fieldset key={g.title} className="space-y-2">
          <legend className="flex w-full items-center justify-between text-sm font-medium">
            <span>{tx(g.title)}</span>
            <button type="button" className={linkClass} aria-pressed={linked[g.title]} onClick={() => setLinked((l) => ({ ...l, [g.title]: !l[g.title] }))} title={tx("Vincular los cuatro lados")}>
              {linked[g.title] ? <Link2 className="inline h-3.5 w-3.5" aria-hidden /> : <Link2Off className="inline h-3.5 w-3.5" aria-hidden />} {linked[g.title] ? tx("Lados vinculados") : tx("Lados independientes")}
            </button>
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {g.sides.map(([side, label]) => {
              const cur = own[side];
              return (
                <div key={side} className="flex items-center gap-1" data-space-side={side}>
                  <label className="w-14 shrink-0 text-xs text-muted-foreground" htmlFor={`${block.id}-${device}-${side}`}>{tx(label)}</label>
                  <input
                    id={`${block.id}-${device}-${side}`}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={cur ? cur.v : ""}
                    placeholder="—"
                    onChange={(e) => setSide(g, side, e.target.value, cur?.u ?? "px")}
                    className="h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm"
                  />
                  <select
                    aria-label={`${tx(g.title)} ${tx(label)}: ${tx("unidad")}`}
                    value={cur?.u ?? "px"}
                    onChange={(e) => cur && setSide(g, side, String(cur.v), e.target.value as SpaceUnit)}
                    disabled={!cur}
                    className="h-8 rounded border border-border bg-background px-1 text-xs"
                  >
                    {SPACE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
      <label className="flex items-start gap-1.5 text-xs">
        <input type="checkbox" checked={!!block.padInBox} className="mt-0.5 accent-primary" data-space-in-box
          onChange={(e) => update((b) => { const { padInBox: _old, ...rest } = b as PageBlock; return (e.target.checked ? { ...rest, padInBox: true } : rest) as PageBlock; }, `${block.id}:padInBox`)} />
        <span>{tx("Espacio interior dentro de la caja")}<span className="block text-muted-foreground">{tx("En bloques con borde, esquinas o sombra, el espacio interior queda dentro de ellos. Vale para los tres tamaños.")}</span></span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={linkClass} disabled={!has} onClick={() => update((b) => { const { space: _s, ...rest } = b as PageBlock & { space?: unknown }; const space = setDeviceReset(b, device); return (space ? { ...rest, space } : rest) as PageBlock; }, `${block.id}:${device}:space`)}>{tx("Restablecer este tamaño")}</button>
        <button type="button" className={linkClass} disabled={!has} onClick={() => update((b) => { const space = copySpaceToAll(b.space, device); const { space: _s, ...rest } = b as PageBlock & { space?: unknown }; return (space ? { ...rest, space } : rest) as PageBlock; }, `${block.id}:space:all`)}>{tx("Aplicar a todos los tamaños")}</button>
      </div>
    </section>
  );
}

/** Espaciado del bloque sin los valores propios de un dispositivo. */
function setDeviceReset(b: PageBlock, device: "desktop" | "tablet" | "mobile") {
  const next = { ...(b.space ?? {}) };
  delete next[device];
  return Object.keys(next).length ? next : undefined;
}
