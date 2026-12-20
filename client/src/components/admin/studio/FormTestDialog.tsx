/**
 * «Probar formulario» (ST-18): rellena el formulario tal como está ahora en el editor (también lo que aún no has
 * guardado) y muestra qué ocurriría al enviarlo, sin crear oportunidades, avisar a nadie ni guardar archivos.
 */
import { useState } from "react";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StudioFormFields } from "@/components/site/StudioForm";
import { trpc } from "@/lib/trpc";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import type { PageBlock } from "@shared/pageBlocks";

type Sim = Awaited<ReturnType<ReturnType<typeof trpc.cms.simulateForm.useMutation>["mutateAsync"]>>;

export function FormTestDialog({ block, open, onClose }: { block: PageBlock; open: boolean; onClose: () => void }) {
  const tx = useStudioText();
  const sim = trpc.cms.simulateForm.useMutation();
  const [result, setResult] = useState<Extract<Sim, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (block.type !== "form") return null;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setResult(null); setError(null); onClose(); } }}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{tx("Probar formulario")}</DialogTitle>
          <DialogDescription>{tx("Rellénalo como lo haría un visitante. No se crea ninguna oportunidad, no se avisa a nadie y no se guarda ningún archivo.")}</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg border border-border p-4">
          <StudioFormFields
            blockId={block.id}
            form={block.data}
            preview
            simulate={async (values, consent) => {
              setError(null);
              try {
                const r = await sim.mutateAsync({ block, values, consent });
                if (!r.ok) { setResult(null); return { ok: false, errors: r.errors }; }
                setResult(r);
                return { ok: true };
              } catch (e) {
                setResult(null);
                setError(e instanceof Error ? e.message : tx("No se pudo probar el formulario."));
                return { ok: true };
              }
            }}
          />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {result && (
          <div role="status" className="space-y-2 rounded-lg border border-border bg-muted/40 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />{tx("Así respondería tu web")}</p>
            <p className="rounded-md bg-primary/10 px-3 py-2">{result.confirmationMessage}</p>
            {result.redirectUrl && <p>{tx("Después llevaría a: {url}", { url: result.redirectUrl })}</p>}
            <p className="pt-1 font-medium">{tx("Lo que recibiría tu CRM")}</p>
            <ul className="list-disc pl-5">
              <li>{tx("Nombre: {v}", { v: result.lead.name || "—" })}</li>
              <li>{tx("Correo: {v}", { v: result.lead.email || "—" })}</li>
              {result.lead.phone && <li>{tx("Teléfono: {v}", { v: result.lead.phone })}</li>}
              <li>{result.ownerWouldBeNotified ? tx("Se avisaría al propietario.") : tx("No se avisaría al propietario.")}</li>
            </ul>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-background p-2 text-xs">{result.lead.message}</pre>
            {result.crm.issues.map((i) => (
              <p key={i} className="flex items-start gap-2 text-warning"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{i}</span></p>
            ))}
            {result.notes.map((n) => <p key={n} className="text-xs text-muted-foreground">{n}</p>)}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
