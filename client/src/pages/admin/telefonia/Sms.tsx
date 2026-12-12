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
import { MODULE_LIMITS, NUMBERS_PATH } from "@shared/zadarma";
import { Field, Section, SimulatedBanner, selectClass, when } from "./telefoniaUi";

const STATUS: Record<string, { tone: "success" | "info" | "warning" | "danger" | "neutral"; text: string }> = {
  queued: { tone: "warning", text: "En cola (sin confirmar)" }, sent: { tone: "info", text: "Aceptado por Zadarma" }, delivered: { tone: "success", text: "Entregado" },
  failed: { tone: "danger", text: "Rechazado" }, received: { tone: "success", text: "Recibido" },
};

function Compose() {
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
    if (failed === rows.length) toast.error("Zadarma no ha aceptado el envío. El motivo está en el historial.");
    else if (failed) toast.warning(`Aceptado por Zadarma: ${rows.length - failed}. Rechazado: ${failed} (mira el motivo en el historial).`);
    else if (queued) toast.message("Zadarma no ha confirmado el envío. Revisa el historial antes de repetirlo.");
    else toast.success("Aceptado por Zadarma. Aún no significa que haya llegado al móvil.");
    setText(""); void utils.zadarma.smsHistory.invalidate(); }, onError: (e) => toastError(e) });
  const saveT = trpc.zadarma.saveSmsTemplate.useMutation({ onSuccess: () => { setTplName(""); void utils.zadarma.smsTemplates.invalidate(); }, onError: (e) => toastError(e) });
  const delT = trpc.zadarma.deleteSmsTemplate.useMutation({ onSuccess: () => void utils.zadarma.smsTemplates.invalidate(), onError: (e) => toastError(e) });
  if (senders.isLoading) return <PanelLoading />;
  if (senders.isError) return <PanelError error={senders.error} onRetry={() => senders.refetch()} />;
  const list = to.split(/[\s,;]+/).filter(Boolean);
  if (!senders.data?.length) return (
    <div className="space-y-3">
      <PanelEmpty title="Aún no puedes enviar SMS" description="Los números fijos no envían SMS: hace falta un móvil +34 (empieza por 6) con envío de SMS. Solicítalo en «Mis números»; pide el documento de identidad del titular y hasta que Zadarma lo apruebe no se podrá usar." />
      <Button asChild variant="outline"><Link href={NUMBERS_PATH}>Ir a «Mis números»</Link></Button>
    </div>
  );
  return (
    <Section icon={<Send />} title="Nuevo mensaje">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Remitente"><select className={selectClass} value={sender} onChange={(e) => setSender(e.target.value)}><option value="">Elige…</option>{senders.data.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></Field>
        <Field label="Destinatarios" hint={`Formato internacional, separados por comas (máximo ${MODULE_LIMITS.smsRecipientsMax}).`}><Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="+34600111222, +34600333444" /></Field>
      </div>
      {!!templates.data?.length && (
        <Field label="Plantilla"><select className={selectClass} value="" onChange={(e) => { const t = templates.data?.find((x) => String(x.id) === e.target.value); if (t) setText(t.body); }}><option value="">Usar una plantilla…</option>{templates.data.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      )}
      <Field label="Mensaje" hint={`${text.length}/${MODULE_LIMITS.smsMax} caracteres`}><textarea className="min-h-[96px] w-full rounded-md border border-input bg-background p-2 text-sm" maxLength={MODULE_LIMITS.smsMax} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!sender || !list.length || !text.trim() || send.isPending} onClick={() => send.mutate({ sender, recipients: list, text })}>{send.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Enviar a {list.length || 0} destinatario(s)</Button>
        <Input className="w-48" aria-label="Nombre de la plantilla" value={tplName} onChange={(e) => setTplName(e.target.value)} placeholder="Nombre de plantilla" maxLength={MODULE_LIMITS.templateMax} />
        <Button variant="outline" disabled={!tplName.trim() || !text.trim() || saveT.isPending} onClick={() => saveT.mutate({ name: tplName, body: text })}>Guardar como plantilla</Button>
      </div>
      {!!templates.data?.length && <ul className="space-y-1 text-sm">{templates.data.map((t) => <li key={t.id} className="flex items-center justify-between gap-2"><span><span className="font-medium">{t.name}</span> — <span className="text-muted-foreground">{t.body.slice(0, 60)}</span></span><Button size="icon" variant="ghost" aria-label={`Borrar plantilla ${t.name}`} onClick={() => delT.mutate({ id: t.id })}><Trash2 className="h-4 w-4" /></Button></li>)}</ul>}
    </Section>
  );
}

