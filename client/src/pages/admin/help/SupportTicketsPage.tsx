/**
 * Soporte (/admin/soporte y /admin/soporte/:id): las incidencias de la empresa con el equipo de Elephant Source.
 *
 * Todo pasa por el servidor del Core (support.*), que habla con el plano de control con la empresa de la sesión.
 * Solo se ven las respuestas públicas del equipo (nunca notas internas ni quién atiende). Funciona también con la
 * cuenta en solo lectura o suspendida. Sin canal, se remite al correo de soporte.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { ArrowLeft, CheckCircle2, Clock, LifeBuoy, MessageSquarePlus, Paperclip, RotateCcw, Search, Send, Star, X } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { requestCsvOriginal } from "./csvOriginal";
import { AuthorAvatar, dayKey, formatBytes, linkify } from "./supportThread";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { toastError } from "@/lib/errorMessage";
import { useI18n } from "@/i18n/I18nProvider";
import { inputFromListRow, inputFromTimeline, presentTicket, type SupportStage } from "@shared/supportTicketPresentation";

type Status = "open" | "in_progress" | "waiting_customer" | "resolved" | "closed";
interface TicketView {
  id: number;
  title: string;
  category: string;
  status: Status;
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
  /** Respuesta pública del equipo que esta empresa aún no ha abierto. */
  unread?: boolean;
  /** Última respuesta pública del equipo y autor del último mensaje público (un Core anterior no los envía). */
  lastTeamReplyAt?: number | null;
  lastPublicBy?: "customer" | "team" | null;
  lastCustomerReplyAt?: number | null;
}
interface Entry {
  at: number;
  kind: "created" | "comment" | "status";
  author: "customer" | "support";
  text: string | null;
  status: Status | null;
}

const STATUS: Record<Status, { key: string; tone: string }> = {
  open: { key: "open", tone: "bg-info/10 text-info dark:bg-info/15 " },
  in_progress: { key: "in_progress", tone: "bg-info/10 text-info dark:bg-info/15 " },
  waiting_customer: { key: "waiting_customer", tone: "bg-warning/10 text-warning dark:bg-warning/15 " },
  resolved: { key: "resolved", tone: "bg-success/10 text-success dark:bg-success/15 " },
  closed: { key: "closed", tone: "bg-muted text-muted-foreground" },
};
const CATEGORY_VALUES = ["general", "technical", "billing", "account", "data"] as const;
const WHEN_FORMAT: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" };
const DAY_FORMAT: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" };
const HOUR_FORMAT: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

/** Etiquetas traducidas de estados y tipos, y fecha local. */
function useSupportText() {
  const { t, format: f } = useI18n();
  const statusLabel = (s: Status): string => {
    switch (s) {
      case "open": return t("help.support.status.open");
      case "in_progress": return t("help.support.status.in_progress");
      case "waiting_customer": return t("help.support.status.waiting_customer");
      case "resolved": return t("help.support.status.resolved");
      case "closed": return t("help.support.status.closed");
    }
  };
  const categoryLabel = (c: string): string => {
    switch (c) {
      case "general": return t("help.support.category.general");
      case "technical": return t("help.support.category.technical");
      case "billing": return t("help.support.category.billing");
      case "account": return t("help.support.category.account");
      case "data": return t("help.support.category.data");
      default: return c;
    }
  };
  const when = (ms: number) => f.dateTime(ms, WHEN_FORMAT);
  const day = (ms: number) => f.dateTime(ms, DAY_FORMAT);
  const hour = (ms: number) => f.dateTime(ms, HOUR_FORMAT);
  return { t, statusLabel, categoryLabel, when, day, hour };
}

const STAGE_TONE: Record<SupportStage, string> = {
  received: STATUS.open.tone,
  open: STATUS.open.tone,
  in_progress: STATUS.in_progress.tone,
  awaiting_customer: STATUS.waiting_customer.tone,
  awaiting_team: STATUS.in_progress.tone,
  reopened: STATUS.waiting_customer.tone,
  resolved: STATUS.resolved.tone,
  closed: STATUS.closed.tone,
};

/** Estado real de la incidencia para la empresa. «Recibida» solo al inicio; el resto, según el estado y el historial. */
function StageBadge({ stage }: { stage: SupportStage }) {
  const { t } = useSupportText();
  return <Badge variant="outline" className={cn("border-0", STAGE_TONE[stage])} data-testid="soporte-estado" data-stage={stage}>{t(`help.support.stage.${stage}`)}</Badge>;
}

