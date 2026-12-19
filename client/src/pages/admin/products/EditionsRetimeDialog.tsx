/**
 * «Cambiar horario» de las convocatorias de un producto: una sola operación para cambiar la hora de inicio de varias fechas
 * (las marcadas, todas las futuras o desde una fecha en adelante), con vista previa, impacto y confirmación explícita.
 * Solo cambia la HORA: fecha, duración, plazas, precio e inscripciones no se tocan, y no se envía ningún aviso a nadie.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { toastError } from "@/lib/errorMessage";
import { usePanelTag, usePanelText } from "@/i18n/usePanelText";
import { RETIME_MAX_EDITIONS, type RetimeSkip } from "@shared/editionRetime";
import type { EditionStatus } from "@shared/editions";

export interface RetimeCandidate {
  id: number;
  label: string;
  startsAt: number;
  endsAt: number | null;
  timezone: string;
  status: EditionStatus;
}

export type RetimeScope = "marked" | "all" | "from";

const SKIP_TEXT: Record<RetimeSkip, string> = {
  past: "Ya ha empezado",
  cancelled: "Cancelada",
  sessions: "Tiene sesiones internas: edítala desde sus sesiones",
  same: "Ya está a esa hora",
  invalid: "Hora no válida",
};

const hm = (ms: number, tz: string, tag: string) => new Intl.DateTimeFormat(tag, { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
const day = (ms: number, tz: string, tag: string) => new Intl.DateTimeFormat(tag, { timeZone: tz, weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(ms));

export function EditionsRetimeDialog({ experienceId, editions, markedIds, initialScope, fromId, onClose, onDone }: {
  experienceId: number;
  editions: RetimeCandidate[];
  markedIds: number[];
  initialScope: RetimeScope;
  fromId: number | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const px = usePanelText();
  const tag = usePanelTag();
  const [scope, setScope] = useState<RetimeScope>(initialScope);
  const [from, setFrom] = useState<number | null>(fromId);
  const [time, setTime] = useState("");
  const [alsoDefault, setAlsoDefault] = useState(false);
  const [result, setResult] = useState<{ applied: number; bonds: Array<{ entitlementId: number; customerName: string; sessions: number }>; defaultTimeUpdated: boolean } | null>(null);
  const now = Date.now();

  const future = useMemo(() => editions.filter((e) => e.startsAt > now && e.status !== "cancelled").sort((a, b) => a.startsAt - b.startsAt), [editions, now]);
  const ids = useMemo(() => {
    if (scope === "marked") return markedIds;
    if (scope === "all") return future.map((e) => e.id);
    const start = future.find((e) => e.id === from)?.startsAt;
    return start == null ? [] : future.filter((e) => e.startsAt >= start).map((e) => e.id);
  }, [scope, markedIds, future, from]);

  const validTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  const tooMany = ids.length > RETIME_MAX_EDITIONS;
  const enabled = validTime && ids.length > 0 && !tooMany && !result;
  const preview = trpc.products.editions.retimePreview.useQuery({ experienceId, editionIds: ids.slice(0, RETIME_MAX_EDITIONS), newTime: time }, { enabled, retry: false });
  const log = trpc.products.editions.retimeLog.useQuery({ experienceId }, { retry: false });
  const apply = trpc.products.editions.retimeApply.useMutation({
    onSuccess: (r) => {
      setResult({ applied: r.applied, bonds: r.bondsUpdated, defaultTimeUpdated: r.defaultTimeUpdated });
      toast.success(px("Horario cambiado"));
      onDone();
      log.refetch();
    },
    onError: (e) => toastError(e),
  });

  const p = preview.data;
  const changes = p?.items.filter((i) => !i.skip) ?? [];
  const skipped = p?.items.filter((i) => i.skip) ?? [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto" data-testid="cambiar-horario">
        <DialogHeader>
          <DialogTitle className="font-display">{px("Cambiar horario de las convocatorias")}</DialogTitle>
          <DialogDescription>{px("Cambia solo la hora de inicio. La fecha, la duración, las plazas, el precio y las inscripciones no se modifican. No se envía ningún aviso a nadie.")}</DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3 text-sm" role="status">
            <p className="font-medium text-foreground">{px("Horario cambiado")}: {result.applied} {px("convocatorias")}.</p>
            {result.defaultTimeUpdated && <p>{px("La hora de partida para crear fechas nuevas también se ha actualizado.")}</p>}
            {result.bonds.length > 0 && (
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="font-medium">{px("Bonos vendidos puestos al día")}: {result.bonds.map((b) => b.customerName || `#${b.entitlementId}`).join(", ")}</p>
                <p className="mt-1 text-muted-foreground">{px("Nadie ha recibido ningún aviso. Si quieres, comunica tú el cambio a estas personas.")}</p>
              </div>
            )}
            <DialogFooter><Button type="button" onClick={onClose}>{px("Cerrar")}</Button></DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Label htmlFor="retime-time">{px("Nueva hora de inicio")}</Label>
              <Input id="retime-time" type="time" step={60} value={time} onChange={(e) => setTime(e.target.value)} className="mt-1 w-40" aria-invalid={time !== "" && !validTime} />
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{px("¿A qué convocatorias se aplica?")}</legend>
              <label className="flex items-center gap-2 text-sm"><input type="radio" name="retime-scope" checked={scope === "marked"} onChange={() => setScope("marked")} /> {px("Solo las que he marcado")} ({markedIds.length})</label>
              <label className="flex items-center gap-2 text-sm"><input type="radio" name="retime-scope" checked={scope === "all"} onChange={() => setScope("all")} /> {px("Todas las futuras")} ({future.length})</label>
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <input type="radio" name="retime-scope" checked={scope === "from"} onChange={() => { setScope("from"); if (from == null && future[0]) setFrom(future[0].id); }} /> {px("Esta y las siguientes, desde")}
                <select aria-label={px("Empezar desde")} disabled={scope !== "from"} value={from ?? ""} onChange={(e) => setFrom(Number(e.target.value))} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
                  {future.map((e) => <option key={e.id} value={e.id}>{day(e.startsAt, e.timezone, tag)} · {hm(e.startsAt, e.timezone, tag)}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={alsoDefault} onChange={(e) => setAlsoDefault(e.target.checked)} /> {px("Usar también como hora de partida para crear fechas nuevas")}</label>
            </fieldset>

            {tooMany && <p role="alert" className="text-sm text-destructive">{px("Demasiadas convocatorias a la vez")} (máx. {RETIME_MAX_EDITIONS}).</p>}
            {!ids.length && validTime && <p className="text-sm text-muted-foreground">{px("Elige al menos una convocatoria")}.</p>}
            {preview.isError && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">{preview.error.message}</p>}

            {p && (
              <section aria-label={px("Vista previa")} className="space-y-3" data-testid="vista-previa">
                <p className="text-sm font-medium">
                  {p.willChange} {px("convocatorias cambian de hora")} · {p.skipped} {px("no se tocan")}
                </p>
                {changes.length > 0 && (
                  <div className="max-h-64 overflow-auto rounded-lg border border-border">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">{px("Fecha")}</th><th className="px-3 py-2">{px("Antes")}</th><th className="px-3 py-2">{px("Después")}</th></tr></thead>
                      <tbody>
                        {changes.map((i) => (
                          <tr key={i.id} className="border-t border-border">
                            <td className="px-3 py-1.5">{day(i.oldStartsAt, i.timezone, tag)}</td>
                            <td className="px-3 py-1.5 text-muted-foreground">{hm(i.oldStartsAt, i.timezone, tag)}{i.oldEndsAt ? `–${hm(i.oldEndsAt, i.timezone, tag)}` : ""}</td>
                            <td className="px-3 py-1.5 font-medium">{hm(i.newStartsAt!, i.timezone, tag)}{i.newEndsAt ? `–${hm(i.newEndsAt, i.timezone, tag)}` : ""}{i.repair && <span className="ml-2 text-xs font-normal text-muted-foreground">{px("Ya está a esta hora: solo se corrigen sus textos de hora y los bonos vendidos")}</span>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {skipped.length > 0 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted-foreground">{px("No se tocan")} ({skipped.length})</summary>
                    <ul className="mt-1 space-y-0.5 pl-4">{skipped.map((i) => <li key={i.id}>{day(i.oldStartsAt, i.timezone, tag)} · {hm(i.oldStartsAt, i.timezone, tag)} — {px(SKIP_TEXT[i.skip as RetimeSkip])}</li>)}</ul>
                  </details>
                )}
                {p.willChange > 0 && (
                  <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm" data-testid="impacto">
                    <p className="font-medium">{px("A quién afecta")}</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      <li>{p.impact.enrollments} {px("Inscripciones activas en estas convocatorias")}</li>
                      <li>{p.impact.requests} {px("Solicitudes de la web que las citan")}</li>
                      {(() => {
                        const names = (l: typeof p.impact.bonds) => l.map((b) => b.customerName || `#${b.entitlementId}`).join(", ");
                        const upd = p.impact.bonds.filter((b) => b.needsUpdate);
                        const ok = p.impact.bonds.filter((b) => !b.needsUpdate);
                        return (
                          <>
                            <li data-testid="bonos-actualizar">{upd.length} {px("Bonos vendidos que se ponen al día")}{upd.length ? `: ${names(upd)}` : ""}</li>
                            {ok.length > 0 && <li data-testid="bonos-al-dia">{ok.length} {px("Bonos relacionados que ya están al día y no se tocan")}: {names(ok)}</li>}
                          </>
                        );
                      })()}
                    </ul>
                    {(p.impact.bonds.some((b) => b.needsUpdate) || p.impact.enrollments > 0) && <p className="mt-2 text-muted-foreground">{px("Su horario se pondrá al día automáticamente. Nadie recibe un aviso: si quieres, avísales tú.")}</p>}
                  </div>
                )}
              </section>
            )}

            {(log.data?.length ?? 0) > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">{px("Últimos cambios de horario")}</summary>
                <ul className="mt-1 space-y-0.5 pl-4">
                  {log.data!.slice(0, 8).map((l) => <li key={l.ts}>{new Date(l.ts).toLocaleString(tag)} · {l.actor || "—"} · {l.changes.length} {px("convocatorias")} → {l.newHm}</li>)}
                </ul>
              </details>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>{px("Cancelar")}</Button>
              <Button type="button" disabled={!p || p.willChange === 0 && !alsoDefault || apply.isPending || preview.isFetching} onClick={() => apply.mutate({ experienceId, editionIds: ids, newTime: time, alsoDefault })}>
                {apply.isPending ? px("Aplicando…") : px("Confirmar cambio de horario")}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
