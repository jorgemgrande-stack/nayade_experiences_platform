/**
 * Elephant Connect · WhatsApp AI (/admin/atencion-comercial/whatsapp-business): bandeja de WhatsApp Business con el
 * número PROPIO de la empresa (WhatsApp Cloud API de Meta). Conversaciones y mensajes con su estado de entrega; texto
 * libre dentro de la ventana de 24 h y, fuera de ella, plantillas aprobadas; sugerencias de la IA que el agente revisa
 * y envía; configuración de la IA (apagada por defecto, modo automático con horario, tope diario y traspaso a una
 * persona) y su registro. La autorización real (licencia `whatsapp-ai` y rol) la aplica el servidor.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, Bot, CheckCircle2, Clock, ExternalLink, Copy, Link2, Loader2, MessageSquare, Plus, RefreshCw, Save, Send, Sparkles, UserRound, Wifi, Building2, FileText, KeyRound, Phone, Rocket, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Link, useSearch } from "wouter";
import AdminLayout from "@/components/AdminLayout";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AiCreditsCard } from "@/components/ai/AiCreditsCard";
import { WhatsAppMetaConnect } from "@/components/WhatsAppMetaConnect";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { ModuleSetupHeader, type ModuleAction } from "@/components/admin/connect/ModuleSetupHeader";
import { ModuleSetupFlow, type FlowStep } from "@/components/admin/connect/ModuleSetupFlow";
import { useModuleLicence } from "@/components/admin/connect/useModuleLicence";
import { integrationsHref, modulePhase, type ModuleLicence, type ModuleStep, type ModuleStepState } from "@shared/connectModuleState";
import { HeroCard, MetricCard, PersonAvatar } from "@/components/admin/PanelVisual";
import { toastError } from "@/lib/errorMessage";
import { WhatsappNumberStep } from "../telefonia/WhatsappNumberStep";
import { KNOWLEDGE_KINDS, KNOWLEDGE_KIND_LABELS, RECEPTION_LIMITS, isHumanHoursNow, WEEKDAY_LABELS, WEEKDAY_ORDER, type HoursRange, type KnowledgeKind, type Weekday } from "@shared/receptionAi";
import {
  AI_LOG_OUTCOME_LABELS,
  HANDOFF_REASON_LABELS,
  pendingHandoffReason,
  MESSAGE_ORIGIN_LABELS,
  MESSAGE_STATUS_LABELS,
  WHATSAPP_PROVIDER,
  WHATSAPP_AI_MODES,
  WHATSAPP_AI_MODE_LABELS,
  WHATSAPP_LIMITS,
  formatInZone,
  renderTemplate,
  type AiLogOutcome,
  type MessageOrigin,
  type MessageStatus,
  type MetaRequirement,
  type SetupStep,
  type WhatsappAiMode,
} from "@shared/whatsappCloud";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const sectionClass = "space-y-4 rounded-xl border border-border bg-card p-4";
/** Fechas en la zona horaria de la empresa (la de su configuración de WhatsApp). */
function useFmt() {
  const tz = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false, staleTime: 60_000 }).data?.timezone;
  return (iso: string | null) => formatInZone(iso, tz);
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5 text-sm font-medium text-foreground">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** Sección de formulario: título, ayuda breve y contenido, con la misma tarjeta en todas las pestañas. */
function Section({ icon, title, help, children, id }: { icon?: React.ReactNode; title: string; help?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={sectionClass}>
      <div className="flex items-start gap-3">
        {icon && <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">{icon}</span>}
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          {help && <p className="text-sm text-muted-foreground">{help}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Retención de conversaciones (política por empresa). El borrado automático lo activa Elephant Source cuando está aprobado. */
function PrivacySection() {
  const q = trpc.whatsappCloud.retentionPolicy.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [days, setDays] = useState(0);
  useEffect(() => {
    if (q.data) setDays(q.data.days);
  }, [q.data]);
  const save = trpc.whatsappCloud.saveRetentionPolicy.useMutation({ onSuccess: (r) => (setDays(r.days), toast.success("Política de retención guardada")), onError: (e) => toastError(e) });
  return (
    <Section title="Privacidad y retención" help="Plazo máximo de conservación de las conversaciones. 0 = sin límite (por defecto). El borrado automático solo se aplica cuando Elephant Source lo activa en la plataforma; mientras tanto puedes eliminar los datos de un contacto desde su conversación.">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input type="number" className="sm:w-40" min={0} max={q.data?.max ?? 3650} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Días de conservación de las conversaciones" />
        <span className="text-sm text-muted-foreground">días (de {q.data?.min ?? 30} a {q.data?.max ?? 3650}, o 0)</span>
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate({ days })}>
          Guardar
        </Button>
      </div>
    </Section>
  );
}

/** Correos adicionales que reciben el aviso cuando una conversación pasa a una persona (además del propietario). */
function HandoffEmailsSection() {
  const q = trpc.whatsappCloud.handoffEmails.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [text, setText] = useState("");
  const [perConv, setPerConv] = useState<number>(WHATSAPP_LIMITS.autoPerConversation);
  useEffect(() => {
    if (q.data) {
      setText(q.data.emails.join(", "));
      setPerConv(q.data.autoPerConversation);
    }
  }, [q.data]);
  const save = trpc.whatsappCloud.saveHandoffEmails.useMutation({
    onSuccess: (r) => {
      setText(r.emails.join(", "));
      setPerConv(r.autoPerConversation);
      toast.success("Guardado");
    },
    onError: (e) => toastError(e),
  });
  return (
    <Section title="Avisos y límite por conversación" help="Además del propietario, estas personas reciben un correo cuando una conversación pasa a atención humana (máximo 5, separados por comas). El límite de respuestas automáticas por conversación protege tu consumo de IA: al alcanzarlo, la conversación pasa a una persona.">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="ventas@tuempresa.es, soporte@tuempresa.es" aria-label="Correos que reciben los avisos de derivación" />
        <Input type="number" className="sm:w-32" min={WHATSAPP_LIMITS.autoPerConversationMin} max={WHATSAPP_LIMITS.autoPerConversationMax} value={perConv} onChange={(e) => setPerConv(Number(e.target.value))} aria-label="Respuestas automáticas por conversación" />
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate({ emails: text.split(/[,;\s]+/).filter(Boolean), autoPerConversation: perConv })}>
          Guardar
        </Button>
      </div>
    </Section>
  );
}

function copy(text: string) {
  void navigator.clipboard?.writeText(text).then(() => toast.success("Copiado"), () => toast.error("No se ha podido copiar"));
}

// ─── Bandeja ──────────────────────────────────────────────────────────────────

function TemplateSender({ conversationId, onSent }: { conversationId: number; onSent: () => void }) {
  const t = trpc.whatsappCloud.templates.useQuery(undefined, { retry: false });
  const [sel, setSel] = useState("");
  const [params, setParams] = useState<string[]>([]);
  const send = trpc.whatsappCloud.sendTemplate.useMutation({
    onSuccess: () => {
      toast.success("Plantilla enviada");
      setParams([]);
      onSent();
    },
    onError: (e) => toastError(e),
  });
  const tpl = t.data?.find((x) => `${x.name}:${x.language}` === sel) ?? null;
  useEffect(() => setParams(tpl ? Array.from({ length: tpl.params }, () => "") : []), [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  if (t.isLoading) return <PanelLoading label="Cargando plantillas…" />;
  if (t.error) return <PanelError error={t.error} onRetry={() => t.refetch()} />;
  if (!t.data?.length) return <p className="text-sm text-muted-foreground">Tu cuenta no tiene plantillas aprobadas. Créalas en el Administrador de WhatsApp de Meta y espera a que Meta las apruebe.</p>;
  return (
    <div className="space-y-3">
      <Field label="Plantilla aprobada">
        <select className={selectClass} value={sel} onChange={(e) => setSel(e.target.value)}>
          <option value="">Elige una plantilla…</option>
          {t.data.map((x) => (
            <option key={`${x.name}:${x.language}`} value={`${x.name}:${x.language}`}>{x.name} ({x.language}{x.category ? ` · ${x.category.toLowerCase()}` : ""})</option>
          ))}
        </select>
      </Field>
      {tpl && (
        <>
          {params.map((p, i) => (
            <Field key={i} label={`Dato {{${i + 1}}}`}>
              <Input value={p} maxLength={WHATSAPP_LIMITS.templateParamMax} onChange={(e) => setParams(params.map((x, j) => (j === i ? e.target.value : x)))} />
            </Field>
          ))}
          <p className="whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 text-sm text-foreground">{renderTemplate(tpl.body || `[Plantilla ${tpl.name}]`, params.map((p) => p || "…"))}</p>
          <Button onClick={() => send.mutate({ id: conversationId, name: tpl.name, language: tpl.language, params })} disabled={send.isPending || params.some((p) => !p.trim())}>
            <Send className="mr-2 h-4 w-4" />Enviar plantilla
          </Button>
        </>
      )}
    </div>
  );
}

function ConversationView({ id, aiMode, onBack, readOnly = false, onOpenSettings }: { id: number; aiMode: WhatsappAiMode; onBack?: () => void; readOnly?: boolean; onOpenSettings?: () => void }) {
  const fmt = useFmt();
  const utils = trpc.useUtils();
  const q = trpc.whatsappCloud.conversation.useQuery({ id }, { retry: false, refetchInterval: 15_000 });
  const [text, setText] = useState("");
  const [fromSuggestion, setFromSuggestion] = useState(false);
  const refresh = () => {
    void utils.whatsappCloud.conversation.invalidate({ id });
    void utils.whatsappCloud.conversations.invalidate();
  };
  const markRead = trpc.whatsappCloud.markRead.useMutation({ onSuccess: () => void utils.whatsappCloud.conversations.invalidate() });
  useEffect(() => {
    if (q.data && q.data.conversation.unreadCount > 0 && !markRead.isPending) markRead.mutate({ id });
  }, [q.data?.conversation.unreadCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const reply = trpc.whatsappCloud.reply.useMutation({
    onSuccess: () => {
      setText("");
      setFromSuggestion(false);
      refresh();
    },
    onError: (e) => toastError(e),
  });
  const suggest = trpc.whatsappCloud.suggest.useMutation({
    onSuccess: (r) => {
      setText(r.reply);
      setFromSuggestion(true);
      if (r.handoff) toast.info("La IA propone pasar la conversación a una persona del equipo");
      refresh();
    },
    onError: (e) => toastError(e),
  });
  const erase = trpc.whatsappCloud.eraseConversation.useMutation({
    onSuccess: () => {
      toast.success("Datos del contacto eliminados");
      void utils.whatsappCloud.conversations.invalidate();
      onBack?.();
    },
    onError: (e) => toastError(e),
  });
  const human = trpc.whatsappCloud.setNeedsHuman.useMutation({ onSuccess: refresh, onError: (e) => toastError(e) });
  // Estado efectivo de la IA: modo general y horario. El botón solo promete «reactivar la IA» si de verdad va a poder responder.
  const aiSettings = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false, staleTime: 30_000 }).data;
  const aiState: "off" | "suggest" | "auto_out_of_hours" | "auto" = !aiSettings || aiSettings.aiMode === "off" ? "off" : aiSettings.aiMode !== "auto" ? "suggest" : isHumanHoursNow(aiSettings.autoHours, new Date(), aiSettings.timezone) ? "auto" : "auto_out_of_hours";
  const returnLabel = aiState === "auto" ? "Reactivar la IA" : "Devolver a la bandeja";
  const returnNote =
    aiState === "off"
      ? "La IA está apagada: la conversación vuelve a la bandeja, pero nadie responderá automáticamente."
      : aiState === "suggest"
        ? "La IA solo sugiere respuestas (no responde sola): la conversación vuelve a la bandeja."
        : aiState === "auto_out_of_hours"
          ? "La IA está en modo automático, pero ahora está fuera de su horario: responderá cuando vuelva a estar dentro de él."
          : "La IA volverá a responder sola a los próximos mensajes del cliente.";
  if (q.isLoading) return <PanelLoading />;
  if (q.error) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const c = d.conversation;
  const handoffReason = c.needsHuman ? pendingHandoffReason(d.aiLog, c.lastInboundAt) : null;
  return (
    <div className="space-y-4">
      {onBack && (
        <Button type="button" variant="ghost" size="sm" className="-ml-2 lg:hidden" onClick={onBack}>
          <ArrowLeft className="mr-1 h-4 w-4" />Conversaciones
        </Button>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex min-w-0 items-center gap-3">
          <PersonAvatar name={c.customerName || c.waId} id={c.id} />
          <div className="min-w-0">
            <p className="break-words font-semibold text-foreground">{c.customerName || `+${c.waId}`}</p>
            <p className="text-xs text-muted-foreground">+{c.waId}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {d.windowOpen ? <StatusBadge tone="success" icon={<Clock />}>Ventana abierta hasta {fmt(d.windowEndsAt)}</StatusBadge> : <StatusBadge tone="neutral" icon={<Clock />}>Fuera de la ventana de 24 h</StatusBadge>}
          <Button variant={c.needsHuman ? "default" : "outline"} size="sm" onClick={() => human.mutate({ id, value: !c.needsHuman })} disabled={human.isPending}>
            <UserRound className="mr-1 h-4 w-4" />{c.needsHuman ? returnLabel : "Pasar a una persona"}
          </Button>
          <Button variant="outline" size="sm" disabled={erase.isPending} onClick={async () => { if (await confirmAction({ description: "¿Eliminar de forma definitiva la conversación, los mensajes y el registro de IA de este contacto? No se puede deshacer.", destructive: true })) erase.mutate({ id, confirm: true }); }}>
            <Trash2 className="mr-1 h-4 w-4" />Eliminar datos del contacto
          </Button>
        </div>
      </div>
      {c.needsHuman && (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm text-foreground">
          La atiende una persona: la IA está en pausa en esta conversación hasta que pulses «{returnLabel}». {returnNote}
          {aiState === "off" && onOpenSettings && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 pl-1 align-baseline" onClick={onOpenSettings}>Cambiar el modo de la IA</Button>
          )}
          {handoffReason ? (
            <span className="mt-1 block font-medium" data-handoff-reason={handoffReason}>Motivo: {HANDOFF_REASON_LABELS[handoffReason]}</span>
          ) : (
            <span className="mt-1 block text-muted-foreground" data-handoff-reason="unknown">Motivo: no consta (la pasó una persona a mano o ocurrió antes de que se registraran los motivos).</span>
          )}
        </p>
      )}
      <div className="max-h-[28rem] space-y-2 overflow-y-auto rounded-xl border border-border bg-muted/20 p-3">
        {d.messages.length === 0 && <p className="text-sm text-muted-foreground">Sin mensajes.</p>}
        {d.messages.map((m) => (
          <div key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.direction === "out" ? "bg-primary text-primary-foreground" : "bg-card text-foreground border border-border"}`}>
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
              <p className={`mt-1 text-xs ${m.direction === "out" ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                {fmt(m.createdAt)}
                {m.direction === "out" && ` · ${MESSAGE_ORIGIN_LABELS[m.origin as MessageOrigin]}${m.templateName ? " · plantilla" : ""} · ${MESSAGE_STATUS_LABELS[m.status as MessageStatus]}`}
                {m.status === "failed" && m.errorTitle ? ` (${m.errorTitle})` : ""}
              </p>
            </div>
          </div>
        ))}
      </div>
      {readOnly ? (
        <section className={sectionClass}>
          <p className="text-sm text-muted-foreground">La suscripción no está activa: puedes consultar la conversación, pero no responder. Reactívala para volver a escribir.</p>
        </section>
      ) : d.windowOpen ? (
        <div className="space-y-2">
          <Textarea rows={3} value={text} maxLength={WHATSAPP_LIMITS.textMax} onChange={(e) => setText(e.target.value)} placeholder="Escribe tu respuesta…" />
          {fromSuggestion && <p className="text-xs text-muted-foreground">Sugerencia de la IA: revísala antes de enviarla. Se registrará como sugerencia revisada por ti.</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => reply.mutate({ id, text, fromSuggestion })} disabled={reply.isPending || !text.trim()}>{reply.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}{reply.isPending ? "Enviando…" : "Enviar"}</Button>
            {aiMode !== "off" && (
              <Button variant="outline" onClick={() => suggest.mutate({ id })} disabled={suggest.isPending}><Sparkles className="mr-2 h-4 w-4" />{suggest.isPending ? "Pensando…" : "Sugerir respuesta con IA"}</Button>
            )}
          </div>
        </div>
      ) : (
        <section className={sectionClass}>
          <p className="text-sm text-muted-foreground">Han pasado más de 24 horas desde el último mensaje del cliente: WhatsApp solo permite escribirle con una plantilla aprobada por Meta.</p>
          <TemplateSender conversationId={id} onSent={refresh} />
        </section>
      )}
      {d.aiLog.length > 0 && (
        <details className="rounded-xl border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium text-foreground">Lo que ha hecho la IA en esta conversación ({d.aiLog.length})</summary>
          <ul className="mt-2 space-y-2">
            {d.aiLog.map((l) => (
              <li key={l.id} className="break-words text-muted-foreground">
                <span className="font-medium text-foreground">{fmt(l.createdAt)} · {l.mode === "auto" ? "Automática" : "Sugerencia"} · {AI_LOG_OUTCOME_LABELS[l.outcome as AiLogOutcome] ?? l.outcome}</span>
                {l.reply && <span className="block whitespace-pre-wrap">{l.reply}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Inbox({ readOnly = false, onOpenSettings }: { readOnly?: boolean; onOpenSettings?: () => void }) {
  const fmt = useFmt();
  const [search, setSearch] = useState("");
  const [onlyHuman, setOnlyHuman] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const status = trpc.whatsappCloud.status.useQuery(undefined, { retry: false });
  const settings = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false });
  const list = trpc.whatsappCloud.conversations.useQuery({ search: search.trim() || undefined, needsHuman: onlyHuman || undefined, limit: 100 }, { retry: false, refetchInterval: 20_000 });
  if (status.error) return <PanelError error={status.error} onRetry={() => status.refetch()} />;
  return (
    <div className="space-y-4">
      {status.data && (!status.data.ready || !status.data.webhookReady) && (
        <section className="space-y-2 rounded-xl border border-warning/40 bg-warning/5 p-4">
          <p className="text-sm font-medium text-foreground">{status.data.webhookReady ? "Ya recibes los mensajes, pero aún no puedes responder desde aquí." : "Tu número de WhatsApp Business aún no está conectado."}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{status.data.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </section>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className={`space-y-3 ${openId ? "hidden lg:block" : ""}`}>
          <Input aria-label="Buscar conversaciones" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre, número o texto…" maxLength={100} />
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={onlyHuman} onChange={(e) => setOnlyHuman(e.target.checked)} />Solo las que atiende una persona
          </label>
          {list.isLoading ? (
            <PanelLoading />
          ) : list.error ? (
            <PanelError error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data?.rows.length ? (
            <PanelEmpty icon={<MessageSquare className="h-5 w-5" />} title="Aún no hay conversaciones" description="Aparecerán aquí en cuanto un cliente escriba a tu número de WhatsApp Business." />
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {list.data.rows.map((c) => (
                <li key={c.id}>
                  <button type="button" aria-current={openId === c.id} className={`flex w-full items-start gap-3 p-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${openId === c.id ? "bg-primary/5" : ""}`} onClick={() => setOpenId(c.id)}>
                    <PersonAvatar name={c.customerName || c.waId} id={c.id} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="min-w-0 break-words text-sm font-medium text-foreground">{c.customerName || `+${c.waId}`}</span>
                        {c.unreadCount > 0 && <StatusBadge tone="brand">{c.unreadCount}</StatusBadge>}
                      </span>
                      <span className="line-clamp-1 block break-words text-xs text-muted-foreground">{c.lastPreview ?? ""}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                        <span>{fmt(c.lastMessageAt)}</span>
                        {c.needsHuman && (c.awaitingHuman ? <StatusBadge tone="danger">Espera a una persona</StatusBadge> : <StatusBadge tone="warning">IA en pausa</StatusBadge>)}
                        {!c.windowOpen && <StatusBadge tone="neutral">Solo plantillas</StatusBadge>}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={`min-w-0 ${openId ? "" : "hidden lg:block"}`}>
          {openId ? <ConversationView id={openId} aiMode={settings.data?.aiMode ?? "off"} onBack={() => setOpenId(null)} readOnly={readOnly} onOpenSettings={onOpenSettings} /> : <PanelEmpty icon={<MessageSquare className="h-5 w-5" />} title="Elige una conversación" description="Verás sus mensajes, si puedes escribir libremente (24 h) o solo con plantillas, y lo que ha hecho la IA." />}
        </div>
      </div>
    </div>
  );
}

// ─── Conexión ─────────────────────────────────────────────────────────────────

const STEP_LABELS: Record<SetupStep["state"], { text: string; tone: "success" | "neutral" | "danger" | "warning" }> = {
  ok: { text: "Verificado", tone: "success" },
  pending: { text: "Falta", tone: "warning" },
  error: { text: "Ha fallado", tone: "danger" },
  blocked: { text: "Espera al paso anterior", tone: "neutral" },
};

const REQUIREMENT_ENTITY: Record<MetaRequirement["entity"], string> = {
  number: "Tu número",
  account: "Tu cuenta de WhatsApp Business",
  business: "Tu negocio en Meta",
  app: "La app que conecta tu número",
  other: "Meta",
};

/** Lo que Meta tiene pendiente para poder enviar (verificaciones, método de pago, nombre visible…) y cómo retomarlo. */
function MetaRequirementsSection() {
  const q = trpc.whatsappCloud.metaRequirements.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const d = q.data;
  return (
    <Section icon={<AlertTriangle />} title="Requisitos pendientes en Meta" help="Lo que Meta dice ahora mismo sobre tu número. Resuélvelo en Meta y pulsa «Volver a comprobar»: no hay que repetir la conexión.">
      {q.isLoading ? (
        <PanelLoading />
      ) : q.error ? (
        <p role="alert" className="text-sm text-muted-foreground">{q.error.message}</p>
      ) : d && d.items.length ? (
        <ul className="space-y-2">
          {d.items.map((x, i) => (
            <li key={i} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">{REQUIREMENT_ENTITY[x.entity]}</span>
                <StatusBadge tone={x.blocked ? "danger" : "warning"}>{x.blocked ? "Impide enviar" : "Limita el envío"}</StatusBadge>
              </div>
              <p className="mt-1 break-words text-muted-foreground" lang="en">{x.text}</p>
              {x.solution && <p className="mt-2 break-words rounded-md bg-muted/40 p-2 text-foreground"><span className="font-medium">Cómo resolverlo (indicación de Meta): </span><span lang="en">{x.solution}</span></p>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-foreground">
          {d?.canSend === "available" ? "Meta no tiene nada pendiente: puedes enviar mensajes." : "Meta no ha dado detalles. Revisa el método de pago y la verificación de tu negocio en el Administrador de WhatsApp."}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}>{q.isFetching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Volver a comprobar</Button>
        <Button asChild variant="ghost" size="sm"><a href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noreferrer"><ExternalLink className="mr-2 h-4 w-4" />Abrir el Administrador de WhatsApp</a></Button>
      </div>
    </Section>
  );
}

/** Pasos del recorrido: cada uno sale de una o varias comprobaciones reales del servidor. */
const CHECK_STATE = { ok: "done", pending: "todo", blocked: "todo", error: "error" } as const;

function whatsappSteps(licence: ModuleLicence, report: { steps: SetupStep[] } | undefined): ModuleStep[] {
  if (!report) return [];
  const of = (key: SetupStep["key"]) => report.steps.find((s) => s.key === key)!;
  const pending = licence === "pending_setup";
  const link = [of("number"), of("subscription")];
  const test = (key: SetupStep["key"]): ModuleStepState => (pending ? "later" : CHECK_STATE[of(key).state]);
  return [
    { id: "cuenta", label: "Datos de tu cuenta", state: CHECK_STATE[of("account").state] },
    { id: "claves", label: "Credenciales", state: CHECK_STATE[of("webhook").state] },
    { id: "webhook", label: "Verificar webhook", state: link.some((s) => s.state === "error") ? "error" : link.every((s) => s.state === "ok") ? "done" : "todo" },
    { id: "activacion", label: "Activación", state: pending ? "todo" : "done" },
    { id: "mensaje", label: "Primer mensaje", state: test("inbound") },
    { id: "respuesta", label: "Primera respuesta", state: test("outbound") },
  ];
}

const META_APP = "En developers.facebook.com, abre tu app";

/** Estado de la solicitud de activación en el soporte, en palabras de la empresa. */
const ACTIVATION_STATUS: Record<string, string> = { open: "Recibida", in_progress: "En curso", waiting_customer: "Esperando tu respuesta" };

/** Conexión con Meta, un paso cada vez, con el estado real de cada comprobación. */
function ConnectionTab({ licence, onOpenInbox }: { licence: ModuleLicence; onOpenInbox: () => void }) {
  const pending = licence === "pending_setup";
  const utils = trpc.useUtils();
  const q = trpc.whatsappCloud.setup.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const signup = trpc.whatsappCloud.metaSignup.useQuery(undefined, { retry: false });
  const subscribe = trpc.whatsappCloud.subscribe.useMutation({
    onSuccess: (r) => {
      utils.whatsappCloud.setup.setData(undefined, r);
      void utils.whatsappCloud.status.invalidate();
    },
  });
  // «Pedir la activación»: solicitud identificada en el soporte de la empresa (una sola; sin claves ni datos de la cuenta)
  const activation = trpc.whatsappCloud.activationRequest.useQuery(undefined, { enabled: pending, retry: false, refetchOnWindowFocus: false });
  const requestActivation = trpc.whatsappCloud.requestActivation.useMutation({ onSuccess: () => void utils.whatsappCloud.activationRequest.invalidate() });
  const checkActivated = async () => {
    await activation.refetch();
    await utils.subscription.overview.invalidate();
  };
  if (q.isLoading) return <PanelLoading />;
  if (q.error) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  const of = (key: SetupStep["key"]) => r.steps.find((s) => s.key === key)!;
  const [number, subscription, account, keys] = [of("number"), of("subscription"), of("account"), of("webhook")];
  const integrations = (paso: string) => integrationsHref(WHATSAPP_PROVIDER, "whatsapp", paso);
  const recheck = { label: "Comprobar la conexión", onClick: () => void q.refetch(), busy: q.isFetching, icon: <RefreshCw className="mr-2 h-4 w-4 shrink-0" /> };
  const problem = (s: SetupStep) => (s.state === "error" ? [s.detail, s.fix].filter(Boolean).join(" ") : null);

  const flow: FlowStep[] = whatsappSteps(licence, r).map((s): FlowStep => {
    switch (s.id) {
      case "cuenta":
        return {
          ...s,
          icon: <FileText />,
          intro: "Ten a mano tu cuenta y tu número de WhatsApp Business. Las filas de abajo son ayudas para encontrar cada dato (no se escribe en ellas): los campos están en el formulario de WhatsApp.",
          data: [
            { icon: <Building2 />, label: "ID de la cuenta", where: META_APP + " › WhatsApp › Configuración de la API: «Identificador de la cuenta de WhatsApp Business»." },
            { icon: <Phone />, label: "ID del número", where: META_APP + " › WhatsApp › Configuración de la API: «Identificador del número de teléfono»." },
            { icon: <KeyRound />, label: "Clave de acceso", where: "En la configuración de tu negocio en Meta, genera la clave de un usuario del sistema con los permisos whatsapp_business_management y whatsapp_business_messaging." },
          ],
          check: s.state === "done" ? account.detail : "Rellena y guarda los tres datos en el formulario de WhatsApp y vuelve: el paso queda verificado.",
          primary: { label: s.state === "done" ? "Cambiar en el formulario de WhatsApp" : "Abrir el formulario de WhatsApp", href: integrations(s.id) },
        };
      case "claves":
        return {
          ...s,
          icon: <KeyRound />,
          intro: "Dos claves para que Elephant reciba tus mensajes con seguridad. Las filas de abajo son ayudas (no se escribe en ellas): los campos están en el formulario de WhatsApp.",
          data: [
            { icon: <KeyRound />, label: "Clave secreta de la app", where: META_APP + " › Configuración › Básica." },
            { icon: <ShieldCheck />, label: "Clave de verificación", where: "La eliges tú: una frase o código de al menos 24 caracteres." },
          ],
          check: s.state === "done" ? keys.detail : "Rellénalas y guárdalas en el formulario de WhatsApp y vuelve: el paso queda verificado.",
          primary: { label: s.state === "done" ? "Cambiar en el formulario de WhatsApp" : "Abrir el formulario de WhatsApp", href: integrations(s.id) },
        };
      case "webhook":
        return {
          ...s,
          icon: <Link2 />,
          intro: "Elephant pregunta a Meta por tu número y le indica dónde entregar tus mensajes.",
          error: problem(number) ?? problem(subscription) ?? (subscribe.error ? subscribe.error.message : null),
          data: [
            { icon: <Phone />, label: "Número comprobado en Meta", state: CHECK_STATE[number.state], detail: number.state === "error" ? undefined : number.detail },
            { icon: <Link2 />, label: "Meta envía los mensajes a tu empresa", state: CHECK_STATE[subscription.state], detail: subscription.state === "error" ? undefined : subscription.detail },
          ],
          check: "Meta confirma tu número y la dirección de tu empresa.",
          primary: r.canSubscribe && subscription.state !== "ok" ? { label: "Suscribir la app", onClick: () => subscribe.mutate(), busy: subscribe.isPending, icon: <Link2 className="mr-2 h-4 w-4 shrink-0" /> } : s.state !== "done" ? recheck : null,
          secondary: (r.canSubscribe && subscription.state !== "ok") || s.state === "done" ? recheck : null,
          body: (
            <details className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium text-foreground">Escribir la dirección a mano en Meta</summary>
              <p className="mt-2 text-sm text-muted-foreground">Elephant la configura al suscribir la app. Solo la necesitas si prefieres escribirla tú (WhatsApp › Configuración, campo «messages»).</p>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <Input readOnly aria-label="Dirección para Meta" value={r.webhookUrl} />
                <Button variant="outline" onClick={() => copy(r.webhookUrl)}><Copy className="mr-2 h-4 w-4" />Copiar</Button>
              </div>
            </details>
          ),
        };
      case "activacion":
        return {
          ...s,
          icon: <Rocket />,
          intro: !pending
            ? "El módulo está activado."
            : activation.data?.state === "requested"
              ? "Tu solicitud está enviada. El equipo de Elephant la revisa y activa el módulo; no tienes que hacer nada más."
              : r.ready
                ? "La conexión está verificada. Pide la activación y el equipo de Elephant activa el módulo."
                : "El equipo de Elephant activa el módulo cuando la conexión está verificada. Termina antes los pasos anteriores.",
          error: pending ? (requestActivation.error?.message ?? null) : null,
          body: pending ? (
            <div className="space-y-1 text-sm text-muted-foreground">
              {activation.data?.state === "requested" && (
                <p className="font-medium text-foreground">
                  Solicitud nº {activation.data.ticketId} · {ACTIVATION_STATUS[activation.data.status] ?? "En curso"}
                  {activation.data.createdAt ? ` · enviada el ${new Date(activation.data.createdAt).toLocaleDateString("es-ES")}` : ""}
                </p>
              )}
              <p>Hasta que esté activado no se envía ni se recibe nada: los pasos del primer mensaje y la primera respuesta se abren al activarse.</p>
            </div>
          ) : null,
          primary:
            pending && r.ready && activation.data?.state !== "requested"
              ? { label: "Pedir la activación", onClick: () => requestActivation.mutate(), busy: requestActivation.isPending || activation.isLoading, icon: <Rocket className="mr-2 h-4 w-4 shrink-0" /> }
              : pending && activation.data?.state === "requested"
                ? { label: "Comprobar si ya está activado", onClick: () => void checkActivated(), busy: activation.isFetching, icon: <RefreshCw className="mr-2 h-4 w-4 shrink-0" /> }
                : null,
          secondary: pending && activation.data?.state === "requested" ? { label: "Ver mi solicitud", href: "/admin/soporte" } : null,
        };
      case "mensaje":
        return {
          ...s,
          icon: <MessageSquare />,
          intro: pending ? "Se prueba con el módulo activo: los mensajes que lleguen antes no se guardan." : "Escribe «hola» a tu número desde un móvil. Con un número de prueba de Meta, ese móvil debe estar en su lista de destinatarios.",
          check: pending ? undefined : of("inbound").detail,
          primary: pending || s.state === "done" ? null : recheck,
        };
      default:
        return {
          ...s,
          icon: <Send />,
          intro: pending ? "Se prueba con el módulo activo, respondiendo desde la Bandeja." : "Responde a esa conversación desde la Bandeja. Para enviar, Meta necesita un método de pago en tu Administrador de WhatsApp.",
          check: pending ? undefined : of("outbound").detail,
          primary: pending || s.state === "done" ? null : { label: "Abrir la Bandeja", onClick: onOpenInbox },
          secondary: pending || s.state === "done" ? null : recheck,
        };
    }
  });
  const meta = <WhatsAppMetaConnect pending={pending} onChanged={() => void q.refetch()} />;
  return (
    <div className="space-y-4">
      {signup.data?.available && meta}
      {/* Primero el número (Elephant Connect · telefonía); debajo, la conexión con Meta paso a paso. No aparece sin licencia o con la telefonía apagada. */}
      <WhatsappNumberStep connectStepsId="wa-connect-steps" meta={{ done: r.steps.filter((s) => s.state === "ok").length, total: r.steps.length }} />
      <div id="wa-connect-steps">
        <ModuleSetupFlow steps={flow} />
      </div>
      {!signup.data?.available && meta}
      {number.state === "ok" && <MetaRequirementsSection />}
      <p className="text-xs text-muted-foreground">Las conversaciones de WhatsApp las factura Meta a tu empresa según su tarifa; las plantillas las aprueba Meta.</p>
    </div>
  );
}

// ─── Configuración de la IA ───────────────────────────────────────────────────

function HoursEditor({ value, onChange }: { value: HoursRange[]; onChange: (v: HoursRange[]) => void }) {
  return (
    <div className="space-y-2">
      {WEEKDAY_ORDER.map((d) => {
        const ranges = value.map((h, i) => ({ h, i })).filter((x) => x.h.day === d);
        return (
          <div key={d} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-24 capitalize text-foreground">{WEEKDAY_LABELS[d]}</span>
            {ranges.length === 0 && <span className="text-xs text-muted-foreground">No responde sola</span>}
            {ranges.map(({ h, i }) => (
              <span key={i} className="flex items-center gap-1">
                <Input type="time" className="h-8 w-28" value={h.from} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} aria-label={`Desde (${WEEKDAY_LABELS[d]})`} />
                <span>–</span>
                <Input type="time" className="h-8 w-28" value={h.to} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} aria-label={`Hasta (${WEEKDAY_LABELS[d]})`} />
                <Button type="button" variant="ghost" size="sm" onClick={() => onChange(value.filter((_, j) => j !== i))}>Quitar</Button>
              </span>
            ))}
            {ranges.length < RECEPTION_LIMITS.rangesPerDayMax && (
              <Button type="button" variant="outline" size="sm" onClick={() => onChange([...value, { day: d as Weekday, from: "20:00", to: "23:59" }])}><Plus className="mr-1 h-3 w-3" />Tramo</Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AiTab({ pending }: { pending: boolean }) {
  const fmt = useFmt();
  const utils = trpc.useUtils();
  const q = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false });
  const log = trpc.whatsappCloud.aiLog.useQuery({ limit: 50 }, { retry: false, enabled: !pending });
  const [f, setF] = useState<null | { aiMode: WhatsappAiMode; autoHours: HoursRange[]; autoDailyLimit: number; handoffKeywords: string; extraRules: string; timezone: string }>(null);
  useEffect(() => {
    if (q.data && !f) setF({ aiMode: q.data.aiMode, autoHours: q.data.autoHours, autoDailyLimit: q.data.autoDailyLimit, handoffKeywords: q.data.handoffKeywords ?? "", extraRules: q.data.extraRules ?? "", timezone: q.data.timezone });
  }, [q.data, f]);
  const save = trpc.whatsappCloud.saveSettings.useMutation({
    onSuccess: () => {
      toast.success("Configuración guardada");
      void utils.whatsappCloud.settings.invalidate();
    },
    onError: (e) => toastError(e),
  });
  const modes = useMemo(() => WHATSAPP_AI_MODES.map((m) => ({ value: m, label: WHATSAPP_AI_MODE_LABELS[m] })), []);
  if (q.isLoading || (!f && !q.error)) return <PanelLoading />;
  if (q.error) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const form = f!;
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  return (
    <div className="space-y-4">
      {/* Sin conectar todavía se viene a PREPARAR (así lo invita la pantalla de conexión): no se avisa de que no hay IA como si fuera un fallo */}
      {q.data && !q.data.aiAvailable && pending && (
        <p role="status" className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground">
          Deja preparada aquí la configuración y, en «Conocimiento», la información de tu empresa: se guarda. La IA empezará a responder cuando tu WhatsApp esté conectado y hayamos activado su servicio de IA.
        </p>
      )}
      {q.data && !q.data.aiAvailable && !pending && (
        <p role="status" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
          La IA todavía no está disponible en tu empresa. Tu equipo puede atender desde la Bandeja; «Sugerir» y «Automática» no responderán hasta que se active.
        </p>
      )}
      <AiCreditsCard />
      <HandoffEmailsSection />
      <PrivacySection />
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), save.mutate({ ...form, handoffKeywords: form.handoffKeywords || null, extraRules: form.extraRules || null }))}>
        <Section icon={<Sparkles />} title="Modo de la IA" help="Elige cuánto interviene la IA. Está apagada por defecto.">
          <Field label="IA en WhatsApp" hint="Responde con la base de conocimiento de tu empresa (pestaña «Conocimiento», compartida con la Recepcionista IA) y tu catálogo publicado. Cada respuesta cuenta en el consumo de IA de tu empresa.">
            <select className={selectClass} value={form.aiMode} onChange={(e) => set("aiMode", e.target.value as WhatsappAiMode)}>
              {modes.map((m) => <option key={m.value} value={m.value} disabled={pending && m.value === "auto"}>{m.label}</option>)}
            </select>
          </Field>
          {pending && <p className="text-sm text-muted-foreground">Puedes dejar preparada la configuración. «Automática» se puede elegir cuando el módulo esté activo, para que nada empiece a responder solo.</p>}
          {form.aiMode === "auto" && (
            <>
              <Field label="Horario en el que la IA responde sola" hint="Por ejemplo, fuera del horario de tu equipo. Fuera de estos tramos los mensajes esperan a una persona.">
                <HoursEditor value={form.autoHours} onChange={(v) => set("autoHours", v)} />
              </Field>
              <Field label="Máximo de respuestas automáticas al día" hint={`Entre ${WHATSAPP_LIMITS.autoDailyMin} y ${WHATSAPP_LIMITS.autoDailyMax}. Al llegar al máximo, las conversaciones pasan a una persona. El máximo por conversación se ajusta en «Avisos y límite por conversación» (por defecto ${WHATSAPP_LIMITS.autoPerConversation}).`}>
                <Input type="number" min={WHATSAPP_LIMITS.autoDailyMin} max={WHATSAPP_LIMITS.autoDailyMax} value={form.autoDailyLimit} onChange={(e) => set("autoDailyLimit", Number(e.target.value))} />
              </Field>
            </>
          )}
        </Section>
        <details className="rounded-xl border border-border bg-card p-4">
          <summary className="cursor-pointer text-sm font-medium text-foreground">Ajustes avanzados: traspaso a una persona y reglas</summary>
          <div className="mt-3 space-y-4">
            <Field label="Palabras que pasan la conversación a una persona" hint="Separadas por comas. Si el cliente las escribe, la IA deja de responder y la conversación espera a tu equipo.">
              <Input value={form.handoffKeywords} maxLength={WHATSAPP_LIMITS.keywordsMax} onChange={(e) => set("handoffKeywords", e.target.value)} />
            </Field>
            <Field label="Indicaciones para la IA (opcional)">
              <Textarea rows={3} value={form.extraRules} maxLength={WHATSAPP_LIMITS.extraRulesMax} onChange={(e) => set("extraRules", e.target.value)} placeholder="Por ejemplo: trata de usted; no ofrezcas descuentos." />
            </Field>
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending}>{save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}{save.isPending ? "Guardando…" : "Guardar configuración"}</Button>
          <span role="status" className="text-xs text-muted-foreground">{save.isSuccess && !save.isPending ? "Configuración guardada." : ""}</span>
        </div>
      </form>
      <Section icon={<Bot />} title="Registro de la IA" help="Cada sugerencia y cada respuesta automática, con su resultado.">
        {pending ? (
          <p className="text-sm text-muted-foreground">Empezará a llenarse cuando el módulo esté activo y la IA sugiera o responda.</p>
        ) : log.isLoading ? (
          <PanelLoading />
        ) : log.error ? (
          <PanelError error={log.error} onRetry={() => log.refetch()} />
        ) : !log.data?.length ? (
          <PanelEmpty icon={<Bot className="h-5 w-5" />} title="La IA aún no ha respondido" description="Aquí verás cada sugerencia y cada respuesta automática, y cuándo pasó una conversación a una persona." />
        ) : (
          <ul className="space-y-2 text-sm">
            {log.data.map((l) => (
              <li key={l.id} className="break-words rounded-md border border-border p-2 text-muted-foreground">
                <span className="font-medium text-foreground">{fmt(l.createdAt)} · conversación {l.conversationId} · {l.mode === "auto" ? "Automática" : "Sugerencia"} · {AI_LOG_OUTCOME_LABELS[l.outcome as AiLogOutcome] ?? l.outcome}</span>
                {l.reply && <span className="block whitespace-pre-wrap">{l.reply}</span>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

// ─── Conocimiento ─────────────────────────────────────────────────────────────

function KnowledgeTab() {
  const utils = trpc.useUtils();
  const q = trpc.whatsappCloud.knowledge.useQuery(undefined, { retry: false });
  const [kind, setKind] = useState<KnowledgeKind>("faq");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const refresh = () => void utils.whatsappCloud.knowledge.invalidate();
  const add = trpc.whatsappCloud.addKnowledge.useMutation({
    onSuccess: () => {
      toast.success("Contenido añadido");
      setQuestion("");
      setAnswer("");
      refresh();
    },
    onError: (e) => toastError(e),
  });
  const archive = trpc.whatsappCloud.archiveKnowledge.useMutation({ onSuccess: refresh, onError: (e) => toastError(e) });
  if (q.isLoading) return <PanelLoading />;
  if (q.error) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data ?? [];
  return (
    <div className="space-y-4">
      <Section icon={<Bot />} title="Lo que la IA sabe de tu negocio" help="Es la base de conocimiento de tu empresa: la misma que usa la Recepcionista IA, si la tienes. La IA responde solo con esto y con tu catálogo publicado.">
        <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <Field label="Tipo">
            <select className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as KnowledgeKind)}>
              {KNOWLEDGE_KINDS.map((k) => <option key={k} value={k}>{KNOWLEDGE_KIND_LABELS[k]}</option>)}
            </select>
          </Field>
          <Field label="Pregunta o tema">
            <Input value={question} maxLength={RECEPTION_LIMITS.questionMax} onChange={(e) => setQuestion(e.target.value)} placeholder="Por ejemplo: ¿Hay parking?" />
          </Field>
        </div>
        <Field label="Respuesta">
          <Textarea rows={3} value={answer} maxLength={RECEPTION_LIMITS.answerMax} onChange={(e) => setAnswer(e.target.value)} />
        </Field>
        <Button onClick={() => add.mutate({ kind, question, answer })} disabled={add.isPending || !question.trim() || !answer.trim()}>{add.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}Añadir</Button>
      </Section>
      {!items.length ? (
        <PanelEmpty icon={<Bot className="h-5 w-5" />} title="Aún no hay contenidos" description="Añade tus preguntas frecuentes, servicios e información útil para que la IA pueda responder." />
      ) : (
        <ul className="space-y-2">
          {items.map((k) => (
            <li key={k.id} className={`rounded-xl border border-border p-3 text-sm ${k.archived ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words font-medium text-foreground">{k.question}</p>
                  <p className="whitespace-pre-wrap break-words text-muted-foreground">{k.answer}</p>
                  <p className="mt-1 flex flex-wrap gap-1"><StatusBadge tone="neutral">{KNOWLEDGE_KIND_LABELS[k.kind as KnowledgeKind]}</StatusBadge>{k.archived && <StatusBadge tone="warning">Archivado</StatusBadge>}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => archive.mutate({ id: k.id, archived: !k.archived })} disabled={archive.isPending}>{k.archived ? "Recuperar" : "Archivar"}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── Página ───────────────────────────────────────────────────────────────────

/** Resumen de la cabecera: estado de la conexión, lo que espera respuesta y el modo de la IA. Solo lectura. */
function Summary({ onGoToConnection }: { onGoToConnection?: () => void }) {
  const status = trpc.whatsappCloud.status.useQuery(undefined, { retry: false });
  const settings = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false });
  const list = trpc.whatsappCloud.conversations.useQuery({ limit: 100 }, { retry: false, refetchInterval: 20_000 });
  const rows = list.data?.rows ?? [];
  const unread = rows.reduce((n, c) => n + c.unreadCount, 0);
  const waiting = rows.filter((c) => c.awaitingHuman).length;
  const unverified = !!status.data?.numberPendingVerification;
  const connected = !!status.data?.ready && !!status.data?.webhookReady && !unverified;
  const mode = settings.data?.aiMode;
  if (!status.data || !list.data || !mode) return <PanelLoading />;
  return (
    <HeroCard>
      <div className="grid grid-cols-1 gap-3 p-3 min-[480px]:grid-cols-2 sm:p-4 lg:grid-cols-4">
        <MetricCard compact tone={connected ? "success" : "warning"} icon={<Wifi />} label="Conexión con Meta" value={unverified ? "Sin verificar" : connected ? "Completa" : "Incompleta"}
          detail={!connected ? (unverified ? "Número pendiente de verificación" : "Revisa la pestaña Conexión") : undefined} onClick={!connected ? onGoToConnection : undefined} />
        <MetricCard compact tone={unread ? "brand" : "neutral"} icon={<MessageSquare />} label="Mensajes sin leer" value={unread} detail={`${rows.length} conversaciones`} />
        <MetricCard compact tone={waiting ? "warning" : "neutral"} icon={<UserRound />} label="Esperan a una persona" value={waiting} />
        <MetricCard compact tone={mode && mode !== "off" ? "brand" : "neutral"} icon={<Sparkles />} label="IA en WhatsApp" value={mode === "off" ? "Apagada" : mode === "suggest" ? "Sugiere" : "Automática"} />
      </div>
    </HeroCard>
  );
}

const PAGE = {
  title: "WhatsApp Business con IA",
  description: "El WhatsApp de tu empresa con tu propio número: responde desde el panel, usa plantillas aprobadas y deja que la IA te sugiera respuestas o conteste en el horario que elijas.",
  setupTitle: "Conecta tu WhatsApp",
  setupDescription: "Usa tu número de WhatsApp Business en Elephant.",
};

function WhatsAppModule({ licence }: { licence: ModuleLicence }) {
  const { user } = useAuth();
  const isAdmin = (user as { role?: string } | null)?.role === "admin";
  const pending = licence === "pending_setup";
  const search = useSearch();
  const status = trpc.whatsappCloud.status.useQuery(undefined, { retry: false });
  const [picked, setTab] = useState<string | null>(new URLSearchParams(search).get("tab"));
  const connected = !!status.data && status.data.stage === "connected" && !status.data.numberPendingVerification;
  // El detalle paso a paso solo hace falta mientras falta algo (y lo comparte con la pestaña de conexión)
  const setup = trpc.whatsappCloud.setup.useQuery(undefined, { retry: false, refetchOnWindowFocus: false, enabled: isAdmin && !!status.data && (pending || !connected) });
  const configured = pending ? !!setup.data?.ready : connected;
  const known = !!status.data && (!pending || !isAdmin || !!setup.data || !!setup.error);
  const phase = known ? modulePhase(licence, configured) : null;
  const tab = picked ?? (pending || !connected ? "conexion" : "bandeja");
  const configuring = phase === "setup" || phase === "awaiting_activation";

  let action: ModuleAction | null = null;
  let note: string | null = null;
  if (!isAdmin) {
    note = phase === "operational" ? null : "La configuración la hace una persona con permiso de administración. Pídele que la complete.";
  } else if (phase === "operational") {
    action = tab === "bandeja" ? { label: "Revisar la conexión", onClick: () => setTab("conexion") } : { label: "Abrir la Bandeja", onClick: () => setTab("bandeja") };
  } else if (phase === "read_only") {
    note = "Puedes consultar las conversaciones; para volver a responder, reactiva la suscripción.";
  }
  const connection = <ConnectionTab licence={licence} onOpenInbox={() => setTab("bandeja")} />;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <ModuleSetupHeader module="whatsapp-ai" title={configuring ? PAGE.setupTitle : PAGE.title} description={configuring ? PAGE.setupDescription : PAGE.description} phase={phase} steps={isAdmin ? whatsappSteps(licence, setup.data) : undefined} action={action} note={note} />
      {status.error ? (
        <PanelError error={status.error} onRetry={() => status.refetch()} />
      ) : !status.data ? (
        <PanelLoading />
      ) : !isAdmin && pending ? (
        <PanelEmpty icon={<UserRound className="h-5 w-5" />} title="Aún no puedes usar la bandeja" description="El módulo está contratado y pendiente de configurar. Cuando esté activo verás aquí las conversaciones." />
      ) : !isAdmin ? (
        <>
          <Summary />
          <Inbox readOnly={phase === "read_only"} />
        </>
      ) : pending ? (
        // Pendiente: el recorrido es la pantalla. La IA y su conocimiento se pueden preparar mientras tanto.
        tab === "ia" || tab === "conocimiento" ? (
          <div className="space-y-4">
            <Button variant="ghost" size="sm" onClick={() => setTab("conexion")}><ArrowLeft className="mr-1 h-4 w-4" />Volver a la conexión</Button>
            {tab === "ia" ? <AiTab pending /> : <KnowledgeTab />}
          </div>
        ) : (
          <>
            {connection}
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>Mientras tanto puedes preparar:</span>
              <Button variant="outline" size="sm" onClick={() => setTab("ia")}>Configuración de la IA</Button>
              <Button variant="outline" size="sm" onClick={() => setTab("conocimiento")}>Conocimiento</Button>
            </div>
          </>
        )
      ) : (
        <>
          {phase === "operational" && <Summary onGoToConnection={() => setTab("conexion")} />}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-auto max-w-full flex-wrap justify-start">
              <TabsTrigger value="bandeja">Bandeja</TabsTrigger>
              <TabsTrigger value="ia">Configuración de la IA</TabsTrigger>
              <TabsTrigger value="conocimiento">Conocimiento</TabsTrigger>
              <TabsTrigger value="conexion">Conexión con Meta</TabsTrigger>
            </TabsList>
            <TabsContent value="bandeja" className="pt-4"><Inbox readOnly={phase === "read_only"} onOpenSettings={() => setTab("ia")} /></TabsContent>
            <TabsContent value="ia" className="pt-4"><AiTab pending={false} /></TabsContent>
            <TabsContent value="conocimiento" className="pt-4"><KnowledgeTab /></TabsContent>
            <TabsContent value="conexion" className="pt-4">{connection}</TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

export default function WhatsAppCloud() {
  // Hasta saber la licencia no se consulta nada: pendiente, el servidor rechazaría bandeja e historial
  const licence = useModuleLicence("whatsapp-ai");
  return (
    <AdminLayout>
      {licence === "loading" ? <PanelLoading /> : <WhatsAppModule licence={licence} />}
    </AdminLayout>
  );
}
