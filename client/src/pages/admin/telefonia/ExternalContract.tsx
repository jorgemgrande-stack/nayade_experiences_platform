/**
 * Numeración española: la contrata la propia empresa en Zadarma, a su nombre. Aquí se explica qué hacer y Elephant la detecta
 * y la configura después. No se piden ni se suben documentos, y no hay enlaces al área privada del proveedor.
 */
import { CheckCircle2, FlaskConical, Loader2, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { Section } from "./telefoniaUi";

export function ExternalContract({ simulated, onChange }: { simulated: boolean; onChange?: () => void }) {
  const utils = trpc.useUtils();
  const done = () => { void utils.zadarma.invalidate(); onChange?.(); };
  const save = trpc.zadarma.saveOnboarding.useMutation({ onError: (e) => toastError(e) });
  const sync = trpc.zadarma.syncNumbers.useMutation({ onSuccess: (r) => { toast.success(r.updated ? `Números encontrados en tu cuenta: ${r.updated}` : "Aún no aparece ningún número en tu cuenta de Zadarma"); done(); }, onError: (e) => toastError(e) });
  const refresh = trpc.zadarma.refreshPanel.useMutation({ onSuccess: () => { toast.success("Información actualizada"); done(); }, onError: (e) => toastError(e) });
  const simulate = trpc.zadarma.simulateExternalContract.useMutation({ onSuccess: (r) => { toast.success(`Contratación simulada: ${r.e164}`); done(); }, onError: (e) => toastError(e) });
  const busy = sync.isPending || refresh.isPending || simulate.isPending;
  return (
    <Section icon={<Search />} title="Número español: lo contratas tú en Zadarma" help="En España solo la propia empresa puede contratar su numeración. El número queda a tu nombre y Elephant lo configura después.">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Entra en tu cuenta de Zadarma desde su web.</li>
        <li>Recarga saldo: el número y las llamadas se pagan directamente a Zadarma.</li>
        <li>En los números virtuales, elige España y tu provincia o tipo de número, y contrátalo a nombre de tu empresa.</li>
        <li>Si Zadarma te pide documentación, apórtala allí. Elephant no la recoge.</li>
        <li>Vuelve aquí y pulsa «Comprobar mis números».</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => { save.mutate({ waitingForNumber: true }); sync.mutate(); }}><CheckCircle2 className="mr-2 h-4 w-4" />Ya lo he contratado</Button>
        <Button variant="outline" disabled={busy} onClick={() => sync.mutate()}>{sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}Comprobar mis números</Button>
        <Button variant="outline" disabled={busy} onClick={() => refresh.mutate()}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Actualizar información</Button>
      </div>
      {simulated && (
        <div className="space-y-2 rounded-lg border border-dashed border-warning/60 p-3 text-sm">
          <p className="text-muted-foreground"><span className="font-medium text-foreground">Solo en el recorrido de prueba.</span> Hace como si hubieras contratado un número en Zadarma. No se contrata ni se cobra nada.</p>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => simulate.mutate()}><FlaskConical className="mr-2 h-4 w-4" />Simular la contratación en Zadarma</Button>
        </div>
      )}
    </Section>
  );
}
