/**
 * Elephant SMS (/admin/atencion-comercial/sms): remitente, destinatarios, redacción, plantillas e historial. Estados honestos:
 * Zadarma solo informa de los números rechazados al enviar; «Enviado a Zadarma» NO significa «entregado». La bandeja de
 * entrada existe solo si algún número de la empresa puede recibir SMS.
 */
import { useState } from "react";
import { Inbox, Loader2, MessageSquare, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelEmpty, PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader, StatusBadge } from "@/components/admin/PanelUi";
import { Link } from "wouter";
import { useI18n } from "@/i18n/I18nProvider";
import { MODULE_LIMITS, NUMBERS_PATH } from "@shared/zadarma";
import { Field, Section, SimulatedBanner, selectClass } from "./telefoniaUi";

const STATUS: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = { queued: "warning", sent: "info", delivered: "success", failed: "danger", received: "success" };

function Compose() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const senders = trpc.zadarma.smsSenders.useQuery(undefined, { retry: false });
  const templates = trpc.zadarma.smsTemplates.useQuery(undefined, { retry: false });
  const [sender, setSender] = useState("");
  const [to, setTo] = useState("");
  const [text, setText] = useState("");
  const [tplName, setTplName] = useState("");
  const send = trpc.zadarma.sendSms.useMutation({ onSuccess: (rows) => {
    const failed = rows.filter((r) => r.status === "failed").length;
    const queued = rows.filter((r) => r.status === "queued").length;
    if (failed === rows.length) toast.error(t("telefoniaC.sms.toastAllFailed"));
    else if (failed) toast.warning(t("telefoniaC.sms.toastSomeFailed", { ok: rows.length - failed, failed }));
    else if (queued) toast.message(t("telefoniaC.sms.toastQueued"));
    else toast.success(t("telefoniaC.sms.toastOk"));
    setText(""); void utils.zadarma.smsHistory.invalidate(); }, onError: (e) => toastError(e) });
  const saveT = trpc.zadarma.saveSmsTemplate.useMutation({ onSuccess: () => { setTplName(""); void utils.zadarma.smsTemplates.invalidate(); }, onError: (e) => toastError(e) });
  const delT = trpc.zadarma.deleteSmsTemplate.useMutation({ onSuccess: () => void utils.zadarma.smsTemplates.invalidate(), onError: (e) => toastError(e) });
  if (senders.isLoading) return <PanelLoading />;
  if (senders.isError) return <PanelError error={senders.error} onRetry={() => senders.refetch()} />;
  const list = to.split(/[\s,;]+/).filter(Boolean);
  if (!senders.data?.length) return (
    <div className="space-y-3">
      <PanelEmpty title={t("telefoniaC.sms.cannotTitle")} description={t("telefoniaC.sms.cannotDesc")} />
      <Button asChild variant="outline"><Link href={NUMBERS_PATH}>{t("telefoniaC.sms.goToNumbers")}</Link></Button>
    </div>
  );
  return (
    <Section icon={<Send />} title={t("telefoniaC.sms.newMessage")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("telefoniaC.sms.sender")}><select className={selectClass} value={sender} onChange={(e) => setSender(e.target.value)}><option value="">{t("telefoniaC.sms.choose")}</option>{senders.data.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label={t("telefoniaC.sms.recipients")} hint={t("telefoniaC.sms.recipientsHint", { max: MODULE_LIMITS.smsRecipientsMax })}><Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="+34600111222, +34600333444" /></Field>
      </div>
      {!!templates.data?.length && (
        <Field label={t("telefoniaC.sms.template")}><select className={selectClass} value="" onChange={(e) => { const tpl = templates.data?.find((x) => String(x.id) === e.target.value); if (tpl) setText(tpl.body); }}><option value="">{t("telefoniaC.sms.useTemplate")}</option>{templates.data.map((tpl) => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}</select></Field>
      )}
      <Field label={t("telefoniaC.sms.message")} hint={t("telefoniaC.sms.chars", { n: text.length, max: MODULE_LIMITS.smsMax })}><textarea className="min-h-[96px] w-full rounded-md border border-input bg-background p-2 text-sm" maxLength={MODULE_LIMITS.smsMax} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!sender || !list.length || !text.trim() || send.isPending} onClick={() => send.mutate({ sender, recipients: list, text })}>{send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaC.sms.sendTo", { n: list.length || 0 })}</Button>
        <Input className="w-48" aria-label={t("telefoniaC.sms.templateNameLabel")} value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder={t("telefoniaC.sms.templateNamePlaceholder")} maxLength={MODULE_LIMITS.templateMax} />
        <Button variant="outline" disabled={!tplName.trim() || !text.trim() || saveT.isPending} onClick={() => saveT.mutate({ name: tplName, body: text })}>{t("telefoniaC.sms.saveTemplate")}</Button>
      </div>
      {!!templates.data?.length && <ul className="space-y-1 text-sm">{templates.data.map((tpl) => <li key={tpl.id} className="flex items-center justify-between gap-2"><span><span className="font-medium">{tpl.name}</span> — <span className="text-muted-foreground">{tpl.body.slice(0, 60)}</span></span><Button size="icon" variant="ghost" aria-label={t("telefoniaC.sms.deleteTemplate", { name: tpl.name })} onClick={() => delT.mutate({ id: tpl.id })}><Trash2 className="h-4 w-4" /></Button></li>)}</ul>}
    </Section>
  );
}

function History() {
  const { t, format } = useI18n();
  const when = (iso: string | null | undefined) => format.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const q = trpc.zadarma.smsHistory.useQuery(undefined, { retry: false });
  return (
    <Section icon={<MessageSquare />} title={t("telefoniaC.sms.historyTitle")} help={t("telefoniaC.sms.historyHelp")}>
      <dl className="grid gap-x-4 gap-y-1 rounded-lg border border-border p-3 text-xs text-muted-foreground sm:grid-cols-2">
        <div><dt className="inline font-medium text-foreground">{t("telefoniaC.sms.legendSent")}</dt><dd className="inline">{t("telefoniaC.sms.legendSentText")}</dd></div>
        <div><dt className="inline font-medium text-foreground">{t("telefoniaC.sms.legendDelivered")}</dt><dd className="inline">{t("telefoniaC.sms.legendDeliveredText")}</dd></div>
        <div><dt className="inline font-medium text-foreground">{t("telefoniaC.sms.legendFailed")}</dt><dd className="inline">{t("telefoniaC.sms.legendFailedText")}</dd></div>
        <div><dt className="inline font-medium text-foreground">{t("telefoniaC.sms.legendQueued")}</dt><dd className="inline">{t("telefoniaC.sms.legendQueuedText")}</dd></div>
      </dl>
      {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? <PanelEmpty title={t("telefoniaC.sms.emptyTitle")} description={t("telefoniaC.sms.emptyDesc")} /> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1.5">{t("telefoniaC.sms.colDate")}</th><th>{t("telefoniaC.sms.colFromTo")}</th><th>{t("telefoniaC.sms.colMessage")}</th><th>{t("telefoniaC.sms.colState")}</th></tr></thead>
          <tbody>{q.data.map((m) => { const tone = STATUS[m.status] ?? STATUS.queued; return <tr key={m.id} className="border-b"><td className="py-1.5">{when(m.createdAt)}</td><td>{m.sender} → {m.recipient}</td><td className="max-w-xs truncate">{m.body}</td><td><StatusBadge tone={tone}>{t(`telefoniaC.sms.status.${STATUS[m.status] ? m.status : "queued"}`)}</StatusBadge>{m.error && <span className="ml-2 text-xs text-muted-foreground">{m.error}</span>}</td></tr>; })}</tbody></table></div>
      )}
    </Section>
  );
}