function History() {
  const q = trpc.zadarma.smsHistory.useQuery(undefined, { retry: false });
  return (
    <Section icon={<MessageSquare />} title="Historial de envíos" help="«Aceptado por Zadarma» significa que la API lo recibió; Zadarma no informa de la entrega al móvil.">
      <dl className="grid gap-x-4 gap-y-1 rounded-lg border border-border p-3 text-xs text-muted-foreground sm:grid-cols-2">
        <div><dt className="inline font-medium text-foreground">Aceptado por Zadarma: </dt><dd className="inline">lo recibió y lo envía. No significa que ya esté en el móvil.</dd></div>
        <div><dt className="inline font-medium text-foreground">Entregado: </dt><dd className="inline">solo si Zadarma lo confirma; hoy no suele informar.</dd></div>
        <div><dt className="inline font-medium text-foreground">Rechazado: </dt><dd className="inline">Zadarma no aceptó ese envío o ese destino.</dd></div>
        <div><dt className="inline font-medium text-foreground">En cola: </dt><dd className="inline">pendiente de confirmar; no lo repitas hasta comprobarlo.</dd></div>
      </dl>
      {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? <PanelEmpty title="Sin envíos" description="Aquí verás los mensajes enviados." /> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1.5">Fecha</th><th>De → a</th><th>Mensaje</th><th>Estado</th></tr></thead>
          <tbody>{q.data.map((m) => { const s = STATUS[m.status] ?? STATUS.queued; return <tr key={m.id} className="border-b"><td className="py-1.5">{when(m.createdAt)}</td><td>{m.sender} → {m.recipient}</td><td className="max-w-xs truncate">{m.body}</td><td><StatusBadge tone={s.tone}>{s.text}</StatusBadge>{m.error && <span className="ml-2 text-xs text-muted-foreground">{m.error}</span>}</td></tr>; })}</tbody></table></div>
      )}
    </Section>
  );
}

function InboxPanel() {
  const q = trpc.zadarma.smsInbox.useQuery(undefined, { retry: false });
  if (q.isLoading || q.isError || !q.data) return null;
  return (
    <Section icon={<Inbox />} title="Bandeja de entrada">
      {!q.data.availability.available ? <p className="text-sm text-muted-foreground">{q.data.availability.reason}</p> : !q.data.messages.length ? <p className="text-sm text-muted-foreground">Sin mensajes recibidos en {q.data.availability.numbers.join(", ")}.</p> : (
        <ul className="space-y-2 text-sm">{q.data.messages.map((m) => <li key={m.id} className="rounded-lg border border-border p-2"><p className="text-xs text-muted-foreground">{when(m.createdAt)} · {m.sender} → {m.recipient}</p><p>{m.body}</p></li>)}</ul>
      )}
    </Section>
  );
}

export default function Sms() {
  const o = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <PanelPageHeader className="mb-0" icon={<MessageSquare />} title="SMS" description="Envía mensajes de texto desde un número de tu empresa." />
        {o.isLoading ? <PanelLoading /> : o.isError || !o.data ? <PanelError error={o.error} onRetry={() => o.refetch()} /> : !o.data.access.sms.allowed ? <PanelEmpty title="SMS no disponible" description={o.data.access.sms.reason ?? "Este módulo no está abierto."} /> : (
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
