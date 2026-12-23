/**
 * Adjuntos de la bandeja de WhatsApp Business (WA05): vista previa, reproducción y descarga de lo que envía el cliente y de lo
 * que envía el equipo, y selector de archivo para responder. Los archivos NUNCA tienen una dirección pública: cada vez se pide
 * al servidor un enlace firmado de pocos minutos (comprueba sesión, permiso y que el archivo es de esta conversación).
 * La IA no lee los adjuntos.
 */
import { useRef, useState } from "react";
import { Download, ExternalLink, FileText, Loader2, Mic, Paperclip, RefreshCw, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { toastError } from "@/lib/errorMessage";
import { useI18n } from "@/i18n/I18nProvider";
import { META_MEDIA, RETRYABLE_MEDIA_NOTES, checkMedia, formatBytes, mediaErrorCode, type WaAttachmentView } from "@shared/whatsappMedia";

/** Tipo de contenido a partir del que declara el navegador o, si no declara ninguno, de la extensión. */
const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  aac: "audio/aac", amr: "audio/amr", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", opus: "audio/ogg",
  mp4: "video/mp4", "3gp": "video/3gpp", "3gpp": "video/3gpp",
  pdf: "application/pdf", doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
};
export function guessType(f: Pick<File, "name" | "type">): string {
  const declared = (f.type || "").split(";")[0].trim().toLowerCase();
  if (declared && declared !== "application/octet-stream") return declared;
  return EXTENSION_TYPES[(f.name.split(".").pop() ?? "").toLowerCase()] ?? declared;
}

/** Traduce el mensaje de error de adjuntos del servidor; cualquier otro error se muestra tal cual. */
function useMediaError() {
  const { t } = useI18n();
  return (e: unknown) => {
    const code = e instanceof Error ? mediaErrorCode(e.message) : null;
    if (code) toast.error(t(`whatsappMedia.error.${code}`));
    else toastError(e);
  };
}

function Preview({ conversationId, a }: { conversationId: number; a: WaAttachmentView }) {
  const { t } = useI18n();
  const link = trpc.whatsappCloud.attachmentLink.useQuery({ conversationId, messageId: a.messageId, objectId: a.objectId }, { retry: false, staleTime: 4 * 60_000, refetchOnWindowFocus: false, enabled: a.previewable && a.kind !== "document" });
  if (a.kind === "document" || !a.previewable) return null;
  if (link.isLoading) return <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />{t("whatsappMedia.loading")}</p>;
  if (link.error || !link.data) return <p className="text-xs text-destructive">{t("whatsappMedia.linkFailed")}</p>;
  const url = link.data.url;
  if (a.kind === "image") return <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={a.fileName ?? t("whatsappMedia.kind.image")} loading="lazy" className="max-h-64 max-w-full rounded-md" /></a>;
  if (a.kind === "audio") return <audio controls preload="none" src={url} className="w-full max-w-xs" data-voice-note={a.contentType === "audio/ogg" ? "1" : undefined} />;
  return <video controls preload="metadata" src={url} className="max-h-64 max-w-full rounded-md" />;
}

