/**
 * Elephant Connect · WhatsApp AI (/admin/atencion-comercial/whatsapp-business): bandeja de WhatsApp Business con el
 * número PROPIO de la empresa (WhatsApp Cloud API de Meta). Conversaciones y mensajes con su estado de entrega; texto
 * libre dentro de la ventana de 24 h y, fuera de ella, plantillas aprobadas; sugerencias de la IA que el agente revisa
 * y envía; configuración de la IA (apagada por defecto, modo automático con horario, tope diario y traspaso a una
 * persona) y su registro. La autorización real (licencia `whatsapp-ai` y rol) la aplica el servidor.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, Bot, CheckCircle2, Clock, ExternalLink, Copy, Link2, Loader2, MessageSquare, Paperclip, Plus, RefreshCw, Save, Send, Sparkles, UserRound, Wifi, Building2, FileText, KeyRound, Phone, Rocket, ShieldCheck, Trash2 } from "lucide-react";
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
import { AttachmentItem, AttachmentNote, AttachmentSender } from "@/components/WhatsAppAttachments";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { ModuleSetupHeader, type ModuleAction } from "@/components/admin/connect/ModuleSetupHeader";
import { ModuleSetupFlow, type FlowStep } from "@/components/admin/connect/ModuleSetupFlow";
import { useModuleLicence } from "@/components/admin/connect/useModuleLicence";
import { integrationsHref, modulePhase, type ModuleLicence, type ModuleStep, type ModuleStepState } from "@shared/connectModuleState";
import { HeroCard, MetricCard, PersonAvatar } from "@/components/admin/PanelVisual";
import { toastError } from "@/lib/errorMessage";
import { useI18n } from "@/i18n/I18nProvider";
import { usePanelText } from "@/i18n/usePanelText";
import { translateInboundMarker } from "@shared/i18n/panelTextWhatsappDe";
import { explainWhatsappError } from "@shared/whatsappErrorCodes";
import { WhatsappNumberStep } from "../telefonia/WhatsappNumberStep";
import { CallFromWhatsapp } from "@/components/whatsapp/CallFromWhatsapp";
import { KNOWLEDGE_KINDS, RECEPTION_LIMITS, isHumanHoursNow, WEEKDAY_ORDER, type HoursRange, type KnowledgeKind, type Weekday } from "@shared/receptionAi";
import { WhatsappAccessNotice, useWhatsappPermissions, type WhatsappBlockedState } from "./WhatsappAccessNotice";
import {
  AI_LOG_OUTCOMES,
  pendingHandoffReason,
  WHATSAPP_PROVIDER,
  WHATSAPP_AI_MODES,
  WHATSAPP_LIMITS,
  formatInZone,
  renderTemplate,
  type SetupStep,
  type WhatsappAiMode,
} from "@shared/whatsappCloud";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const sectionClass = "space-y-4 rounded-xl border border-border bg-card p-4";
/** Tipos de mensaje entrante que son un adjunto. Si el archivo no se pudo guardar (o es una pegatina), queda el marcador de texto y un aviso. */
const ATTACHMENT_KINDS: ReadonlySet<string> = new Set(["image", "video", "document", "audio", "sticker"]);
/** Resultado de la IA en el idioma del panel; un resultado desconocido se muestra tal cual. */
function outcomeLabel(t: (key: string) => string, outcome: string): string {
  return (AI_LOG_OUTCOMES as readonly string[]).includes(outcome) ? t(`whatsappCloud.outcome.${outcome}`) : outcome;
}
/** Fechas en la zona horaria de la empresa (la de su configuración de WhatsApp). */
function useFmt() {
  const { locale } = useI18n();
  const tz = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false, staleTime: 60_000 }).data?.timezone;
  return (iso: string | null) => {
    if (locale !== "de" || !iso) return formatInZone(iso, tz);
    const fmt = (zone: string) => new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: zone }).format(new Date(iso));
    try {
      return fmt(tz || "Europe/Madrid");
    } catch {
      return fmt("Europe/Madrid");
    }
  };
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
  const { t } = useI18n();
  const q = trpc.whatsappCloud.retentionPolicy.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [days, setDays] = useState(0);
  useEffect(() => {
    if (q.data) setDays(q.data.days);
  }, [q.data]);
  const save = trpc.whatsappCloud.saveRetentionPolicy.useMutation({ onSuccess: (r) => (setDays(r.days), toast.success(t("whatsappCloud.privacy.saved"))), onError: (e) => toastError(e) });
  return (
    <Section title={t("whatsappCloud.privacy.title")} help={t("whatsappCloud.privacy.help")}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input type="number" className="sm:w-40" min={0} max={q.data?.max ?? 3650} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={t("whatsappCloud.privacy.daysAria")} />
        <span className="text-sm text-muted-foreground">{t("whatsappCloud.privacy.daysRange", { min: q.data?.min ?? 30, max: q.data?.max ?? 3650 })}</span>
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate({ days })}>
          {t("whatsappCloud.common.save")}
        </Button>
      </div>
    </Section>
  );
}

/** Correos adicionales que reciben el aviso cuando una conversación pasa a una persona (además del propietario). */
function HandoffEmailsSection() {
  const { t } = useI18n();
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
      toast.success(t("whatsappCloud.common.saved"));
    },
    onError: (e) => toastError(e),
  });
  return (
    <Section title={t("whatsappCloud.handoffEmails.title")} help={t("whatsappCloud.handoffEmails.help")}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t("whatsappCloud.handoffEmails.placeholder")} aria-label={t("whatsappCloud.handoffEmails.emailsAria")} />
        <Input type="number" className="sm:w-32" min={WHATSAPP_LIMITS.autoPerConversationMin} max={WHATSAPP_LIMITS.autoPerConversationMax} value={perConv} onChange={(e) => setPerConv(Number(e.target.value))} aria-label={t("whatsappCloud.handoffEmails.perConvAria")} />
        <Button type="button" disabled={save.isPending} onClick={() => save.mutate({ emails: text.split(/[,;\s]+/).filter(Boolean), autoPerConversation: perConv })}>
          {t("whatsappCloud.common.save")}
        </Button>
      </div>
    </Section>
  );
}

function copy(text: string, t: (key: string) => string) {
  void navigator.clipboard?.writeText(text).then(() => toast.success(t("whatsappCloud.common.copied")), () => toast.error(t("whatsappCloud.common.copyFailed")));
}

// ─── Bandeja ──────────────────────────────────────────────────────────────────

/** Fallo de un mensaje: explicación propia del código de Meta en el idioma del panel; si no, el título de Meta. */
function failureNote(code: string | null, title: string | null, locale: string): string {
  const x = explainWhatsappError(code, locale === "de" ? "de" : "es");
  if (x?.known) return ` (${x.text})`;
  return title ? ` (${title})` : "";
}