/** Marca de quién tiene el turno, solo cuando consta (nunca se deduce solo por el último autor). */
function TurnBadge({ turn }: { turn: "customer" | "team" | "none" }) {
  const { t } = useSupportText();
  if (turn === "none") return null;
  return (
    <span data-testid="soporte-turno" data-turn={turn} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", turn === "customer" ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>
      {turn === "customer" ? <Clock className="w-3 h-3" aria-hidden="true" /> : <CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
      {turn === "customer" ? t("help.support.turnCustomer") : t("help.support.turnTeam")}
    </span>
  );
}

function NewTicketForm({ onCreated, onCancel }: { onCreated: (id: number) => void; onCancel: () => void }) {
  const { t, categoryLabel } = useSupportText();
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("technical");
  const [description, setDescription] = useState("");
  const utils = trpc.useUtils();
  const open = trpc.support.open.useMutation({
    onSuccess: (r) => {
      toast.success(t("help.support.created"));
      void utils.support.list.invalidate();
      onCreated((r as { ticket: TicketView }).ticket.id);
    },
    onError: (e) => toastError(e),
  });
  const valid = title.trim().length >= 3 && description.trim().length >= 10;
  return (
    <form
      className="rounded-xl border border-border bg-card p-5 space-y-3"
      aria-labelledby="soporte-nueva"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) open.mutate({ title: title.trim(), description: description.trim(), category: category as "general" });
      }}
    >
      <h2 id="soporte-nueva" className="font-semibold text-foreground">{t("help.support.newTitle")}</h2>
      <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
        <div className="space-y-1">
          <Label htmlFor="soporte-titulo">{t("help.support.subject")}</Label>
          <Input id="soporte-titulo" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder={t("help.support.subjectPlaceholder")} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="soporte-tipo">{t("help.support.type")}</Label>
          <select id="soporte-tipo" value={category} onChange={(e) => setCategory(e.target.value)} className="w-full h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground">
            {CATEGORY_VALUES.map((c) => (
              <option key={c} value={c}>{categoryLabel(c)}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="soporte-detalle">{t("help.support.what")}</Label>
        <Textarea id="soporte-detalle" value={description} maxLength={10_000} rows={5} onChange={(e) => setDescription(e.target.value)} placeholder={t("help.support.whatPlaceholder")} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!valid || open.isPending}>
          <Send className="w-4 h-4 mr-1.5" aria-hidden="true" />
          {open.isPending ? t("help.support.sending") : t("help.support.send")}
        </Button>
        <Button type="button" variant="outline" disabled={open.isPending} onClick={onCancel} data-testid="soporte-cancelar">
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

interface Resolution { confirmedAt: number | null; rating: { score: number; comment: string | null; at: number } | null }

/** Confirmar la resolución y valorar el servicio. Solo con un Core que devuelve el estado real (sin él no se ofrece nada). */
function ResolutionPanel({ id, status, resolution, onChanged }: { id: number; status: Status; resolution: Resolution; onChanged: () => void }) {
  const { t, when } = useSupportText();
  const [score, setScore] = useState(0);
  const [comment, setComment] = useState("");
  const confirm = trpc.support.confirmResolution.useMutation({ onSuccess: () => (toast.success(t("help.support.confirmedOk")), onChanged()), onError: (e) => (toastError(e), onChanged()) });
  const rate = trpc.support.rate.useMutation({ onSuccess: () => (toast.success(t("help.support.rateThanks")), onChanged()), onError: (e) => (toastError(e), onChanged()) });
  if (status !== "resolved" && status !== "closed") return null;
  const stars = (n: number) => (
    <span className="inline-flex" aria-hidden="true">{[1, 2, 3, 4, 5].map((i) => <Star key={i} className={cn("w-4 h-4", i <= n ? "fill-warning text-warning" : "text-muted-foreground")} />)}</span>
  );
  return (
    <section aria-label={t("help.support.closureTitle")} className="rounded-xl border border-border bg-card p-4 space-y-4" data-testid="soporte-cierre">
      <h2 className="text-sm font-semibold text-foreground">{t("help.support.closureTitle")}</h2>
      {(status === "resolved" || status === "closed") && resolution.confirmedAt ? (
        <p className="flex items-center gap-2 text-sm text-foreground" data-testid="soporte-confirmada"><CheckCircle2 className="w-4 h-4 text-success" aria-hidden="true" />{t("help.support.confirmedAt", { date: when(resolution.confirmedAt) })}</p>
      ) : status === "resolved" ? (
        <div className="space-y-2">
          <p className="text-sm text-foreground">{t("help.support.confirmAsk")}</p>
          <Button type="button" disabled={confirm.isPending} onClick={async () => { if (confirm.isPending) return; if (await confirmAction({ description: t("help.support.confirmWarn"), confirmLabel: t("help.support.confirmButton") })) confirm.mutate({ id }); }} data-testid="soporte-confirmar">
            <CheckCircle2 className="w-4 h-4 mr-1.5" aria-hidden="true" /> {confirm.isPending ? t("help.support.sending") : t("help.support.confirmButton")}
          </Button>
        </div>
      ) : null}
      {resolution.rating ? (
        <div className="space-y-1" data-testid="soporte-valoracion-hecha">
          <p className="flex items-center gap-2 text-sm text-foreground">{stars(resolution.rating.score)}<span>{t("help.support.ratedAs", { n: resolution.rating.score })}</span></p>
          {resolution.rating.comment && <p className="text-sm text-muted-foreground whitespace-pre-wrap break-words">{resolution.rating.comment}</p>}
        </div>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (score < 1 || rate.isPending) return;
            rate.mutate({ id, score, ...(comment.trim() ? { comment: comment.trim() } : {}) });
          }}
        >
          <p id={`valorar-${id}`} className="text-sm text-foreground">{t("help.support.rateTitle")}</p>
          <div role="radiogroup" aria-labelledby={`valorar-${id}`} className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" role="radio" aria-checked={score === n} aria-label={t("help.support.rateStar", { n })} data-testid={`soporte-estrella-${n}`} onClick={() => setScore(n)} className="rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Star className={cn("w-6 h-6", n <= score ? "fill-warning text-warning" : "text-muted-foreground")} aria-hidden="true" />
              </button>
            ))}
          </div>
          <Textarea aria-label={t("help.support.rateComment")} placeholder={t("help.support.rateComment")} value={comment} rows={2} maxLength={1000} onChange={(e) => setComment(e.target.value)} />
          <Button type="submit" variant="outline" disabled={score < 1 || rate.isPending} data-testid="soporte-valorar">{rate.isPending ? t("help.support.sending") : t("help.support.rateSend")}</Button>
        </form>
      )}
    </section>
  );
}

