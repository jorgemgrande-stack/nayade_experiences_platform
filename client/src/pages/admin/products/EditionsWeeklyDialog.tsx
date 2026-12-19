/**
 * «Añadir próximas fechas»: crea convocatorias semanales con el HORARIO HABITUAL del producto (el de su oferta de sesiones
 * recurrentes), con vista previa y confirmación. Cada una es una convocatoria normal que se puede editar después.
 * No se envía ningún aviso a nadie.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { toastError } from "@/lib/errorMessage";
import { usePanelTag, usePanelText } from "@/i18n/usePanelText";
import { WEEKLY_MAX } from "@shared/editionWeekly";

const dayText = (ms: number, tz: string, tag: string) => new Intl.DateTimeFormat(tag, { timeZone: tz, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(ms));

export function EditionsWeeklyDialog({ experienceId, onClose, onDone }: { experienceId: number; onClose: () => void; onDone: () => void }) {
  const px = usePanelText();
  const tag = usePanelTag();
  const [count, setCount] = useState(8);
  const [from, setFrom] = useState("");
  const [open, setOpen] = useState(true);
  const [created, setCreated] = useState<number | null>(null);
  const valid = Number.isInteger(count) && count >= 1 && count <= WEEKLY_MAX && (from === "" || /^\d{4}-\d{2}-\d{2}$/.test(from));
  const preview = trpc.products.editions.weeklyPreview.useQuery({ experienceId, count, fromDay: from || null }, { enabled: valid && created === null, retry: false });
  const create = trpc.products.editions.weeklyCreate.useMutation({
    onSuccess: (r) => { setCreated(r.createdIds.length); toast.success(px("Fechas creadas")); onDone(); },
    onError: (e) => toastError(e),
  });
  const p = preview.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="anadir-fechas">
        <DialogHeader>
          <DialogTitle className="font-display">{px("Añadir próximas fechas")}</DialogTitle>
          <DialogDescription>{px("Crea convocatorias semanales con el horario habitual de este producto. Después puedes cambiar la hora de cada una o de varias a la vez. No se envía ningún aviso a nadie.")}</DialogDescription>
        </DialogHeader>
        {created !== null ? (
          <div className="space-y-3 text-sm" role="status">
            <p className="font-medium">{px("Fechas creadas")}: {created}.</p>
            <DialogFooter><Button type="button" onClick={onClose}>{px("Cerrar")}</Button></DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-4">
              <div>
                <Label htmlFor="weekly-count">{px("Cuántas semanas")}</Label>
                <Input id="weekly-count" type="number" min={1} max={WEEKLY_MAX} value={count} onChange={(e) => setCount(Number(e.target.value))} className="mt-1 w-28" />
              </div>
              <div>
                <Label htmlFor="weekly-from">{px("Empezar desde (opcional)")}</Label>
                <Input id="weekly-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-44" />
              </div>
            </div>
            <fieldset className="space-y-1 text-sm">
              <legend className="font-medium">{px("Estado de las nuevas fechas")}</legend>
              <label className="flex items-center gap-2"><input type="radio" name="weekly-status" checked={open} onChange={() => setOpen(true)} /> {px("Abiertas a la venta")}</label>
              <label className="flex items-center gap-2"><input type="radio" name="weekly-status" checked={!open} onChange={() => setOpen(false)} /> {px("Borrador (sin publicar)")}</label>
            </fieldset>
            {preview.isError && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">{preview.error.message}</p>}
            {p && (
              <section aria-label={px("Vista previa")} className="space-y-2 text-sm" data-testid="vista-previa-fechas">
                <p className="font-medium">{p.items.length} {px("fechas nuevas")} · {p.defaults.startTime}–{new Intl.DateTimeFormat(tag, { timeZone: p.defaults.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date((p.items[0]?.endsAt ?? 0)))} · {p.defaults.timezone}</p>
                <ul className="max-h-56 list-disc overflow-auto pl-5">{p.items.map((i) => <li key={i.day}>{dayText(i.startsAt, p.defaults.timezone, tag)}</li>)}</ul>
                {p.skippedDays.length > 0 && <p className="text-muted-foreground">{px("Se saltan los días que ya tienen convocatoria")}: {p.skippedDays.join(", ")}</p>}
              </section>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>{px("Cancelar")}</Button>
              <Button type="button" disabled={!p || p.items.length === 0 || create.isPending} onClick={() => create.mutate({ experienceId, count, fromDay: from || null, status: open ? "open" : "draft" })}>
                {create.isPending ? px("Aplicando…") : px("Crear estas fechas")}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