function TemplateSender({ conversationId, onSent }: { conversationId: number; onSent: () => void }) {
  const { t: tr } = useI18n();
  const t = trpc.whatsappCloud.templates.useQuery(undefined, { retry: false });
  const [sel, setSel] = useState("");
  const [params, setParams] = useState<string[]>([]);
  const send = trpc.whatsappCloud.sendTemplate.useMutation({
    onSuccess: () => {
      toast.success(tr("whatsappCloud.templates.sent"));
      setParams([]);
      onSent();
    },
    onError: (e) => toastError(e),
  });
  const tpl = t.data?.find((x) => `${x.name}:${x.language}` === sel) ?? null;
  useEffect(() => setParams(tpl ? Array.from({ length: tpl.params }, () => "") : []), [sel]); // eslint-disable-line react-hooks/exhaustive-deps
  if (t.isLoading) return <PanelLoading label={tr("whatsappCloud.templates.loading")} />;
  if (t.error) return <PanelError error={t.error} onRetry={() => t.refetch()} />;
  if (!t.data?.length) return <p className="text-sm text-muted-foreground">{tr("whatsappCloud.templates.none")}</p>;
  return (
    <div className="space-y-3">
      <Field label={tr("whatsappCloud.templates.approved")}>
        <select className={selectClass} value={sel} onChange={(e) => setSel(e.target.value)}>
          <option value="">{tr("whatsappCloud.templates.choose")}</option>
          {t.data.map((x) => (
            <option key={`${x.name}:${x.language}`} value={`${x.name}:${x.language}`}>{x.name} ({x.language}{x.category ? ` · ${x.category.toLowerCase()}` : ""})</option>
          ))}
        </select>
      </Field>
      {tpl && (
        <>
          {params.map((p, i) => (
            <Field key={i} label={`${tr("whatsappCloud.templates.param")} {{${i + 1}}}`}>
              <Input value={p} maxLength={WHATSAPP_LIMITS.templateParamMax} onChange={(e) => setParams(params.map((x, j) => (j === i ? e.target.value : x)))} />
            </Field>
          ))}
          <p className="whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 text-sm text-foreground">{renderTemplate(tpl.body || tr("whatsappCloud.templates.fallbackBody", { name: tpl.name }), params.map((p) => p || "…"))}</p>
          <Button onClick={() => send.mutate({ id: conversationId, name: tpl.name, language: tpl.language, params })} disabled={send.isPending || params.some((p) => !p.trim())}>
            <Send className="mr-2 h-4 w-4" />{tr("whatsappCloud.templates.send")}
          </Button>
        </>
      )}
    </div>
  );
}