function TicketDetail({ id }: { id: number }) {
  const { t, statusLabel, categoryLabel, when, day, hour } = useSupportText();
  const utils = trpc.useUtils();
  // El hilo se actualiza solo: una respuesta del equipo aparece sin recargar (al volver a la pestaña y cada 15 s)
  const q = trpc.support.get.useQuery({ id }, { retry: false, refetchInterval: 15_000, refetchOnWindowFocus: true });
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const refresh = () => {
    void utils.support.get.invalidate({ id });
    void utils.support.list.invalidate();
  };
  const [pending, setPending] = useState<Array<{ id: number; name: string; at: number }>>([]);
  const files = trpc.support.files.useQuery({ id }, { retry: false, refetchInterval: 30_000 });
  const upload = trpc.support.uploadFile.useMutation({ onError: (e) => toastError(e) });
  const download = trpc.support.downloadFile.useMutation({
    onSuccess: (f) => {
      if (f.variant === "safe") toast.info(t("help.support.csvSafe", { n: f.neutralized }));
      else if (f.variant === "review") toast.info(t("help.support.csvReview", { n: f.neutralized }));
      const bytes = Uint8Array.from(Array.from(atob(f.contentBase64)), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: f.contentType }));
      const a = document.createElement("a");
      a.href = url;
      a.download = f.fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    onError: (e) => (toast.error(/analiz|bloquead|scan|restringid/i.test(String((e as { message?: string }).message)) ? String((e as { message?: string }).message) : /retirado|withdrawn|410|gone/i.test(String((e as { message?: string }).message)) ? t("help.support.fileWithdrawn") : t("help.support.fileDownloadError")), void files.refetch()),
  });
  const requestWithdrawal = trpc.support.requestFileWithdrawal.useMutation({ onSuccess: () => (toast.success(t("help.support.withdrawRequested")), void files.refetch()), onError: (e) => (toastError(e), void files.refetch()) });
  const [withdrawFor, setWithdrawFor] = useState<number | null>(null);
  const [withdrawReason, setWithdrawReason] = useState("");
  const closeWithdraw = () => { setWithdrawFor(null); setWithdrawReason(""); };
  const withdrawValid = withdrawReason.trim().length >= 5;
  const reply = trpc.support.reply.useMutation({
    onSuccess: () => (setSendFailed(false), setText(""), setPending([]), refresh(), void files.refetch(), toast.success(t("help.support.sentOk"))),
    onError: (e) => (setSendFailed(true), toastError(e), void files.refetch()), // el texto escrito se conserva siempre
    onSettled: () => { sendingRef.current = false; },
  });
  const pick = async (list: FileList | null) => {
    for (const f of Array.from(list ?? []).slice(0, 5 - pending.length)) {
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(buf.subarray(i, i + 0x8000)));
      try {
        const r = (await upload.mutateAsync({ id, filename: f.name, contentBase64: btoa(bin) })) as { attachment: { id: number; fileName: string } };
        setPending((p) => [...p, { id: r.attachment.id, name: r.attachment.fileName, at: Date.now() }]);
      } catch {
        /* el aviso ya lo muestra onError */
      }
    }
  };
  const sendingRef = useRef(false); // evita el doble envío aunque se pulse dos veces antes de que React deshabilite el botón
  const [sendFailed, setSendFailed] = useState(false);
  const reopen = trpc.support.reopen.useMutation({ onSuccess: () => (setReason(""), refresh(), toast.success(t("help.support.reopened"))), onError: (e) => toastError(e) });
  const data = q.data as { ticket: TicketView; timeline: Entry[]; resolution?: Resolution } | undefined;

  // Abrir la incidencia marca sus respuestas como leídas (idempotente); mientras se ve, se avisa de que hay respuesta nueva
  const [fresh, setFresh] = useState(false);
  const markRead = trpc.support.markRead.useMutation({
    onSuccess: () => {
      void utils.support.list.invalidate();
      void utils.support.get.invalidate({ id });
    },
  });
  const view = useMemo(() => (data ? presentTicket(inputFromTimeline(data.ticket.status, data.timeline)) : null), [data]);
  const lastTeamEntry = data ? data.timeline.filter((e) => e.author === "support" && e.kind === "comment").map((e) => e.at).sort((a, b) => b - a)[0] ?? null : null;
  const unread = !!data?.ticket.unread;
  useEffect(() => {
    if (!unread) return;
    setFresh(true);
    if (!markRead.isPending) markRead.mutate({ id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread, data?.ticket.updatedAt]);

  return (
    <div className="space-y-4">
      <Link href="/admin/soporte" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="w-4 h-4" aria-hidden="true" /> {t("help.support.myTickets")}
      </Link>
      {q.isLoading && <PanelLoading label={t("help.support.loadingTicket")} />}
      {q.isError && <PanelError error={q.error} onRetry={() => q.refetch()} title={t("help.support.loadTicketError")} />}
      {data && (
        <>
          <header className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold text-foreground flex-1 min-w-0 break-words">{data.ticket.title}</h1>
              {view && <StageBadge stage={view.stage} />}
            </div>
            <p className="text-sm text-muted-foreground">{t("help.support.meta", { id: data.ticket.id, category: categoryLabel(data.ticket.category), date: when(data.ticket.createdAt) })}</p>
          </header>

          <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
          <aside aria-label={t("help.support.summary")} className="order-first lg:order-none lg:col-start-2 lg:row-start-1 rounded-xl border border-border bg-card p-4 space-y-3 lg:sticky lg:top-4" data-testid="soporte-resumen">
            <h2 className="text-sm font-semibold text-foreground">{t("help.support.summary")}</h2>
            {view && (
              <div className="rounded-lg bg-muted/50 p-3 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">{t("help.support.summaryNext")}</span><TurnBadge turn={view.turn} /></div>
                <p className="text-sm text-foreground" data-testid="soporte-siguiente">{t(`help.support.next.${view.next}`)}</p>
              </div>
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-muted-foreground">{t("help.support.summaryStatus")}</dt><dd className="text-foreground">{view ? t(`help.support.stage.${view.stage}`) : statusLabel(data.ticket.status)}</dd>
              <dt className="text-muted-foreground">{t("help.support.summaryLastReply")}</dt><dd className="text-foreground" data-testid="soporte-ultima-respuesta">{lastTeamEntry ? when(lastTeamEntry) : t("help.support.noTeamReply")}</dd>
              <dt className="text-muted-foreground">{t("help.support.summaryCreated")}</dt><dd className="text-foreground">{when(data.ticket.createdAt)}</dd>
              <dt className="text-muted-foreground">{t("help.support.summaryType")}</dt><dd className="text-foreground">{categoryLabel(data.ticket.category)}</dd>
              {data.resolution && (data.ticket.status === "resolved" || data.ticket.status === "closed") && (
                <>
                  <dt className="text-muted-foreground">{t("help.support.summaryResolution")}</dt><dd className="text-foreground" data-testid="soporte-resumen-confirmacion">{data.resolution.confirmedAt ? t("help.support.confirmedShort") : t("help.support.unconfirmed")}</dd>
                  <dt className="text-muted-foreground">{t("help.support.summaryRating")}</dt><dd className="text-foreground" data-testid="soporte-resumen-valoracion">{data.resolution.rating ? t("help.support.ratedAs", { n: data.resolution.rating.score }) : t("help.support.unrated")}</dd>
                </>
              )}
              <dt className="text-muted-foreground">{t("help.support.summaryNumber")}</dt><dd className="text-foreground">#{data.ticket.id}</dd>
            </dl>
          </aside>
          <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
          {fresh && (
            <p role="status" className="rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-sm text-foreground">
              {t("help.support.newReply")}: {t("help.support.newReplyHint")}
            </p>
          )}
          <h2 className="text-sm font-semibold text-foreground">{t("help.support.conversation")}</h2>
          <ol className="space-y-3" aria-label={t("help.support.history")} data-testid="soporte-conversacion">
            {data.timeline.map((e, i) => {
              const newDay = i === 0 || dayKey(e.at) !== dayKey(data.timeline[i - 1].at);
              const sep = newDay ? (
                <li key={`d${i}`} className="flex items-center gap-2 pt-2 text-xs font-medium capitalize text-muted-foreground" data-testid="soporte-dia">
                  <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  <span>{day(e.at)}</span>
                  <span className="h-px flex-1 bg-border" aria-hidden="true" />
                </li>
              ) : null;
              if (e.kind === "status" && !e.text) {
                return (
                  <li key={i} className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
                    {sep ? <span className="sr-only">{day(e.at)}</span> : null}
                    <span className="h-px flex-1 bg-border" aria-hidden="true" />
                    <span>{t("help.support.statusLabel", { status: e.status && STATUS[e.status] ? statusLabel(e.status) : String(e.status ?? "") })} · {hour(e.at)}</span>
                    <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  </li>
                );
              }
              const mine = e.author === "customer";
              const who = mine ? t("help.support.authorCustomer") : t("help.support.authorSupport");
              return (
                <li key={i} data-author={e.author} className={cn("flex gap-2.5", mine && "flex-row-reverse")}>
                  <AuthorAvatar author={e.author} label={who} />
                  <div className={cn("min-w-0 max-w-[88%] rounded-xl p-3.5 text-sm border", mine ? "bg-primary/5 border-primary/20" : "bg-card border-border")}>
                    <p className="text-xs text-muted-foreground mb-1.5">
                      <span className="font-medium text-foreground">{who}</span> · {hour(e.at)}
                    </p>
                    {e.kind === "status" && e.status && <p className="text-xs font-medium text-foreground mb-1">{t("help.support.statusLabel", { status: STATUS[e.status] ? statusLabel(e.status) : e.status })}</p>}
                    {e.text && <p className="whitespace-pre-wrap break-words text-foreground leading-relaxed">{linkify(e.text)}</p>}
                  </div>
                </li>
              );
            })}
          </ol>

          {((files.data as { attachments?: Array<{ id: number; fileName: string; sizeBytes: number; withdrawn?: boolean; withdrawnAt?: number | null; scan?: string; canRequestWithdrawal?: boolean; request?: { state: "pending" | "accepted" | "rejected"; note?: string | null } | null }> } | undefined)?.attachments ?? []).length > 0 && (
            <section aria-label={t("help.support.files")} className="space-y-1">
              <h2 className="text-sm font-medium text-foreground">{t("help.support.files")}</h2>
              <ul className="flex flex-wrap gap-2">
                {((files.data as { attachments: Array<{ id: number; fileName: string; sizeBytes: number; withdrawn?: boolean; withdrawnAt?: number | null; scan?: string; canRequestWithdrawal?: boolean; request?: { state: "pending" | "accepted" | "rejected"; note?: string | null } | null }> }).attachments).map((a) => (
                  <li key={a.id}>
                    {a.withdrawn ? (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground" data-testid="archivo-retirado">
                        <Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> <s>{a.fileName}</s> · {t("help.support.fileWithdrawn")}{a.withdrawnAt ? ` · ${when(a.withdrawnAt)}` : ""}
                      </span>
                    ) : a.request?.state === "pending" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground" data-testid="archivo-solicitud" role="status">
                        <Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> {a.fileName} · {t("help.support.withdrawPending")}
                      </span>
                    ) : a.scan === "scanning" || a.scan === "blocked" || a.scan === "failed" ? (
                      <span className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ${a.scan === "scanning" ? "border-border text-muted-foreground" : "border-destructive/40 text-destructive"}`} data-testid={`archivo-${a.scan}`} role="status">
                        <Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> {a.fileName} · {t(`help.support.scan_${a.scan}`)}
                      </span>
                    ) : a.scan === "unscanned" ? (
                    <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs hover:bg-accent" data-testid="archivo-sin-analizar" onClick={() => { void requestCsvOriginal(t("help.support.unscannedWarn"), t("help.support.unscannedConfirm"), confirmAction, () => download.mutate({ id, fileId: a.id, acceptUnscanned: true })); }}>
                      <Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> {a.fileName}
                      <span className="ml-1 rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">{t("help.support.scan_unscanned")}</span>
                    </button>
                    ) : (
                    <>
                    <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs hover:bg-accent" onClick={() => download.mutate({ id, fileId: a.id })}>
                      <Paperclip className="w-3.5 h-3.5" aria-hidden="true" /> {a.fileName}
                      {a.sizeBytes > 0 && <span className="text-muted-foreground">· {formatBytes(a.sizeBytes)}</span>}
                    </button>
                    {/\.csv$/i.test(a.fileName) && (
                      <button type="button" className="ml-1 text-xs text-muted-foreground underline" data-testid="csv-original" onClick={() => { void requestCsvOriginal(t("help.support.csvOriginalWarn"), t("help.support.csvOriginalConfirm"), confirmAction, () => download.mutate({ id, fileId: a.id, original: true })); }}>
                        {t("help.support.csvOriginal")}
                      </button>
                    )}
                    {a.canRequestWithdrawal && (
                      <button type="button" className="ml-1 text-xs text-muted-foreground underline" data-testid="solicitar-retirada" onClick={() => { setWithdrawReason(""); setWithdrawFor(a.id); }}>
                        {t("help.support.withdrawRequest")}
                      </button>
                    )}
                    {a.request?.state === "rejected" && <span className="ml-1 text-xs text-muted-foreground" data-testid="solicitud-rechazada">{t("help.support.withdrawRejected")}{a.request.note ? `: ${a.request.note}` : ""}</span>}
                    </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {data.ticket.status !== "resolved" && data.ticket.status !== "closed" && (
            <form
              className="space-y-2"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (!text.trim()) return;
                // Los archivos subidos caducan a las 24 h sin enviarse: se avisa y se quitan SIN perder el texto escrito
                if (sendingRef.current || reply.isPending) return; // un envío en curso: no se duplica
                const stale = pending.filter((p) => Date.now() - p.at > 23.5 * 3600_000);
                if (stale.length) {
                  setPending((l) => l.filter((x) => !stale.includes(x)));
                  toast.error(t("help.support.attachExpired", { name: stale.map((s) => s.name).join(", ") }));
                  return;
                }
                sendingRef.current = true;
                setSendFailed(false);
                reply.mutate({ id, text: text.trim(), ...(pending.length ? { attachmentIds: pending.map((p) => p.id) } : {}) });
              }}
            >
              <Label htmlFor="soporte-respuesta">{t("help.support.reply")}</Label>
              <Textarea id="soporte-respuesta" value={text} rows={4} maxLength={5000} disabled={reply.isPending} onChange={(e) => (setText(e.target.value), setSendFailed(false))} />
              {/* Sin servicio de adjuntos (interruptor apagado) la consulta falla: no se ofrece adjuntar */}
              {files.isSuccess && (
                <div className="space-y-1">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm text-primary hover:underline">
                    <Paperclip className="w-4 h-4" aria-hidden="true" /> {upload.isPending ? t("help.support.sending") : t("help.support.attach")}
                    <input
                      type="file"
                      multiple
                      className="sr-only"
                      data-testid="soporte-adjuntar"
                      disabled={upload.isPending || pending.length >= 5}
                      accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.docx,.xlsx,.txt,.csv,.log"
                      onChange={(ev) => {
                        void pick(ev.target.files);
                        ev.target.value = "";
                      }}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">{t("help.support.attachHint")}</p>
                  {pending.length > 0 && (
                    <ul className="flex flex-wrap gap-2">
                      {pending.map((p) => (
                        <li key={p.id} className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs">
                          {p.name}
                          <button type="button" aria-label={t("help.support.attachRemove", { name: p.name })} onClick={() => setPending((l) => l.filter((x) => x.id !== p.id))}>
                            <X className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div role="status" aria-live="polite" className="min-h-[1.25rem] text-sm">
                {reply.isPending && <span className="text-muted-foreground">{t("help.support.sendWait")}</span>}
                {sendFailed && !reply.isPending && <span className="text-destructive" data-testid="soporte-error-envio">{t("help.support.sendFailed")}</span>}
              </div>
              <Button type="submit" disabled={!text.trim() || reply.isPending} data-testid="soporte-enviar-respuesta">
                <Send className="w-4 h-4 mr-1.5" aria-hidden="true" /> {reply.isPending ? t("help.support.sending") : sendFailed ? t("help.support.sendRetry") : t("help.support.sendReply")}
              </Button>
            </form>
          )}

          {data.resolution && <ResolutionPanel id={id} status={data.ticket.status} resolution={data.resolution} onChanged={refresh} />}
          {data.ticket.status === "resolved" && (
            <form
              className="rounded-xl border border-dashed border-border p-4 space-y-2"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (reason.trim().length >= 3) reopen.mutate({ id, reason: reason.trim() });
              }}
            >
              <p className="text-sm text-foreground">{t("help.support.reopenHint")}</p>
              <Textarea aria-label={t("help.support.reopenReason")} value={reason} rows={2} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
              <Button type="submit" variant="outline" disabled={reason.trim().length < 3 || reopen.isPending}>
                <RotateCcw className="w-4 h-4 mr-1.5" aria-hidden="true" /> {t("help.support.reopen")}
              </Button>
            </form>
          )}
          {data.ticket.status === "closed" && <p className="text-sm text-muted-foreground">{t("help.support.closedText")}</p>}
          </div>
          </div>
        </>
      )}
      <Dialog open={withdrawFor !== null} onOpenChange={(o) => { if (!o) closeWithdraw(); }}>
        <DialogContent>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (withdrawFor === null || !withdrawValid || requestWithdrawal.isPending) return;
              requestWithdrawal.mutate({ id, fileId: withdrawFor, reason: withdrawReason.trim() });
              closeWithdraw();
            }}
          >
            <DialogHeader>
              <DialogTitle>{t("help.support.withdrawTitle")}</DialogTitle>
              <DialogDescription>{t("help.support.withdrawPrompt")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-1">
              <Label htmlFor="soporte-retirada-motivo">{t("help.support.withdrawReasonLabel")}</Label>
              <Textarea id="soporte-retirada-motivo" data-testid="soporte-retirada-motivo" value={withdrawReason} rows={3} maxLength={500} onChange={(e) => setWithdrawReason(e.target.value)} aria-describedby="soporte-retirada-ayuda" />
              <p id="soporte-retirada-ayuda" className={cn("text-xs", withdrawReason.length > 0 && !withdrawValid ? "text-destructive" : "text-muted-foreground")}>{t("help.support.withdrawReasonShort")}</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeWithdraw}>{t("common.cancel")}</Button>
              <Button type="submit" disabled={!withdrawValid || requestWithdrawal.isPending} data-testid="soporte-retirada-enviar">{t("help.support.withdrawSubmit")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function SupportTicketsPage() {
  const { t: tr, categoryLabel, when } = useSupportText();
  const [, params] = useRoute("/admin/soporte/:id");
  const [, navigate] = useLocation();
  const available = trpc.support.available.useQuery(undefined, { staleTime: 300_000, retry: false });
  const list = trpc.support.list.useQuery(undefined, { enabled: available.data === true, retry: false });
  const [creating, setCreating] = useState(false);
  const selected = params?.id && /^\d+$/.test(params.id) ? Number(params.id) : null;
  const allTickets = ((list.data as { tickets?: TicketView[] } | undefined)?.tickets ?? []).slice().sort((a, b) => b.updatedAt - a.updatedAt);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "waiting" | "open" | "resolved" | "closed">("all");
  const rows = useMemo(() => allTickets.map((tk) => ({ tk, view: presentTicket(inputFromListRow({ status: tk.status, lastTeamReplyAt: tk.lastTeamReplyAt ?? null, lastPublicBy: tk.lastPublicBy ?? undefined })) })), [allTickets]);
  const counts = { all: rows.length, waiting: rows.filter((r) => r.view.turn === "customer").length, open: rows.filter((r) => r.tk.status !== "resolved" && r.tk.status !== "closed").length, resolved: rows.filter((r) => r.tk.status === "resolved").length, closed: rows.filter((r) => r.tk.status === "closed").length };
  const q = query.trim().toLowerCase().replace(/^#/, "");
  const visible = rows.filter(({ tk, view }) => {
    if (filter === "waiting" && view.turn !== "customer") return false;
    if (filter === "open" && (tk.status === "resolved" || tk.status === "closed")) return false;
    if (filter === "resolved" && tk.status !== "resolved") return false;
    if (filter === "closed" && tk.status !== "closed") return false;
    return !q || tk.title.toLowerCase().includes(q) || String(tk.id) === q;
  });
  const tickets = visible;

  return (
    <AdminLayout>
      <div className="max-w-6xl space-y-6">
        {selected !== null && available.data ? (
          <TicketDetail id={selected} />
        ) : (
          <>
            <PanelPageHeader
              icon={<LifeBuoy />}
              title={tr("help.support.title")}
              description={tr("help.support.subtitle")}
              actions={available.data && !creating ? (
                <Button type="button" onClick={() => setCreating(true)}>
                  <MessageSquarePlus className="w-4 h-4 mr-1.5" aria-hidden="true" /> {tr("help.support.new")}
                </Button>
              ) : undefined}
            />

            {available.isSuccess && !available.data && (
              <section className="rounded-xl border border-border bg-card p-5 flex gap-3">
                <LifeBuoy className="w-5 h-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">
                  {tr("help.support.unavailable").split(/(<link>.*?<\/link>)/g).map((part, i) =>
                    part.startsWith("<link>") ? <Link key={i} href="/admin/ayuda" className="underline underline-offset-4">{part.slice(6, -7)}</Link> : part,
                  )}
                </p>
              </section>
            )}

            {creating && <NewTicketForm onCreated={(id) => (setCreating(false), navigate(`/admin/soporte/${id}`))} onCancel={() => setCreating(false)} />}

            {list.isLoading && <PanelLoading label={tr("help.support.loadingList")} />}
            {list.isError && <PanelError error={list.error} onRetry={() => list.refetch()} title={tr("help.support.loadListError")} />}
            {list.isSuccess && rows.length === 0 && !creating && <PanelEmpty icon={<LifeBuoy />} title={tr("help.support.empty")} />}

            {rows.length > 0 && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center" data-testid="soporte-barra">
                <div className="relative flex-1 min-w-0">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("help.support.search")} aria-label={tr("help.support.search")} className="pl-9" data-testid="soporte-buscar" />
                </div>
                <div role="group" aria-label={tr("help.support.filters")} className="flex flex-wrap gap-2">
                  {(["all", "waiting", "open", "resolved", "closed"] as const).map((f) => (
                    <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} data-testid={`soporte-filtro-${f}`}
                      className={cn("rounded-full border px-3 py-1 text-sm", filter === f ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:bg-muted/50")}>
                      {tr(`help.support.filter${f === "all" ? "All" : f === "waiting" ? "Waiting" : f === "open" ? "Open" : f === "resolved" ? "Resolved" : "Closed"}`)} <span className="text-xs opacity-70">{counts[f]}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {rows.length > 0 && tickets.length === 0 && (
              <div className="rounded-xl border border-dashed border-border p-6 text-center space-y-2" data-testid="soporte-sin-resultados">
                <p className="text-sm text-muted-foreground">{tr("help.support.noResults")}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => (setQuery(""), setFilter("all"))}>{tr("help.support.clearFilters")}</Button>
              </div>
            )}

            {tickets.length > 0 && (
              <ul className="divide-y divide-border rounded-xl border border-border bg-card" data-testid="soporte-lista">
                {tickets.map(({ tk, view }) => (
                  <li key={tk.id}>
                    <Link href={`/admin/soporte/${tk.id}`} className="flex flex-wrap items-start gap-3 px-4 py-3 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="flex-1 min-w-0 space-y-0.5">
                        <span className={cn("block text-foreground break-words", tk.unread ? "font-bold" : "font-medium")}>{tk.title}</span>
                        <span className="block text-xs text-muted-foreground">{tr("help.support.updated", { id: tk.id, category: categoryLabel(tk.category), date: when(tk.updatedAt) })}</span>
                        <span className="block text-xs text-muted-foreground">{tk.lastTeamReplyAt ? tr("help.support.lastTeamReply", { date: when(tk.lastTeamReplyAt) }) : tr("help.support.noTeamReply")}</span>
                        <span className="block text-sm text-foreground/80" data-testid="soporte-siguiente-fila">{tr(`help.support.next.${view.next}`)}</span>
                      </span>
                      <span className="flex flex-col items-end gap-1.5">
                        <span className="flex items-center gap-2">
                          {tk.unread && <Badge className="border-0 bg-info/15 text-info" data-testid="respuesta-nueva">{tr("help.support.newReply")}</Badge>}
                          <StageBadge stage={view.stage} />
                        </span>
                        <TurnBadge turn={view.turn} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
