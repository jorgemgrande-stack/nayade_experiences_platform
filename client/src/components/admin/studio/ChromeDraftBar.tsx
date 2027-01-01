/**
 * Borrador privado de «Cabecera y pie»: empezarlo, ver que está activo, publicarlo o descartarlo.
 */
import { useState } from "react";
import { EyeOff, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useStudioText } from "@/components/admin/studio/useStudioText";

/** El borrador que se está viendo, para enviarlo al guardar: el servidor rechaza la escritura si ya no es ese. */
export const draftIdentity = (state: { active: boolean; startedAt?: string } | undefined): string | null => (state?.active ? state.startedAt ?? null : null);
/** Rechazo porque el borrador cambió en otra ventana: hay que volver a cargar */
export const isStaleDraft = (e: unknown): boolean => (e as { data?: { code?: string } } | null)?.data?.code === "CONFLICT";

export function useChromeDraftState() {
  return trpc.studioChromeDraft.state.useQuery(undefined, { retry: false, refetchOnMount: "always" });
}

export function ChromeDraftBar({ onChanged, onPreview, offerStart = false }: { /** Tras empezar, publicar o descartar: recargar editor y lienzo */ onChanged: () => void; onPreview?: () => void; offerStart?: boolean }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const state = useChromeDraftState();
  const [confirm, setConfirm] = useState<"publish" | "discard" | null>(null);
  // Todo lo leído se vuelve a pedir ANTES de recargar editor y lienzo: si no, se cargarían con lo de antes de publicar
  const refresh = () => Promise.all([utils.studioChromeDraft.invalidate(), utils.integrations.themeGet.invalidate(), utils.public.getTheme.invalidate(), utils.public.getMenuItems.invalidate(), utils.public.getFooterText.invalidate(), utils.cms.getMenuItems.invalidate(), utils.cms.sitePages.invalidate()]);
  const after = async (message: string) => {
    await refresh();
    toast.success(message);
    onChanged();
  };
  const onError = (e: { message: string }) => {
    toast.error(e.message || tx("No se ha podido guardar"));
    if (isStaleDraft(e)) void refresh().then(onChanged);
  };
  const start = trpc.studioChromeDraft.start.useMutation({ onSuccess: () => after(tx("Borrador empezado: la web no cambia hasta que lo publiques.")), onError });
  const publish = trpc.studioChromeDraft.publish.useMutation({ onSuccess: () => after(tx("Cabecera y pie publicados: ya se ven en toda tu web.")), onError });
  const discard = trpc.studioChromeDraft.discard.useMutation({ onSuccess: () => after(tx("Borrador descartado: la web sigue como estaba.")), onError });
  const busy = start.isPending || publish.isPending || discard.isPending;

  if (!state.data) return null;
  if (!state.data.active) {
    if (!offerStart) return null;
    return (
      <div className="space-y-2 rounded-lg border border-border p-3" data-chrome-draft-start>
        <p className="text-sm">{tx("¿Estás preparando una cabecera o un pie nuevos? Prepáralos en borrador: los ves en la vista previa y la web no cambia hasta que los publiques.")}</p>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => start.mutate()}>
          {start.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}{tx("Preparar en borrador")}
        </Button>
      </div>
    );
  }
  return (
    <div role="status" className="flex w-full flex-wrap items-center gap-2 rounded-lg border border-warning/50 bg-warning/15 px-3 py-2 text-sm text-foreground" data-chrome-draft-bar>
      <EyeOff className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-56"><strong>{tx("Cabecera y pie en borrador.")}</strong>{" "}{tx("Solo se ven en la vista previa y en el editor; la web publicada no ha cambiado.")}</span>
      {onPreview && <Button type="button" size="sm" variant="outline" onClick={onPreview}>{tx("Ver vista previa")}</Button>}
      <Button type="button" size="sm" disabled={busy} onClick={() => setConfirm("publish")}>
        {publish.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}{tx("Publicar cabecera y pie")}
      </Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm("discard")}>{tx("Descartar borrador")}</Button>
      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "publish" ? tx("¿Publicar la cabecera y el pie?") : tx("¿Descartar el borrador?")}</AlertDialogTitle>
            <AlertDialogDescription>{confirm === "publish" ? tx("Se verán al momento en todas las páginas publicadas de tu web.") : tx("Se perderá todo lo preparado en la cabecera y el pie. La web publicada no cambia.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tx("Cancelar")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              const input = { expectedDraft: draftIdentity(state.data) };
              if (confirm === "publish") publish.mutate(input);
              else discard.mutate(input);
            }}>{confirm === "publish" ? tx("Publicar cabecera y pie") : tx("Descartar borrador")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