function InboxPanel() {
  const { t, format } = useI18n();
  const when = (iso: string | null | undefined) => format.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const q = trpc.zadarma.smsInbox.useQuery(undefined, { retry: false });
  if (q.isLoading || q.isError || !q.data) return null;
  return (
    <Section icon={<Inbox />} title={t("telefoniaC.sms.inboxTitle")}>
      {!q.data.availability.available ? <p className="text-sm text-muted-foreground">{q.data.availability.reason}</p> : !q.data.messages.length ? <p className="text-sm text-muted-foreground">{t("telefoniaC.sms.inboxEmpty", { numbers: q.data.availability.numbers.join(", ") })}</p> : (
        <ul className="space-y-2 text-sm">{q.data.messages.map((m) => <li key={m.id} className="rounded-lg border border-border p-2"><p className="text-xs text-muted-foreground">{when(m.createdAt)} · {m.sender} → {m.recipient}</p><p>{m.body}</p></li>)}</ul>
      )}
    </Section>
  );
}

export default function Sms() {
  const { t } = useI18n();
  const o = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <PanelPageHeader className="mb-0" icon={<MessageSquare />} title={t("telefoniaC.sms.title")} description={t("telefoniaC.sms.description")} />
        {o.isLoading ? <PanelLoading /> : o.isError || !o.data ? <PanelError error={o.error} onRetry={() => o.refetch()} /> : !o.data.access.sms.allowed ? <PanelEmpty title={t("telefoniaC.sms.unavailableTitle")} description={o.data.access.sms.reason ?? t("telefoniaC.sms.unavailableDefault")} /> : (
          <>
            <SimulatedBanner mode={o.data.mode} />
            <Compose />
            <History />
            <InboxPanel />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