function ConversationView({ id, aiMode, onBack, readOnly = false, onOpenSettings }: { id: number; aiMode: WhatsappAiMode; onBack?: () => void; readOnly?: boolean; onOpenSettings?: () => void }) {
  const { t, locale } = useI18n();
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
  const retry = trpc.whatsappCloud.retryFailed.useMutation({ onSuccess: () => refresh(), onError: (e) => toastError(e) });
  const contacts = trpc.whatsappCloud.contactMatches.useQuery({ id }, { retry: false });
  const [contactEmail, setContactEmail] = useState("");
  const createContact = trpc.whatsappCloud.createContact.useMutation({
    onSuccess: (r) => {
      setContactEmail("");
      if (r.created) toast.success(t("whatsappCloud.contact.created"));
      void utils.whatsappCloud.contactMatches.invalidate({ id });
    },
    onError: (e) => toastError(e),
  });
  const suggest = trpc.whatsappCloud.suggest.useMutation({
    onSuccess: (r) => {
      setText(r.reply);
      setFromSuggestion(true);
      if (r.handoff) toast.info(t("whatsappCloud.conversation.aiSuggestsHandoff"));
      refresh();
    },
    onError: (e) => toastError(e),
  });
  const erase = trpc.whatsappCloud.eraseConversation.useMutation({
    onSuccess: () => {
      toast.success(t("whatsappCloud.conversation.erased"));
      void utils.whatsappCloud.conversations.invalidate();
      onBack?.();
    },
    onError: (e) => toastError(e),
  });
  const human = trpc.whatsappCloud.setNeedsHuman.useMutation({ onSuccess: refresh, onError: (e) => toastError(e) });
  // Estado efectivo de la IA: modo general y horario. El botón solo promete «reactivar la IA» si de verdad va a poder responder.
  const aiSettings = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false, staleTime: 30_000 }).data;
  const aiState: "off" | "suggest" | "auto_out_of_hours" | "auto" = !aiSettings || aiSettings.aiMode === "off" ? "off" : aiSettings.aiMode !== "auto" ? "suggest" : isHumanHoursNow(aiSettings.autoHours, new Date(), aiSettings.timezone) ? "auto" : "auto_out_of_hours";
  const returnLabel = aiState === "auto" ? t("whatsappCloud.conversation.returnReactivate") : t("whatsappCloud.conversation.returnToInbox");
  const returnNote =
    aiState === "off"
      ? t("whatsappCloud.conversation.noteOff")
      : aiState === "suggest"
        ? t("whatsappCloud.conversation.noteSuggest")
        : aiState === "auto_out_of_hours"
          ? t("whatsappCloud.conversation.noteAutoOutOfHours")
          : t("whatsappCloud.conversation.noteAuto");
  if (q.isLoading) return <PanelLoading />;
  if (q.error) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data!;
  const c = d.conversation;
  const exactContact = contacts.data?.find((m) => m.confidence === "exact") ?? null;
  const handoffReason = c.needsHuman ? pendingHandoffReason(d.aiLog, c.lastInboundAt) : null;
  return (
    <div className="space-y-4">
      {onBack && (
        <Button type="button" variant="ghost" size="sm" className="-ml-2 lg:hidden" onClick={onBack}>
          <ArrowLeft className="mr-1 h-4 w-4" />{t("whatsappCloud.conversation.back")}
        </Button>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-3">
        <div className="flex min-w-0 items-center gap-3">
          <PersonAvatar name={c.customerName || c.waId} id={c.id} />
          <div className="min-w-0">
            <p className="break-words font-semibold text-foreground">{c.customerName || `+${c.waId}`}</p>
            <p className="text-xs text-muted-foreground">+{c.waId}</p>
            {exactContact && <a href={exactContact.kind === "client" ? `/admin/crm/clientes/${exactContact.id}` : "/admin/crm/leads"} className="text-xs font-medium text-primary underline underline-offset-2" data-testid="whatsapp-crm-link">{t(exactContact.kind === "client" ? "whatsappCloud.call.openProfile" : "whatsappCloud.call.openLeads")}</a>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {d.windowOpen ? <StatusBadge tone="success" icon={<Clock />}>{t("whatsappCloud.conversation.windowOpen", { date: fmt(d.windowEndsAt) })}</StatusBadge> : <StatusBadge tone="neutral" icon={<Clock />}>{t("whatsappCloud.conversation.windowClosed")}</StatusBadge>}
          <CallFromWhatsapp waId={c.waId} customerName={c.customerName} contacts={contacts.data ?? []} readOnly={readOnly} />
          <Button variant={c.needsHuman ? "default" : "outline"} size="sm" onClick={() => human.mutate({ id, value: !c.needsHuman })} disabled={human.isPending}>
            <UserRound className="mr-1 h-4 w-4" />{c.needsHuman ? returnLabel : t("whatsappCloud.conversation.toHuman")}
          </Button>
          <Button variant="outline" size="sm" disabled={erase.isPending} onClick={async () => { if (await confirmAction({ description: t("whatsappCloud.conversation.eraseConfirm"), destructive: true })) erase.mutate({ id, confirm: true }); }}>
            <Trash2 className="mr-1 h-4 w-4" />{t("whatsappCloud.conversation.erase")}
          </Button>
        </div>
      </div>
      {c.needsHuman && (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm text-foreground">
          {t("whatsappCloud.conversation.humanNotice", { label: returnLabel, note: returnNote })}
          {aiState === "off" && onOpenSettings && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0 pl-1 align-baseline" onClick={onOpenSettings}>{t("whatsappCloud.conversation.changeAiMode")}</Button>
          )}
          {handoffReason ? (
            <span className="mt-1 block font-medium" data-handoff-reason={handoffReason}>{t("whatsappCloud.conversation.reason", { reason: t(`whatsappCloud.handoffReason.${handoffReason}`) })}</span>
          ) : (
            <span className="mt-1 block text-muted-foreground" data-handoff-reason="unknown">{t("whatsappCloud.conversation.reasonUnknown")}</span>
          )}
        </p>
      )}
      <section className={sectionClass} data-whatsapp-contact>
        <p className="text-sm font-medium text-foreground">{t("whatsappCloud.contact.title")}</p>
        {contacts.data && contacts.data.length > 0 ? (
          <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
            {contacts.data.map((m) => (
              <li key={`${m.kind}-${m.id}`} data-match={m.confidence}>{t(`whatsappCloud.contact.kind.${m.kind}`)}: <a href={m.kind === "client" ? `/admin/crm/clientes/${m.id}` : "/admin/crm/leads"} className="text-primary underline underline-offset-2">{m.name}</a> · {m.email} · <StatusBadge tone={m.confidence === "exact" ? "success" : "warning"}>{t(m.confidence === "exact" ? "whatsappCloud.contact.linked" : "whatsappCloud.contact.possible")}</StatusBadge></li>
            ))}
          </ul>
        ) : contacts.data && !readOnly ? (
          <div className="mt-1 flex flex-wrap items-end gap-2">
            <p className="w-full text-sm text-muted-foreground">{t("whatsappCloud.contact.none")}</p>
            <Input type="email" className="max-w-xs" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder={t("whatsappCloud.contact.emailPlaceholder")} aria-label={t("whatsappCloud.contact.emailPlaceholder")} />
            <Button type="button" variant="outline" size="sm" disabled={createContact.isPending || !contactEmail.trim()} onClick={() => createContact.mutate({ id, email: contactEmail })}>{t("whatsappCloud.contact.create")}</Button>
          </div>
        ) : null}
      </section>
      <div className="max-h-[28rem] space-y-2 overflow-y-auto rounded-xl border border-border bg-muted/20 p-3">
        {d.messages.length === 0 && <p className="text-sm text-muted-foreground">{t("whatsappCloud.conversation.noMessages")}</p>}
        {d.messages.map((m) => (
          <div key={m.id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.direction === "out" ? "bg-primary text-primary-foreground" : "bg-card text-foreground border border-border"}`}>

              {(() => {
                // Con el archivo a la vista, el marcador «[Imagen]» sobra: queda solo el texto que lo acompaña
                const mine = d.attachments.filter((a) => a.messageId === m.id);
                const body = mine.length ? m.body.replace(/^\[[^\]]+\]\s?/, "") : m.direction === "in" ? translateInboundMarker(m.body, locale) : m.body;
                return (
                  <>
                    {body && <p className="whitespace-pre-wrap break-words">{body}</p>}
                    {mine.map((a) => <AttachmentItem key={a.objectId} conversationId={id} a={a} />)}
                    {m.direction === "in" && mine.length === 0 && m.errorCode?.startsWith("media_") && <AttachmentNote messageId={m.id} code={m.errorCode} mediaRef={m.errorTitle} readOnly={readOnly} onDone={refresh} />}
                  </>
                );
              })()}
              {m.direction === "in" && ATTACHMENT_KINDS.has(m.kind) && !d.attachments.some((a) => a.messageId === m.id) && !m.errorCode?.startsWith("media_") && (
                <p role="note" data-attachment-notice={m.kind} className="mt-1 flex items-start gap-1 rounded-md bg-warning/10 p-2 text-xs text-foreground">
                  <Paperclip className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{t("whatsappCloud.conversation.attachmentNotice")}</span>
                </p>
              )}
              <p className={`mt-1 text-xs ${m.direction === "out" ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                {fmt(m.createdAt)}
                {m.direction === "out" && ` · ${t(`whatsappCloud.origin.${m.origin}`)}${m.templateName ? t("whatsappCloud.conversation.templateTag") : ""} · ${t(`whatsappCloud.msgStatus.${m.status}`)}`}
                {m.status === "failed" ? failureNote(m.errorCode, m.errorTitle, locale) : ""}
              </p>
            </div>
          </div>
        ))}
      </div>
      {readOnly ? (
        <section className={sectionClass}>
          <p className="text-sm text-muted-foreground">{t("whatsappCloud.conversation.readOnly")}</p>
        </section>
      ) : d.windowOpen ? (
        <div className="space-y-2">
          <Textarea rows={3} value={text} maxLength={WHATSAPP_LIMITS.textMax} onChange={(e) => setText(e.target.value)} placeholder={t("whatsappCloud.conversation.replyPlaceholder")} />
          {fromSuggestion && <p className="text-xs text-muted-foreground">{t("whatsappCloud.conversation.suggestionNote")}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => reply.mutate({ id, text, fromSuggestion })} disabled={reply.isPending || !text.trim()}>{reply.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}{reply.isPending ? t("whatsappCloud.conversation.sending") : t("whatsappCloud.conversation.send")}</Button>
            <AttachmentSender conversationId={id} caption={text} onSent={() => { setText(""); setFromSuggestion(false); refresh(); }} />
            {aiMode !== "off" && (
              <Button variant="outline" onClick={() => suggest.mutate({ id })} disabled={suggest.isPending}><Sparkles className="mr-2 h-4 w-4" />{suggest.isPending ? t("whatsappCloud.conversation.thinking") : t("whatsappCloud.conversation.suggest")}</Button>
            )}
          </div>
        </div>
      ) : (
        <section className={sectionClass}>
          <p className="text-sm text-muted-foreground">{t("whatsappCloud.conversation.outOfWindow")}</p>
          <TemplateSender conversationId={id} onSent={refresh} />
        </section>
      )}
      {d.aiLog.length > 0 && (
        <details className="rounded-xl border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium text-foreground">{t("whatsappCloud.conversation.aiLogSummary", { n: d.aiLog.length })}</summary>
          <ul className="mt-2 space-y-2">
            {d.aiLog.map((l) => (
              <li key={l.id} className="break-words text-muted-foreground">
                <span className="font-medium text-foreground">{fmt(l.createdAt)} · {l.mode === "auto" ? t("whatsappCloud.logMode.auto") : t("whatsappCloud.logMode.suggest")} · {outcomeLabel(t, l.outcome)}</span>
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
  const { t, locale } = useI18n();
  const fmt = useFmt();
  const [search, setSearch] = useState("");
  const [onlyHuman, setOnlyHuman] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const status = trpc.whatsappCloud.status.useQuery(undefined, { retry: false });
  const settings = trpc.whatsappCloud.settings.useQuery(undefined, { retry: false });
  const list = trpc.whatsappCloud.conversations.useQuery({ search: search.trim() || undefined, needsHuman: onlyHuman || undefined, limit: 100 }, { retry: false, refetchInterval: 20_000 });
  // Enlace desde el historial telefónico (?phone=+34…): abre o busca la conversación de ese número. Solo lee: no envía nada
  const phoneParam = (new URLSearchParams(useSearch()).get("phone") ?? "").replace(/\D/g, "");
  const opened = useRef(false);
  useEffect(() => { if (phoneParam.length >= 6) setSearch(phoneParam); }, [phoneParam]);
  useEffect(() => {
    if (opened.current || phoneParam.length < 6 || !list.data) return;
    const hit = list.data.rows.find((r) => r.waId === phoneParam);
    if (hit) { opened.current = true; setOpenId(hit.id); }
  }, [phoneParam, list.data]);
  if (status.error) return <PanelError error={status.error} onRetry={() => status.refetch()} />;
  return (
    <div className="space-y-4">
      {status.data && (!status.data.ready || !status.data.webhookReady) && (
        <section className="space-y-2 rounded-xl border border-warning/40 bg-warning/5 p-4">
          <p className="text-sm font-medium text-foreground">{status.data.webhookReady ? t("whatsappCloud.inbox.connectedNoReply") : t("whatsappCloud.inbox.notConnected")}</p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{status.data.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </section>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <div className={`space-y-3 ${openId ? "hidden lg:block" : ""}`}>
          <Input aria-label={t("whatsappCloud.inbox.searchAria")} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("whatsappCloud.inbox.searchPlaceholder")} maxLength={100} />
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={onlyHuman} onChange={(e) => setOnlyHuman(e.target.checked)} />{t("whatsappCloud.inbox.onlyHuman")}
          </label>
          {list.isLoading ? (
            <PanelLoading />
          ) : list.error ? (
            <PanelError error={list.error} onRetry={() => list.refetch()} />
          ) : !list.data?.rows.length ? (
            <PanelEmpty icon={<MessageSquare className="h-5 w-5" />} title={t("whatsappCloud.inbox.emptyTitle")} description={t("whatsappCloud.inbox.emptyDescription")} />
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
                      <span className="line-clamp-1 block break-words text-xs text-muted-foreground">{translateInboundMarker(c.lastPreview ?? "", locale)}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                        <span>{fmt(c.lastMessageAt)}</span>
                        {c.needsHuman && (c.awaitingHuman ? <StatusBadge tone="danger">{t("whatsappCloud.inbox.awaitingHuman")}</StatusBadge> : <StatusBadge tone="warning">{t("whatsappCloud.inbox.aiPaused")}</StatusBadge>)}
                        {!c.windowOpen && <StatusBadge tone="neutral">{t("whatsappCloud.inbox.templatesOnly")}</StatusBadge>}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={`min-w-0 ${openId ? "" : "hidden lg:block"}`}>
          {openId ? <ConversationView id={openId} aiMode={settings.data?.aiMode ?? "off"} onBack={() => setOpenId(null)} readOnly={readOnly} onOpenSettings={onOpenSettings} /> : <PanelEmpty icon={<MessageSquare className="h-5 w-5" />} title={t("whatsappCloud.inbox.pickTitle")} description={t("whatsappCloud.inbox.pickDescription")} />}
        </div>
      </div>
    </div>
  );
}

// ─── Conexión ─────────────────────────────────────────────────────────────────

/** Lo que Meta tiene pendiente para poder enviar (verificaciones, método de pago, nombre visible…) y cómo retomarlo. */
function MetaRequirementsSection() {
  const { t } = useI18n();
  const q = trpc.whatsappCloud.metaRequirements.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const d = q.data;
  return (
    <Section icon={<AlertTriangle />} title={t("whatsappCloud.requirements.title")} help={t("whatsappCloud.requirements.help")}>
      {q.isLoading ? (
        <PanelLoading />
      ) : q.error ? (
        <p role="alert" className="text-sm text-muted-foreground">{q.error.message}</p>
      ) : d && d.items.length ? (
        <ul className="space-y-2">
          {d.items.map((x, i) => (
            <li key={i} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">{t(`whatsappCloud.requirements.entity.${x.entity}`)}</span>
                <StatusBadge tone={x.blocked ? "danger" : "warning"}>{x.blocked ? t("whatsappCloud.requirements.blocks") : t("whatsappCloud.requirements.limits")}</StatusBadge>
              </div>
              <p className="mt-1 break-words text-muted-foreground" lang="en">{x.text}</p>
              {x.solution && <p className="mt-2 break-words rounded-md bg-muted/40 p-2 text-foreground"><span className="font-medium">{t("whatsappCloud.requirements.howTo")}</span><span lang="en">{x.solution}</span></p>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-foreground">
          {d?.canSend === "available" ? t("whatsappCloud.requirements.allClear") : t("whatsappCloud.requirements.noDetails")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}>{q.isFetching ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("whatsappCloud.common.recheck")}</Button>
        <Button asChild variant="ghost" size="sm"><a href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noreferrer"><ExternalLink className="mr-2 h-4 w-4" />{t("whatsappCloud.requirements.openManager")}</a></Button>
      </div>
    </Section>
  );
}

/** Pasos del recorrido: cada uno sale de una o varias comprobaciones reales del servidor. */
const CHECK_STATE = { ok: "done", pending: "todo", blocked: "todo", error: "error" } as const;

function whatsappSteps(licence: ModuleLicence, report: { steps: SetupStep[] } | undefined, t: (key: string) => string): ModuleStep[] {
  if (!report) return [];
  const of = (key: SetupStep["key"]) => report.steps.find((s) => s.key === key)!;
  const pending = licence === "pending_setup";
  const link = [of("number"), of("subscription")];
  const test = (key: SetupStep["key"]): ModuleStepState => (pending ? "later" : CHECK_STATE[of(key).state]);
  return [
    { id: "cuenta", label: t("whatsappCloud.steps.cuenta"), state: CHECK_STATE[of("account").state] },
    { id: "claves", label: t("whatsappCloud.steps.claves"), state: CHECK_STATE[of("webhook").state] },
    { id: "webhook", label: t("whatsappCloud.steps.webhook"), state: link.some((s) => s.state === "error") ? "error" : link.every((s) => s.state === "ok") ? "done" : "todo" },
    { id: "activacion", label: t("whatsappCloud.steps.activacion"), state: pending ? "todo" : "done" },
    { id: "mensaje", label: t("whatsappCloud.steps.mensaje"), state: test("inbound") },
    { id: "respuesta", label: t("whatsappCloud.steps.respuesta"), state: test("outbound") },
  ];
}

/** Estado de la solicitud de activación en el soporte, en palabras de la empresa. */
const ACTIVATION_STATUS_KEYS = ["open", "in_progress", "waiting_customer"];

/** Conexión con Meta, un paso cada vez, con el estado real de cada comprobación. */
function ConnectionTab({ licence, onOpenInbox }: { licence: ModuleLicence; onOpenInbox: () => void }) {
  const { t, locale } = useI18n();
  const px = usePanelText();
  const metaApp = t("whatsappCloud.connection.metaApp");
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
  // El servidor envía los pasos en español: se traducen aquí según el idioma de la interfaz
  const r = { ...q.data!, steps: q.data!.steps.map((s) => ({ ...s, title: px(s.title), detail: px(s.detail), fix: s.fix ? px(s.fix) : s.fix })) };
  const of = (key: SetupStep["key"]) => r.steps.find((s) => s.key === key)!;
  const [number, subscription, account, keys] = [of("number"), of("subscription"), of("account"), of("webhook")];
  const integrations = (paso: string) => integrationsHref(WHATSAPP_PROVIDER, "whatsapp", paso);
  const recheck = { label: t("whatsappCloud.connection.recheck"), onClick: () => void q.refetch(), busy: q.isFetching, icon: <RefreshCw className="mr-2 h-4 w-4 shrink-0" /> };
  const problem = (s: SetupStep) => (s.state === "error" ? [s.detail, s.fix].filter(Boolean).join(" ") : null);

  const flow: FlowStep[] = whatsappSteps(licence, r, t).map((s): FlowStep => {
    switch (s.id) {
      case "cuenta":
        return {
          ...s,
          icon: <FileText />,
          intro: t("whatsappCloud.connection.account.intro"),
          data: [
            { icon: <Building2 />, label: t("whatsappCloud.connection.account.accountId"), where: t("whatsappCloud.connection.account.accountIdWhere", { metaApp }) },
            { icon: <Phone />, label: t("whatsappCloud.connection.account.numberId"), where: t("whatsappCloud.connection.account.numberIdWhere", { metaApp }) },
            { icon: <KeyRound />, label: t("whatsappCloud.connection.account.accessKey"), where: t("whatsappCloud.connection.account.accessKeyWhere") },
          ],
          check: s.state === "done" ? account.detail : t("whatsappCloud.connection.account.check"),
          primary: { label: s.state === "done" ? t("whatsappCloud.connection.changeForm") : t("whatsappCloud.connection.openForm"), href: integrations(s.id) },
        };
      case "claves":
        return {
          ...s,
          icon: <KeyRound />,
          intro: t("whatsappCloud.connection.keys.intro"),
          data: [
            { icon: <KeyRound />, label: t("whatsappCloud.connection.keys.appSecret"), where: t("whatsappCloud.connection.keys.appSecretWhere", { metaApp }) },
            { icon: <ShieldCheck />, label: t("whatsappCloud.connection.keys.verifyKey"), where: t("whatsappCloud.connection.keys.verifyKeyWhere") },
          ],
          check: s.state === "done" ? keys.detail : t("whatsappCloud.connection.keys.check"),
          primary: { label: s.state === "done" ? t("whatsappCloud.connection.changeForm") : t("whatsappCloud.connection.openForm"), href: integrations(s.id) },
        };
      case "webhook":
        return {
          ...s,
          icon: <Link2 />,
          intro: t("whatsappCloud.connection.webhook.intro"),
          error: problem(number) ?? problem(subscription) ?? (subscribe.error ? subscribe.error.message : null),
          data: [
            { icon: <Phone />, label: t("whatsappCloud.connection.webhook.numberChecked"), state: CHECK_STATE[number.state], detail: number.state === "error" ? undefined : number.detail },
            { icon: <Link2 />, label: t("whatsappCloud.connection.webhook.deliversToYou"), state: CHECK_STATE[subscription.state], detail: subscription.state === "error" ? undefined : subscription.detail },
          ],
          check: t("whatsappCloud.connection.webhook.check"),
          primary: r.canSubscribe && subscription.state !== "ok" ? { label: t("whatsappCloud.connection.webhook.subscribe"), onClick: () => subscribe.mutate(), busy: subscribe.isPending, icon: <Link2 className="mr-2 h-4 w-4 shrink-0" /> } : s.state !== "done" ? recheck : null,
          secondary: (r.canSubscribe && subscription.state !== "ok") || s.state === "done" ? recheck : null,
          body: (
            <details className="rounded-lg border border-border p-3">
              <summary className="cursor-pointer text-sm font-medium text-foreground">{t("whatsappCloud.connection.webhook.manualSummary")}</summary>
              <p className="mt-2 text-sm text-muted-foreground">{t("whatsappCloud.connection.webhook.manualHelp")}</p>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <Input readOnly aria-label={t("whatsappCloud.connection.webhook.urlAria")} value={r.webhookUrl} />
                <Button variant="outline" onClick={() => copy(r.webhookUrl, t)}><Copy className="mr-2 h-4 w-4" />{t("whatsappCloud.common.copy")}</Button>
              </div>
            </details>
          ),
        };
      case "activacion":
        return {
          ...s,
          icon: <Rocket />,
          intro: !pending
            ? t("whatsappCloud.connection.activation.active")
            : activation.data?.state === "requested"
              ? t("whatsappCloud.connection.activation.requested")
              : r.ready
                ? t("whatsappCloud.connection.activation.ready")
                : t("whatsappCloud.connection.activation.notReady"),
          error: pending ? (requestActivation.error?.message ?? null) : null,
          body: pending ? (
            <div className="space-y-1 text-sm text-muted-foreground">
              {activation.data?.state === "requested" && (
                <p className="font-medium text-foreground">
                  {t("whatsappCloud.connection.activation.ticket", { id: activation.data.ticketId, status: t(`whatsappCloud.connection.activationStatus.${ACTIVATION_STATUS_KEYS.includes(activation.data.status) ? activation.data.status : "in_progress"}`) })}
                  {activation.data.createdAt ? t("whatsappCloud.connection.activation.sentOn", { date: new Date(activation.data.createdAt).toLocaleDateString(locale === "de" ? "de-DE" : "es-ES") }) : ""}
                </p>
              )}
              <p>{t("whatsappCloud.connection.activation.untilActive")}</p>
            </div>
          ) : null,
          primary:
            pending && r.ready && activation.data?.state !== "requested"
              ? { label: t("whatsappCloud.connection.activation.request"), onClick: () => requestActivation.mutate(), busy: requestActivation.isPending || activation.isLoading, icon: <Rocket className="mr-2 h-4 w-4 shrink-0" /> }
              : pending && activation.data?.state === "requested"
                ? { label: t("whatsappCloud.connection.activation.checkActivated"), onClick: () => void checkActivated(), busy: activation.isFetching, icon: <RefreshCw className="mr-2 h-4 w-4 shrink-0" /> }
                : null,
          secondary: pending && activation.data?.state === "requested" ? { label: t("whatsappCloud.connection.activation.viewRequest"), href: "/admin/soporte" } : null,
        };
      case "mensaje":
        return {
          ...s,
          icon: <MessageSquare />,
          intro: pending ? t("whatsappCloud.connection.firstMessage.pending") : t("whatsappCloud.connection.firstMessage.active"),
          check: pending ? undefined : of("inbound").detail,
          primary: pending || s.state === "done" ? null : recheck,
        };
      default:
        return {
          ...s,
          icon: <Send />,
          intro: pending ? t("whatsappCloud.connection.firstReply.pending") : t("whatsappCloud.connection.firstReply.active"),
          check: pending ? undefined : of("outbound").detail,
          primary: pending || s.state === "done" ? null : { label: t("whatsappCloud.connection.firstReply.openInbox"), onClick: onOpenInbox },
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
      <p className="text-xs text-muted-foreground">{t("whatsappCloud.connection.billingNote")}</p>
    </div>
  );
}

// ─── Configuración de la IA ───────────────────────────────────────────────────

function HoursEditor({ value, onChange }: { value: HoursRange[]; onChange: (v: HoursRange[]) => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      {WEEKDAY_ORDER.map((d) => {
        const ranges = value.map((h, i) => ({ h, i })).filter((x) => x.h.day === d);
        return (
          <div key={d} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-24 capitalize text-foreground">{t(`whatsappCloud.weekday.${d}`)}</span>
            {ranges.length === 0 && <span className="text-xs text-muted-foreground">{t("whatsappCloud.hours.noAuto")}</span>}
            {ranges.map(({ h, i }) => (
              <span key={i} className="flex items-center gap-1">
                <Input type="time" className="h-8 w-28" value={h.from} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} aria-label={t("whatsappCloud.hours.from", { day: t(`whatsappCloud.weekday.${d}`) })} />
                <span>–</span>
                <Input type="time" className="h-8 w-28" value={h.to} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} aria-label={t("whatsappCloud.hours.to", { day: t(`whatsappCloud.weekday.${d}`) })} />
                <Button type="button" variant="ghost" size="sm" onClick={() => onChange(value.filter((_, j) => j !== i))}>{t("whatsappCloud.common.remove")}</Button>
              </span>
            ))}
            {ranges.length < RECEPTION_LIMITS.rangesPerDayMax && (
              <Button type="button" variant="outline" size="sm" onClick={() => onChange([...value, { day: d as Weekday, from: "20:00", to: "23:59" }])}><Plus className="mr-1 h-3 w-3" />{t("whatsappCloud.hours.range")}</Button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AiTab({ pending }: { pending: boolean }) {
  const { t } = useI18n();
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
      toast.success(t("whatsappCloud.ai.saved"));
      void utils.whatsappCloud.settings.invalidate();
    },
    onError: (e) => toastError(e),
  });
  const modes = useMemo(() => WHATSAPP_AI_MODES.map((m) => ({ value: m, label: t(`whatsappCloud.aiMode.${m}`) })), [t]);
  if (q.isLoading || (!f && !q.error)) return <PanelLoading />;
  if (q.error) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const form = f!;
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  return (
    <div className="space-y-4">
      {/* Sin conectar todavía se viene a PREPARAR (así lo invita la pantalla de conexión): no se avisa de que no hay IA como si fuera un fallo */}
      {q.data && !q.data.aiAvailable && pending && (
        <p role="status" className="rounded-md border border-border bg-muted/40 p-3 text-sm text-foreground">
          {t("whatsappCloud.ai.preparePending")}
        </p>
      )}
      {q.data && !q.data.aiAvailable && !pending && (
        <p role="status" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
          {t("whatsappCloud.ai.unavailable")}
        </p>
      )}
      <AiCreditsCard />
      <HandoffEmailsSection />
      <PrivacySection />
      <form className="space-y-4" onSubmit={(e) => (e.preventDefault(), save.mutate({ ...form, handoffKeywords: form.handoffKeywords || null, extraRules: form.extraRules || null }))}>
        <Section icon={<Sparkles />} title={t("whatsappCloud.ai.modeTitle")} help={t("whatsappCloud.ai.modeHelp")}>
          <Field label={t("whatsappCloud.ai.modeLabel")} hint={t("whatsappCloud.ai.modeHint")}>
            <select className={selectClass} value={form.aiMode} onChange={(e) => set("aiMode", e.target.value as WhatsappAiMode)}>
              {modes.map((m) => <option key={m.value} value={m.value} disabled={pending && m.value === "auto"}>{m.label}</option>)}
            </select>
          </Field>
          {pending && <p className="text-sm text-muted-foreground">{t("whatsappCloud.ai.pendingNote")}</p>}
          {form.aiMode === "auto" && (
            <>
              <Field label={t("whatsappCloud.ai.hoursLabel")} hint={t("whatsappCloud.ai.hoursHint")}>
                <HoursEditor value={form.autoHours} onChange={(v) => set("autoHours", v)} />
              </Field>
              <Field label={t("whatsappCloud.ai.dailyLabel")} hint={t("whatsappCloud.ai.dailyHint", { min: WHATSAPP_LIMITS.autoDailyMin, max: WHATSAPP_LIMITS.autoDailyMax, perConv: WHATSAPP_LIMITS.autoPerConversation })}>
                <Input type="number" min={WHATSAPP_LIMITS.autoDailyMin} max={WHATSAPP_LIMITS.autoDailyMax} value={form.autoDailyLimit} onChange={(e) => set("autoDailyLimit", Number(e.target.value))} />
              </Field>
            </>
          )}
        </Section>
        <details className="rounded-xl border border-border bg-card p-4">
          <summary className="cursor-pointer text-sm font-medium text-foreground">{t("whatsappCloud.ai.advancedSummary")}</summary>
          <div className="mt-3 space-y-4">
            <Field label={t("whatsappCloud.ai.keywordsLabel")} hint={t("whatsappCloud.ai.keywordsHint")}>
              <Input value={form.handoffKeywords} maxLength={WHATSAPP_LIMITS.keywordsMax} onChange={(e) => set("handoffKeywords", e.target.value)} />
            </Field>
            <Field label={t("whatsappCloud.ai.rulesLabel")}>
              <Textarea rows={3} value={form.extraRules} maxLength={WHATSAPP_LIMITS.extraRulesMax} onChange={(e) => set("extraRules", e.target.value)} placeholder={t("whatsappCloud.ai.rulesPlaceholder")} />
            </Field>
          </div>
        </details>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending}>{save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}{save.isPending ? t("whatsappCloud.ai.saving") : t("whatsappCloud.ai.saveButton")}</Button>
          <span role="status" className="text-xs text-muted-foreground">{save.isSuccess && !save.isPending ? t("whatsappCloud.ai.savedInline") : ""}</span>
        </div>
      </form>
      <Section icon={<Bot />} title={t("whatsappCloud.ai.logTitle")} help={t("whatsappCloud.ai.logHelp")}>
        {pending ? (
          <p className="text-sm text-muted-foreground">{t("whatsappCloud.ai.logPending")}</p>
        ) : log.isLoading ? (
          <PanelLoading />
        ) : log.error ? (
          <PanelError error={log.error} onRetry={() => log.refetch()} />
        ) : !log.data?.length ? (
          <PanelEmpty icon={<Bot className="h-5 w-5" />} title={t("whatsappCloud.ai.logEmptyTitle")} description={t("whatsappCloud.ai.logEmptyDescription")} />
        ) : (
          <ul className="space-y-2 text-sm">
            {log.data.map((l) => (
              <li key={l.id} className="break-words rounded-md border border-border p-2 text-muted-foreground">
                <span className="font-medium text-foreground">{t("whatsappCloud.ai.logEntry", { date: fmt(l.createdAt), id: l.conversationId, mode: l.mode === "auto" ? t("whatsappCloud.logMode.auto") : t("whatsappCloud.logMode.suggest"), outcome: outcomeLabel(t, l.outcome) })}</span>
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
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.whatsappCloud.knowledge.useQuery(undefined, { retry: false });
  const [kind, setKind] = useState<KnowledgeKind>("faq");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const refresh = () => void utils.whatsappCloud.knowledge.invalidate();
  const add = trpc.whatsappCloud.addKnowledge.useMutation({
    onSuccess: () => {
      toast.success(t("whatsappCloud.knowledge.added"));
      setQuestion("");
      setAnswer("");
      refresh();
    },
    onError: (e) => toastError(e),
  });
  const archive = trpc.whatsappCloud.archiveKnowledge.useMutation({ onSuccess: refresh, onError: (e) => toastError(e) });
  const inherited = trpc.whatsappCloud.inheritedKnowledge.useQuery(undefined, { retry: false });
  const setInherited = trpc.whatsappCloud.setInheritedKnowledge.useMutation({ onSuccess: () => void utils.whatsappCloud.inheritedKnowledge.invalidate(), onError: (e) => toastError(e) });
  if (q.isLoading) return <PanelLoading />;
  if (q.error) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data ?? [];
  const previous = inherited.data ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
        <p className="min-w-0 flex-1 text-muted-foreground">{t("whatsappCloud.knowledge.manageHelp")} {t("whatsappCloud.knowledge.activationNote")}</p>
        <Button asChild variant="outline" size="sm"><Link href="/admin/conocimiento">{t("whatsappCloud.knowledge.manage")}</Link></Button>
      </div>
      <Section icon={<Bot />} title={t("whatsappCloud.knowledge.title")} help={t("whatsappCloud.knowledge.help")}>
        <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
          <Field label={t("whatsappCloud.knowledge.kind")}>
            <select className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as KnowledgeKind)}>
              {KNOWLEDGE_KINDS.map((k) => <option key={k} value={k}>{t(`whatsappCloud.knowledgeKind.${k}`)}</option>)}
            </select>
          </Field>
          <Field label={t("whatsappCloud.knowledge.question")}>
            <Input value={question} maxLength={RECEPTION_LIMITS.questionMax} onChange={(e) => setQuestion(e.target.value)} placeholder={t("whatsappCloud.knowledge.questionPlaceholder")} />
          </Field>
        </div>
        <Field label={t("whatsappCloud.knowledge.answer")}>
          <Textarea rows={3} value={answer} maxLength={RECEPTION_LIMITS.answerMax} onChange={(e) => setAnswer(e.target.value)} />
        </Field>
        <Button onClick={() => add.mutate({ kind, question, answer })} disabled={add.isPending || !question.trim() || !answer.trim()}>{add.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}{t("whatsappCloud.common.add")}</Button>
      </Section>
      {!items.length ? (
        <PanelEmpty icon={<Bot className="h-5 w-5" />} title={t("whatsappCloud.knowledge.emptyTitle")} description={t("whatsappCloud.knowledge.emptyDescription")} />
      ) : (
        <ul className="space-y-2">
          {items.map((k) => (
            <li key={k.id} className={`rounded-xl border border-border p-3 text-sm ${k.archived ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words font-medium text-foreground">{k.question}</p>
                  <p className="whitespace-pre-wrap break-words text-muted-foreground">{k.answer}</p>
                  <p className="mt-1 flex flex-wrap gap-1"><StatusBadge tone="neutral">{t(`whatsappCloud.knowledgeKind.${k.kind}`)}</StatusBadge>{k.archived && <StatusBadge tone="warning">{t("whatsappCloud.knowledge.archived")}</StatusBadge>}</p>
                </div>
                <Button variant="outline" size="sm" onClick={() => archive.mutate({ id: k.id, archived: !k.archived })} disabled={archive.isPending}>{k.archived ? t("whatsappCloud.knowledge.restore") : t("whatsappCloud.knowledge.archive")}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {inherited.error && <PanelError error={inherited.error} onRetry={() => inherited.refetch()} />}
      {previous.length > 0 && (
        <Section icon={<Bot />} title={t("whatsappCloud.knowledge.inheritedTitle")} help={t("whatsappCloud.knowledge.inheritedHelp")}>
          <ul className="space-y-2">
            {previous.map((k) => (
              <li key={k.id} className="rounded-xl border border-border p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className={`min-w-0 ${k.excluded ? "opacity-60" : ""}`}>
                    <p className="break-words font-medium text-foreground">{k.question}</p>
                    <p className="whitespace-pre-wrap break-words text-muted-foreground">{k.answer}</p>
                    {k.excluded && <p className="mt-1"><StatusBadge tone="warning">{t("whatsappCloud.knowledge.inheritedExcluded")}</StatusBadge></p>}
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setInherited.mutate({ id: k.id, excluded: !k.excluded })} disabled={setInherited.isPending}>{t(k.excluded ? "whatsappCloud.knowledge.inheritedInclude" : "whatsappCloud.knowledge.inheritedExclude")}</Button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

// ─── Página ───────────────────────────────────────────────────────────────────

/** Resumen de la cabecera: estado de la conexión, lo que espera respuesta y el modo de la IA. Solo lectura. */
function Summary({ onGoToConnection }: { onGoToConnection?: () => void }) {
  const { t } = useI18n();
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
        <MetricCard compact tone={connected ? "success" : "warning"} icon={<Wifi />} label={t("whatsappCloud.summary.connection")} value={unverified ? t("whatsappCloud.summary.unverified") : connected ? t("whatsappCloud.summary.complete") : t("whatsappCloud.summary.incomplete")}
          detail={!connected ? (unverified ? t("whatsappCloud.summary.pendingVerification") : t("whatsappCloud.summary.checkConnectionTab")) : undefined} onClick={!connected ? onGoToConnection : undefined} />
        <MetricCard compact tone={unread ? "brand" : "neutral"} icon={<MessageSquare />} label={t("whatsappCloud.summary.unread")} value={unread} detail={t("whatsappCloud.summary.conversations", { n: rows.length })} />
        <MetricCard compact tone={waiting ? "warning" : "neutral"} icon={<UserRound />} label={t("whatsappCloud.summary.waiting")} value={waiting} />
        <MetricCard compact tone={mode && mode !== "off" ? "brand" : "neutral"} icon={<Sparkles />} label={t("whatsappCloud.summary.ai")} value={t(`whatsappCloud.aiModeShort.${mode}`)} />
      </div>
    </HeroCard>
  );
}

function WhatsAppModule({ licence }: { licence: ModuleLicence }) {
  const { t } = useI18n();
  const PAGE = {
    title: t("whatsappCloud.page.title"),
    description: t("whatsappCloud.page.description"),
    setupTitle: t("whatsappCloud.page.setupTitle"),
    setupDescription: t("whatsappCloud.page.setupDescription"),
  };
  const { user } = useAuth();
  // Permiso corporativo de gestión (solo empresa interna): sin él, quien tenga rol admin queda como operador de bandeja.
  // El servidor es la autoridad (whatsappCloud.permissions + corporateManagementGate); aquí solo se oculta lo inutilizable.
  const access = useWhatsappPermissions();
  const blockedState = access.data?.restricted && access.data.state !== "ok" && access.data.state !== "no_license" ? (access.data.state as WhatsappBlockedState) : null;
  const isAdmin = (user as { role?: string } | null)?.role === "admin" && !blockedState;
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
    note = phase === "operational" ? null : t("whatsappCloud.page.needsAdmin");
  } else if (phase === "operational") {
    action = tab === "bandeja" ? { label: t("whatsappCloud.page.reviewConnection"), onClick: () => setTab("conexion") } : { label: t("whatsappCloud.page.openInbox"), onClick: () => setTab("bandeja") };
  } else if (phase === "read_only") {
    note = t("whatsappCloud.page.readOnlyNote");
  }
  const connection = <ConnectionTab licence={licence} onOpenInbox={() => setTab("bandeja")} />;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      <ModuleSetupHeader module="whatsapp-ai" title={configuring ? PAGE.setupTitle : PAGE.title} description={configuring ? PAGE.setupDescription : PAGE.description} phase={phase} steps={isAdmin ? whatsappSteps(licence, setup.data, t) : undefined} action={action} note={note} />
      {status.error ? (
        <PanelError error={status.error} onRetry={() => status.refetch()} />
      ) : !status.data ? (
        <PanelLoading />
      ) : blockedState ? (
        <>
          <WhatsappAccessNotice state={blockedState} />
          {!pending && (
            <>
              <Summary />
              <Inbox />
            </>
          )}
        </>
      ) : !isAdmin && pending ? (
        <PanelEmpty icon={<UserRound className="h-5 w-5" />} title={t("whatsappCloud.page.notYetTitle")} description={t("whatsappCloud.page.notYetDescription")} />
      ) : !isAdmin ? (
        <>
          <Summary />
          <Inbox readOnly={phase === "read_only"} />
        </>
      ) : pending ? (
        // Pendiente: el recorrido es la pantalla. La IA y su conocimiento se pueden preparar mientras tanto.
        tab === "ia" || tab === "conocimiento" ? (
          <div className="space-y-4">
            <Button variant="ghost" size="sm" onClick={() => setTab("conexion")}><ArrowLeft className="mr-1 h-4 w-4" />{t("whatsappCloud.page.backToConnection")}</Button>
            {tab === "ia" ? <AiTab pending /> : <KnowledgeTab />}
          </div>
        ) : (
          <>
            {connection}
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>{t("whatsappCloud.page.meanwhile")}</span>
              <Button variant="outline" size="sm" onClick={() => setTab("ia")}>{t("whatsappCloud.page.tabAi")}</Button>
              <Button variant="outline" size="sm" onClick={() => setTab("conocimiento")}>{t("whatsappCloud.page.tabKnowledge")}</Button>
            </div>
          </>
        )
      ) : (
        <>
          {phase === "operational" && <Summary onGoToConnection={() => setTab("conexion")} />}
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="h-auto max-w-full flex-wrap justify-start">
              <TabsTrigger value="bandeja">{t("whatsappCloud.page.tabInbox")}</TabsTrigger>
              <TabsTrigger value="ia">{t("whatsappCloud.page.tabAi")}</TabsTrigger>
              <TabsTrigger value="conocimiento">{t("whatsappCloud.page.tabKnowledge")}</TabsTrigger>
              <TabsTrigger value="conexion">{t("whatsappCloud.page.tabConnection")}</TabsTrigger>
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