/** Un adjunto (recibido o enviado): vista previa o reproductor, tipo, tamaño y descarga. */
export function AttachmentItem({ conversationId, a }: { conversationId: number; a: WaAttachmentView }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const onError = useMediaError();
  const [busy, setBusy] = useState(false);
  const fetchLink = async (download: boolean) => {
    setBusy(true);
    try {
      const l = await utils.whatsappCloud.attachmentLink.fetch({ conversationId, messageId: a.messageId, objectId: a.objectId }, { staleTime: 0 });
      if (download) {
        const el = document.createElement("a");
        el.href = l.url;
        el.download = a.fileName ?? "";
        el.rel = "noopener noreferrer";
        document.body.appendChild(el);
        el.click();
        el.remove();
      } else window.open(l.url, "_blank", "noopener,noreferrer");
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const Icon = a.kind === "audio" ? Mic : FileText;
  return (
    <div className="mt-1 space-y-1" data-attachment={a.kind}>
      <Preview conversationId={conversationId} a={a} />
      <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 p-2 text-xs text-foreground">
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-all font-medium">{a.fileName ?? (a.kind === "audio" ? t("whatsappMedia.voiceNote") : t(`whatsappMedia.kind.${a.kind}`))}</span>
        <span className="text-muted-foreground">{t(`whatsappMedia.kind.${a.kind}`)} · {formatBytes(a.sizeBytes)}</span>
        <span className="ml-auto flex gap-1">
          {a.contentType === "application/pdf" && (
            <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={busy} onClick={() => void fetchLink(false)}>
              <ExternalLink className="mr-1 h-3 w-3" />{t("whatsappMedia.open")}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" className="h-7 px-2" disabled={busy} onClick={() => void fetchLink(true)}>
            {busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Download className="mr-1 h-3 w-3" />}{t("whatsappMedia.download")}
          </Button>
        </span>
      </div>
    </div>
  );
}

/** Aviso de un adjunto entrante que no se pudo guardar (con «Reintentar descarga» si el fallo era transitorio). */
export function AttachmentNote({ messageId, code, mediaRef, readOnly, onDone }: { messageId: number; code: string; mediaRef: string | null; readOnly: boolean; onDone: () => void }) {
  const { t } = useI18n();
  const retry = trpc.whatsappCloud.retryMedia.useMutation({
    onSuccess: (r) => {
      if (r.outcome === "stored" || r.outcome === "duplicate") toast.success(t("whatsappMedia.retried"));
      else toast.error(t("whatsappMedia.retryFailed"));
      onDone();
    },
    onError: (e) => toastError(e),
  });
  const known = [
    "media_too_large", "media_unsupported_type", "media_kind_mismatch", "media_infected", "media_integrity", "media_not_configured", "media_download_failed", "media_scan_unavailable", "media_storage_unavailable",
  ].includes(code);
  if (!known) return null;
  return (
    <p role="note" data-media-note={code} className="mt-1 flex flex-wrap items-start gap-1 rounded-md bg-warning/10 p-2 text-xs text-foreground">
      <Paperclip className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{t(`whatsappMedia.note.${code}`)}</span>
      {!readOnly && RETRYABLE_MEDIA_NOTES.has(code) && mediaRef && (
        <Button type="button" size="sm" variant="outline" className="ml-auto h-6 px-2" disabled={retry.isPending} onClick={() => retry.mutate({ messageId })}>
          {retry.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}{retry.isPending ? t("whatsappMedia.retrying") : t("whatsappMedia.retry")}
        </Button>
      )}
    </p>
  );
}

/** Selector de archivo del equipo: valida el formato y el tamaño oficiales antes de enviar y manda el archivo con el texto como pie. */
export function AttachmentSender({ conversationId, caption, onSent }: { conversationId: number; caption: string; onSent: () => void }) {
  const { t } = useI18n();
  const onError = useMediaError();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const send = trpc.whatsappCloud.sendAttachment.useMutation({
    onSuccess: () => {
      toast.success(t("whatsappMedia.fileSent"));
      setFile(null);
      if (input.current) input.current.value = "";
      onSent();
    },
    onError,
  });
  const choose = (f: File | undefined) => {
    if (!f) return;
    const r = checkMedia({ type: guessType(f), sizeBytes: f.size });
    if (!r.ok) {
      const max = r.kind ? `${META_MEDIA[r.kind].maxBytes / (1024 * 1024)} MB` : "";
      toast.error(r.problem === "too_large" ? t("whatsappMedia.clientProblem.tooLarge", { max }) : r.problem === "empty" ? t("whatsappMedia.clientProblem.empty") : t("whatsappMedia.clientProblem.unsupported"));
      if (input.current) input.current.value = "";
      return;
    }
    setFile(f);
  };
  const submit = async () => {
    if (!file) return;
    const data = await new Promise<string>((resolve, reject) => {
      const rd = new FileReader();
      rd.onload = () => resolve(String(rd.result).split(",")[1] ?? "");
      rd.onerror = () => reject(rd.error);
      rd.readAsDataURL(file);
    }).catch(() => "");
    if (!data) return toast.error(t("whatsappMedia.error.empty"));
    send.mutate({ id: conversationId, fileName: file.name, contentBase64: data, mimeType: guessType(file) || undefined, caption: caption.trim() || undefined });
  };
  return (
    <div className="space-y-1" data-attachment-sender>
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-label={t("whatsappMedia.attach")} accept={Object.keys(EXTENSION_TYPES).map((e) => `.${e}`).join(",")} onChange={(e) => choose(e.target.files?.[0])} />
      {file ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 p-2 text-xs">
          <Paperclip className="h-3 w-3" aria-hidden="true" />
          <span className="min-w-0 break-all font-medium">{file.name}</span>
          <span className="text-muted-foreground">{formatBytes(file.size)}</span>
          <Button type="button" size="sm" className="ml-auto h-7" disabled={send.isPending} onClick={() => void submit()}>
            {send.isPending ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Send className="mr-1 h-3 w-3" />}{send.isPending ? t("whatsappMedia.sendingFile") : t("whatsappMedia.sendFile")}
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 px-2" aria-label={t("whatsappMedia.removeFile")} disabled={send.isPending} onClick={() => { setFile(null); if (input.current) input.current.value = ""; }}>
            <X className="h-3 w-3" />
          </Button>
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => input.current?.click()}>
          <Paperclip className="mr-1 h-4 w-4" />{t("whatsappMedia.attach")}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">{file ? t("whatsappMedia.captionNote") : t("whatsappMedia.attachHint")}</p>
    </div>
  );
}
