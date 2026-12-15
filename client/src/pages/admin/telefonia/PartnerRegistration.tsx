/**
 * Pasos «Registrarte», «Contratar» y «Volver»: la empresa se registra ELLA MISMA en el proveedor con el enlace de socio de Big
 * Elephant y contrata directamente. Elephant no crea la cuenta, no contrata, no recarga y el enlace no da permisos de API.
 */
import { useState } from "react";
import { ExternalLink, Loader2, UserPlus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { SetupNotice } from "@/components/admin/connect/ModuleSetupFlow";

export function PartnerRegistration({ open, issuedAt, contracted, simulated, onChange }: { open: boolean; issuedAt: string | null; contracted: boolean; simulated: boolean; onChange: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const issue = trpc.zadarma.partnerRegistrationLink.useMutation({
    onSuccess: (r) => {
      setUrl(r.url);
      // El navegador puede bloquear la ventana: por eso el enlace también queda visible debajo
      if (!simulated) window.open(r.url, "_blank", "noopener,noreferrer");
      onChange();
    },
    onError: (e) => toastError(e),
  });
  const save = trpc.zadarma.saveOnboarding.useMutation({ onSuccess: onChange, onError: (e) => toastError(e) });
  if (!open) {
    return <SetupNotice title="El registro con enlace de socio aún no está abierto">Si ya tienes cuenta en el proveedor, vuelve al primer paso y elige «Ya tengo una cuenta». Si no, pregunta a tu contacto de Big Elephant.</SetupNotice>;
  }
  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li><span className="font-medium text-foreground">Registro.</span> Te registras tú en la web oficial del proveedor con el enlace de Big Elephant. La cuenta es tuya.</li>
        <li><span className="font-medium text-foreground">Contratación.</span> Recargas y contratas la numeración tú mismo, directamente en el proveedor. Elephant no contrata ni paga nada por ti.</li>
        <li><span className="font-medium text-foreground">Vuelta.</span> Regresas aquí, conectas la cuenta con sus claves de API y Elephant detecta tus números.</li>
      </ol>
      <SetupNotice tone="warning" title="Qué significa este enlace">Sirve para registrarte con Big Elephant como socio del proveedor. No da a Elephant acceso a tu cuenta: para conectarla le darás tú las claves de API después.</SetupNotice>
      <div className="flex flex-wrap gap-2">
        <Button disabled={issue.isPending} onClick={() => issue.mutate()}>{issue.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UserPlus className="mr-2 h-4 w-4" />}{issuedAt ? "Abrir otra vez el registro" : "Registrarme en el proveedor"}</Button>
        <Button variant={contracted ? "outline" : "default"} disabled={save.isPending || !issuedAt || contracted} onClick={() => save.mutate({ contractedOnProvider: true, accountPath: "create" })}>{contracted ? "Registro y contratación confirmados" : "Ya me he registrado y he contratado: volver"}</Button>
      </div>
      {!issuedAt && <p className="text-xs text-muted-foreground">Primero abre el registro; después podrás confirmar que has terminado.</p>}
      {url && (
        <p className="break-all text-sm" role="status">{simulated ? "Recorrido de prueba: este enlace es ficticio y no lleva a ninguna web real." : "Si no se ha abierto otra pestaña, usa este enlace:"} <a className="inline-flex items-center gap-1 text-primary underline" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3 w-3" aria-hidden="true" />{url}</a></p>
      )}
    </div>
  );
}
