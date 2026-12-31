/**
 * Puesto de trabajo de Elephant Voice (centralita; capacidad técnica «phone»): Inicio (resumen de hoy), Historial comercial y Pendientes de devolver.
 * Todo viene de datos reales de la empresa; los estados vacíos distinguen «aún no llega nada», «sin resultados con estos
 * filtros» y «sin número conectado». Sin datos de ejemplo ni botones de demostración.
 */
import { Fragment, useState } from "react";
import { CheckCircle2, Clock, PhoneIncoming, PhoneMissed, PhoneOutgoing, RotateCcw, Sparkles, Users } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelEmpty, PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { Section, selectClass } from "./telefoniaUi";
import { PhoneDialer } from "./PhoneDialer";
import { Link } from "wouter";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";

type Sync = { state: "not_connected" | "waiting_first_event" | "ok" | "no_results_for_filters"; lastEventAt: string | null; events: number };
const ZONE = "Europe/Madrid";

function useWhen() {
  const { format } = useI18n();
  return (iso: string | null | undefined) => (iso ? format.dateTime(iso, { timeZone: ZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
}

/** Estado vacío honesto según por qué no hay llamadas. */
export function SyncEmpty({ sync }: { sync: Sync }) {
  const { t } = useI18n();
  const when = useWhen();
  const k = sync.state === "not_connected" ? "notConnected" : sync.state === "waiting_first_event" ? "waiting" : "noResults";
  return (
    <PanelEmpty title={t(`telefoniaPhone.sync.${k}Title` as never)} description={`${t(`telefoniaPhone.sync.${k}Desc` as never)}${sync.lastEventAt ? ` ${t("telefoniaPhone.sync.lastEvent", { when: when(sync.lastEventAt) })}` : ""}`} />
  );
}

type DeskCall = {
  key: string; direction: "in" | "out" | "internal"; state: string; from: string | null; to: string | null; did: string | null; extensions: string[];
  startedAt: string | null; durationSeconds: number | null; answeredBy: string | null; attempts: Array<{ extension: string; outcome: string }>;
  contactRef: string | null; hasRecording: boolean; missed: boolean; result: string; noteCount: number;
  attendance: { kind: string; extension: string | null; extensionName: string | null; ringedExtensions: string[]; confirmation: "provider" | "vapi_linked" | "vapi_inferred" | "extension_only" | "insufficient"; detail: string | null };
  followup: { state: "pending" | "resolved"; attempts: number; reason: string; autoResolved: boolean; resolvedAt: string | null } | null;
};

/** Quién atendió la llamada y con qué evidencia (persona, IA, nadie). Nunca afirma IA sin que conste. */
function attendanceText(t: ReturnType<typeof useI18n>["t"], a: DeskCall["attendance"]): string {
  const ext = a.extension ?? "—";
  switch (a.kind) {
    case "human": return a.extensionName ? t("telefoniaPhone.history.att.humanNamed", { name: a.extensionName, ext }) : t("telefoniaPhone.history.att.human", { ext });
    case "ai": return a.confirmation === "vapi_inferred" ? t("telefoniaPhone.history.att.aiInferred") : a.confirmation === "vapi_linked" ? t("telefoniaPhone.history.att.aiLinked") : t("telefoniaPhone.history.att.ai", { ext });
    case "forward_failed": return t("telefoniaPhone.history.att.forwardFailed", { ext });
    case "outbound": return t("telefoniaPhone.history.att.outbound", { ext });
    case "missed": case "cancelled": case "rejected": case "technical": case "unidentified": case "ringing": case "internal":
      return t(`telefoniaPhone.history.att.${a.kind}`);
    case "in_progress": return t("telefoniaPhone.history.att.inProgress");
    default: return t("telefoniaPhone.history.att.unidentified");
  }
}

function ResultBadge({ c }: { c: DeskCall }) {
  const { t } = useI18n();
  if (c.state !== "ended") return <StatusBadge tone="info">{c.state === "ringing" ? t("telefoniaPhone.history.ringing") : t("telefoniaPhone.history.inProgress")}</StatusBadge>;
  if (c.result === "missed") return <StatusBadge tone="danger" icon={<PhoneMissed />}>{t("telefoniaPhone.history.resMissed")}</StatusBadge>;
  if (c.result === "ai") return <StatusBadge tone="info" icon={<Sparkles />}>{t("telefoniaPhone.history.resAi")}</StatusBadge>;
  if (c.result === "answered") return <StatusBadge tone="success">{t("telefoniaPhone.history.resAnswered")}</StatusBadge>;
  if (c.result === "internal") return <StatusBadge tone="neutral">{t("telefoniaPhone.history.resInternal")}</StatusBadge>;
  return <StatusBadge tone="neutral">{t("telefoniaPhone.history.resOther")}</StatusBadge>;
}

/** Número legible: «+34 611 222 333» para España; el resto con «+» y las cifras agrupadas por 3. */
export function fmtPhone(raw: string | null | undefined): string {
  const d = (raw ?? "").replace(/\D/g, "");
  if (!d) return "—";
  if (d.length <= 4) return d; // extensión
  const cc = d.startsWith("34") && d.length === 11 ? "34" : "";
  const rest = cc ? d.slice(2) : d;
  return `+${cc ? cc + " " : ""}${rest.replace(/(\d{3})(?=\d)/g, "$1 ").trim()}`;
}
const otherParty = (c: DeskCall) => fmtPhone(c.direction === "out" ? c.to : c.from);
function DirIcon({ d }: { d: DeskCall["direction"] }) {
  return d === "out" ? <PhoneOutgoing className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : d === "in" ? <PhoneIncoming className="h-4 w-4 text-muted-foreground" aria-hidden="true" /> : <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />;
}

function Stat({ label, value, tone, onClick }: { label: string; value: number; tone?: "danger"; onClick?: () => void }) {
  const body = (<><div className={`text-2xl font-semibold tabular-nums ${tone === "danger" && value > 0 ? "text-destructive" : "text-foreground"}`}>{value}</div><div className="text-xs text-muted-foreground">{label}</div></>);
  return onClick
    ? <button type="button" onClick={onClick} className="min-h-11 rounded-lg border bg-card p-3 text-left hover:bg-muted/40 focus-visible:outline focus-visible:outline-2">{body}</button>
    : <div className="rounded-lg border bg-card p-3">{body}</div>;
}

/** Asistente de primeros pasos: solo mientras falte algo real; una empresa ya configurada no lo ve. */
function DeskSetup({ onSettings }: { onSettings: () => void }) {
  const { t } = useI18n();
  const q = trpc.zadarma.deskSetup.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  if (!q.data || q.data.complete) return null;
  return (
    <Section icon={<CheckCircle2 />} title={t("telefoniaPhone.setup.title")} help={t("telefoniaPhone.setup.help")}>
      <ol className="space-y-1.5 text-sm">
        {q.data.steps.map((s, i) => (
          <li key={s.id} className={s.done ? "text-muted-foreground" : "text-foreground"}>
            <span aria-hidden="true">{i + 1}. {s.done ? "✓ " : ""}</span><span className="sr-only">{s.done ? t("telefoniaPhone.setup.done") : t("telefoniaPhone.setup.todo")}: </span>
            {t(`telefoniaPhone.setup.${s.id}` as never)}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2"><Button size="sm" onClick={onSettings}>{t("telefoniaPhone.setup.goSettings")}</Button><Button size="sm" variant="outline" asChild><a href="/admin/atencion-comercial/mis-numeros">{t("telefoniaPhone.setup.goNumbers")}</a></Button></div>
    </Section>
  );
}

export function DeskHome({ go, onSettings }: { go: (tab: "history" | "pending") => void; onSettings: () => void }) {
  const { t } = useI18n();
  const when = useWhen();
  const q = trpc.zadarma.deskOverview.useQuery(undefined, { retry: false, refetchInterval: 30_000 });
  const setup = trpc.zadarma.deskSetup.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  if (q.isLoading) return <PanelLoading />;
  if (q.isError || !q.data) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const c = o.counts;
  // Una empresa sin configurar ve primero los primeros pasos; una ya operativa solo conserva el recordatorio al final (sin empujar el trabajo).
  // «Primero» solo si aún no hay número conectado: los demás pasos reflejan lo guardado en Elephant, que puede vivir en el proveedor.
  const needsSetup = !!setup.data && !setup.data.steps[0]?.done;
  return (
    <div className="space-y-4">
      {needsSetup && <DeskSetup onSettings={onSettings} />}
      <PhoneDialer recent={Array.from(new Set((o.recent as DeskCall[]).map((r) => otherParty(r)).filter((n) => n !== "—"))).slice(0, 5)} />
      <Section icon={<Clock />} title={t("telefoniaPhone.home.title")}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label={t("telefoniaPhone.home.received")} value={c.received} />
          <Stat label={t("telefoniaPhone.home.made")} value={c.made} />
          <Stat label={t("telefoniaPhone.home.missed")} value={c.missed} tone="danger" onClick={() => go("pending")} />
          <Stat label={t("telefoniaPhone.home.answered")} value={c.answered} />
          <Stat label={t("telefoniaPhone.home.answeredByAi")} value={c.answeredByAi} />
          <Stat label={t("telefoniaPhone.home.pending")} value={c.pendingCallbacks} tone="danger" onClick={() => go("pending")} />
        </div>
      </Section>
      <Section icon={<PhoneIncoming />} title={t("telefoniaPhone.home.recent")}>
        {o.sync.state !== "ok" && !o.recent.length ? <SyncEmpty sync={o.sync} /> : !o.recent.length ? <p className="text-sm text-muted-foreground">{t("telefoniaPhone.home.recentEmpty")}</p> : (
          <ul className="divide-y">
            {(o.recent as DeskCall[]).map((r) => (
              <li key={r.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <DirIcon d={r.direction} />
                <span className="font-medium">{otherParty(r)}</span>
                <span className="text-muted-foreground">{when(r.startedAt)}</span>
                <ResultBadge c={r} />
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => go("history")}>{t("telefoniaPhone.home.seeAll")}</Button></div>
      </Section>
      {!needsSetup && <DeskSetup onSettings={onSettings} />}
    </div>
  );
}

/** Acciones de CRM de una llamada: ficha, alta (sin duplicar), WhatsApp Business y responsable del seguimiento. Reutiliza el CRM. */
/**
 * «Enviar WhatsApp» contextual. Con WhatsApp AI contratado abre la bandeja de WhatsApp Business de esta empresa con el número preparado
 * (NO envía nada ni crea otra bandeja; la ventana de atención, las plantillas y los permisos los resuelve esa pantalla). Sin contratar,
 * solo los administradores ven una recomendación discreta; el resto de empleados no ve nada de contratación.
 */
function WhatsAppAction({ phone, role }: { phone: string; role?: string }) {
  const { t } = useI18n();
  const sub = usePanelSubscription();
  if (sub.mode === "loading") return null;
  if (sub.can("whatsapp-ai")) {
    return <Button size="sm" variant="ghost" asChild><Link href={`/admin/atencion-comercial/whatsapp-business?phone=${encodeURIComponent(phone)}&from=voice`}>{t("telefoniaPhone.contact.whatsapp")}</Link></Button>;
  }
  if (role !== "admin") return null;
  return (
    <span className="text-xs text-muted-foreground">
      {t("telefoniaPhone.contact.waOffer")}{" "}
      <Link href="/admin/ampliar/connect-whatsapp-ai" className="underline">{t("telefoniaPhone.contact.waDiscover")}</Link>
    </span>
  );
}

function ContactActions({ c }: { c: DeskCall }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const number = otherParty(c);
  const m = trpc.zadarma.deskContactMatches.useQuery({ phone: number }, { enabled: number !== "—", retry: false, refetchOnWindowFocus: false });
  const me = trpc.auth.me.useQuery(undefined, { retry: false });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const create = trpc.crm.clients.create.useMutation({
    onSuccess: () => { toast.success(t("telefoniaPhone.contact.created")); setOpen(false); void utils.zadarma.deskContactMatches.invalidate(); void utils.zadarma.deskHistory.invalidate(); },
    onError: (e) => toastError(e),
  });
  const assign = trpc.zadarma.deskUpdateFollowup.useMutation({ onSuccess: () => { toast.success(t("telefoniaPhone.contact.assigned")); void utils.zadarma.deskPending.invalidate(); void utils.zadarma.deskHistory.invalidate(); }, onError: (e) => toastError(e) });
  if (!m.data) return null;
  const one = m.data.state === "one" ? m.data.matches[0] : null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {one && <Button size="sm" variant="outline" asChild><Link href={one.path}>{t("telefoniaPhone.contact.open")}: {one.name}</Link></Button>}
        {m.data.state === "ambiguous" && <span className="text-xs text-warning">{t("telefoniaPhone.contact.ambiguous")}</span>}
        {m.data.state === "none" && !open && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>{t("telefoniaPhone.contact.create")}</Button>}
        {m.data.normalized && <WhatsAppAction phone={m.data.normalized} role={(me.data as { role?: string } | undefined)?.role} />}
        {me.data && <Button size="sm" variant="ghost" disabled={assign.isPending} onClick={() => assign.mutate({ callKey: c.key, assignedTo: me.data!.id })}>{t("telefoniaPhone.contact.followup")}: {t("telefoniaPhone.contact.me")}</Button>}
      </div>
      {open && m.data.state === "none" && (
        <div className="space-y-2 rounded-lg border bg-card p-3">
          <p className="text-xs text-muted-foreground">{t("telefoniaPhone.contact.createHelp")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-muted-foreground">{t("telefoniaPhone.contact.name")}<Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></label>
            <label className="text-xs text-muted-foreground">{t("telefoniaPhone.contact.email")}<Input type="email" value={email} maxLength={200} onChange={(e) => setEmail(e.target.value)} /></label>
          </div>
          <Button size="sm" disabled={!name.trim() || !/^\S+@\S+\.\S+$/.test(email) || create.isPending} onClick={() => create.mutate({ name: name.trim(), email: email.trim(), phone: m.data!.normalized || number })}>{t("telefoniaPhone.contact.save")}</Button>
        </div>
      )}
    </div>
  );
}

/**
 * Estado del esquema de la empresa para la centralita. `notReady` solo es true si se COMPROBÓ y falta algo; si la comprobación no
 * pudo hacerse, no se bloquea nada (el error real, si existe, lo muestra cada consulta). Sirve para no lanzar consultas
 * incompatibles y para dar un mensaje claro en lugar de «algo no ha ido bien».
 */
export function usePhoneSchemaGate() {
  const q = trpc.zadarma.phoneSchema.useQuery(undefined, { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 });
  return { notReady: q.data?.checked === true && q.data.ready === false, missing: q.data?.missing ?? [], recheck: () => void q.refetch(), checking: q.isFetching, loading: q.isLoading };
}

export function PhoneSchemaPending({ missing, onRecheck, checking }: { missing: Array<{ migration: string; what: string[] }>; onRecheck: () => void; checking: boolean }) {
  const { t } = useI18n();
  return (
    <Section icon={<Clock />} title={t("telefoniaPhone.schema.title")} help={t("telefoniaPhone.schema.body")}>
      <p className="text-sm text-muted-foreground">{t("telefoniaPhone.schema.others")}</p>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">{t("telefoniaPhone.schema.details")}</summary>
        <ul className="mt-1 list-disc pl-5">{missing.map((m) => <li key={m.migration}>{m.migration}: {m.what.join(", ")}</li>)}</ul>
      </details>
      <div><Button variant="outline" disabled={checking} onClick={onRecheck}>{t("telefoniaPhone.schema.recheck")}</Button></div>
    </Section>
  );
}

/** Resumen de la conversación con Reception AI (Voice), solo para llamadas atendidas por IA. Sin vínculo firme se dice con claridad. */
function AiComplement({ c }: { c: DeskCall }) {
  const { t } = useI18n();
  const q = trpc.zadarma.deskAiComplement.useQuery({ callKey: c.key }, { retry: false, enabled: c.result === "ai" || c.followup?.reason === "ai" });
  if (c.result !== "ai" && c.followup?.reason !== "ai") return null;
  if (q.isLoading) return null;
  const r = q.data;
  if (!r) return null;
  if (r.linkState !== "linked") return <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">{t("telefoniaPhone.elea.aiPending")}</p>;
  return (
    <div className="space-y-1 rounded-md border bg-background p-2">
      <h4 className="font-medium">{t("telefoniaPhone.elea.aiSummary")}</h4>
      {r.inferred ? <p className="text-xs text-muted-foreground">{t("telefoniaPhone.elea.aiInferredNote")}</p> : null}
      {r.failed ? <p className="text-xs text-warning">{t("telefoniaPhone.elea.aiFailed")}</p> : null}
      {r.transferred ? <p className="text-xs text-muted-foreground">{t("telefoniaPhone.elea.aiTransferredNote")}</p> : null}
      {r.summary ? <p>{r.summary}</p> : <p className="text-muted-foreground">{t("telefoniaPhone.elea.aiNoSummary")}</p>}
      {r.reason ? <p className="text-xs text-muted-foreground">{t("telefoniaPhone.elea.aiReason")}: {r.reason}</p> : null}
      {r.needsCallback ? <p className="text-xs text-warning">{t("telefoniaPhone.elea.aiCallback")}</p> : null}
    </div>
  );
}

function CallDetail({ c }: { c: DeskCall }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const notes = trpc.zadarma.deskNotes.useQuery({ callKey: c.key }, { retry: false });
  const [body, setBody] = useState("");
  const add = trpc.zadarma.deskAddNote.useMutation({
    onSuccess: () => { setBody(""); toast.success(t("telefoniaPhone.history.noteSaved")); void utils.zadarma.deskNotes.invalidate({ callKey: c.key }); void utils.zadarma.deskHistory.invalidate(); },
    onError: (e) => toastError(e),
  });
  const when = useWhen();
  return (
    <div className="space-y-2 rounded-lg bg-muted/30 p-3 text-sm">
      <p className="text-muted-foreground">{attendanceText(t, c.attendance)} <span className="text-xs">· {t("telefoniaPhone.history.att.evidence")}: {t(c.attendance.confirmation === "vapi_inferred" ? "telefoniaPhone.history.att.byInferred" : c.attendance.confirmation === "vapi_linked" ? "telefoniaPhone.history.att.byVapi" : c.attendance.confirmation === "extension_only" ? "telefoniaPhone.history.att.byExtension" : c.attendance.confirmation === "provider" ? "telefoniaPhone.history.att.byProvider" : "telefoniaPhone.history.att.insufficient")}</span></p>
      {c.extensions.length > 0 && <p className="text-muted-foreground">{t("telefoniaPhone.history.ringedExtensions", { list: c.extensions.join(", ") })}</p>}
      <AiComplement c={c} />
      <ContactActions c={c} />
      {c.followup && c.followup.attempts > 0 && <p className="text-muted-foreground">{t("telefoniaPhone.history.attempts", { n: c.followup.attempts })}</p>}
      <h4 className="font-medium">{t("telefoniaPhone.history.notes")}</h4>
      {notes.data?.length ? <ul className="space-y-1">{notes.data.map((n) => <li key={n.id}><span className="text-xs text-muted-foreground">{when(n.createdAt)} · </span>{n.body}</li>)}</ul> : <p className="text-muted-foreground">{t("telefoniaPhone.history.noNotes")}</p>}
      <div className="flex gap-2">
        <Input value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} placeholder={t("telefoniaPhone.history.notePlaceholder")} aria-label={t("telefoniaPhone.history.noteAdd")} />
        <Button size="sm" disabled={!body.trim() || add.isPending} onClick={() => add.mutate({ callKey: c.key, body })}>{t("telefoniaPhone.history.noteAdd")}</Button>
      </div>
    </div>
  );
}

export function DeskHistory() {
  const { t, format } = useI18n();
  const when = useWhen();
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [direction, setDirection] = useState("");
  const [result, setResult] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const input = {
    since: since ? new Date(`${since}T00:00:00`).toISOString() : undefined,
    until: until ? new Date(`${until}T23:59:59`).toISOString() : undefined,
    direction: (direction || undefined) as "in" | "out" | "internal" | undefined,
    result: (result || undefined) as "answered" | "missed" | "ai" | "internal" | "other" | undefined,
  };
  const q = trpc.zadarma.deskHistory.useQuery(input, { retry: false });
  const rec = trpc.zadarma.recording.useMutation({ onSuccess: (r) => { if (r.links[0]) window.open(r.links[0], "_blank", "noopener"); }, onError: (e) => toastError(e) });
  void format;
  return (
    <Section icon={<PhoneMissed />} title={t("telefoniaPhone.history.title")}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="text-xs text-muted-foreground">{t("telefoniaPhone.history.from")}<Input type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
        <label className="text-xs text-muted-foreground">{t("telefoniaPhone.history.to")}<Input type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></label>
        <label className="text-xs text-muted-foreground">{t("telefoniaPhone.history.direction")}
          <select className={selectClass} value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="">{t("telefoniaPhone.history.all")}</option>
            <option value="in">{t("telefoniaPhone.history.dirIn")}</option><option value="out">{t("telefoniaPhone.history.dirOut")}</option><option value="internal">{t("telefoniaPhone.history.dirInternal")}</option>
          </select>
        </label>
        <label className="text-xs text-muted-foreground">{t("telefoniaPhone.history.result")}
          <select className={selectClass} value={result} onChange={(e) => setResult(e.target.value)}>
            <option value="">{t("telefoniaPhone.history.all")}</option>
            <option value="answered">{t("telefoniaPhone.history.resAnswered")}</option><option value="missed">{t("telefoniaPhone.history.resMissed")}</option><option value="ai">{t("telefoniaPhone.history.resAi")}</option><option value="internal">{t("telefoniaPhone.history.resInternal")}</option>
          </select>
        </label>
      </div>
      {q.isLoading ? <PanelLoading /> : q.isError || !q.data ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data.rows.length ? <SyncEmpty sync={q.data.sync} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1.5">{t("telefoniaPhone.history.colWhen")}</th><th>{t("telefoniaPhone.history.colWho")}</th><th>{t("telefoniaPhone.history.colResult")}</th><th>{t("telefoniaPhone.history.colDuration")}</th><th>{t("telefoniaPhone.history.colAttended")}</th><th>{t("telefoniaPhone.history.colFollowup")}</th><th /></tr></thead>
            <tbody>
              {(q.data.rows as DeskCall[]).map((c) => (
                <Fragment key={c.key}>
                  <tr className="border-b align-top">
                    <td className="py-1.5">{when(c.startedAt)}</td>
                    <td><span className="inline-flex items-center gap-1.5 whitespace-nowrap"><DirIcon d={c.direction} />{otherParty(c)}</span>{c.contactRef ? <span className="ml-1 text-xs text-muted-foreground">· {t("telefoniaPhone.history.contact")}</span> : null}</td>
                    <td><ResultBadge c={c} /></td>
                    <td>{c.durationSeconds ? `${c.durationSeconds} s` : "—"}</td>
                    <td className="text-xs">{attendanceText(t, c.attendance)}</td>
                    <td>{c.followup ? <StatusBadge tone={c.followup.state === "pending" ? "warning" : "success"}>{c.followup.state === "pending" ? t("telefoniaPhone.home.pending") : t("telefoniaPhone.pending.resolvedBy")}</StatusBadge> : "—"}</td>
                    <td className="whitespace-nowrap text-right">
                      {c.hasRecording && <Button size="sm" variant="outline" className="mr-1" disabled={rec.isPending} onClick={() => rec.mutate({ callKey: c.key })}>{t("telefoniaPhone.history.recording")}</Button>}
                      <Button size="sm" variant="ghost" aria-expanded={open === c.key} onClick={() => setOpen(open === c.key ? null : c.key)}>{t("telefoniaPhone.history.details")}{c.noteCount ? ` (${c.noteCount})` : ""}</Button>
                    </td>
                  </tr>
                  {open === c.key && <tr><td colSpan={7} className="pb-3"><CallDetail c={c} /></td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

/** Llamadas que la IA no llegó a atender y que la centralita no puede convertir en pendiente. */
function AiUnattended() {
  const { t } = useI18n();
  const when = useWhen();
  const q = trpc.zadarma.deskAiUnattended.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const done = trpc.zadarma.deskAiUnattendedDone.useMutation({ onSuccess: () => { void q.refetch(); }, onError: (e) => toastError(e) });
  if (q.data === null) return <p role="alert" className="text-sm text-warning">{t("telefoniaPhone.pending.aiUnavailable")}</p>;
  if (!q.data?.length) return null;
  return (
    <Section icon={<Sparkles />} title={t("telefoniaPhone.pending.aiTitle", { n: q.data.length })} help={t("telefoniaPhone.pending.aiHelp")}>
      <ul className="divide-y">
        {q.data.map((c) => (
          <li key={c.vapiCallId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="font-medium">{c.phoneNumber ?? t("telefoniaPhone.pending.aiNoNumber")}</div>
              <div className="text-xs text-muted-foreground">{when(c.startedAt)} · {c.durationSeconds ?? 0} s{c.summary ? ` · ${c.summary}` : ""}</div>
            </div>
            <Button size="sm" disabled={done.isPending} onClick={() => done.mutate({ vapiCallId: c.vapiCallId })}>{t("telefoniaPhone.pending.aiDone")}</Button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function DeskPending() {
  const { t } = useI18n();
  const when = useWhen();
  const utils = trpc.useUtils();
  const [state, setState] = useState<"pending" | "resolved">("pending");
  const q = trpc.zadarma.deskPending.useQuery({ state }, { retry: false });
  const upd = trpc.zadarma.deskUpdateFollowup.useMutation({
    onSuccess: (_r, v) => { toast.success(v.attempt ? t("telefoniaPhone.pending.attemptSaved") : t("telefoniaPhone.pending.resolvedBy")); void utils.zadarma.deskPending.invalidate(); void utils.zadarma.deskOverview.invalidate(); void utils.zadarma.deskHistory.invalidate(); },
    onError: (e) => toastError(e),
  });
  const reason = (r?: string) => (r === "callback" ? t("telefoniaPhone.pending.reasonCallback") : r === "ai" ? t("telefoniaPhone.pending.reasonAi") : r === "manual" ? t("telefoniaPhone.pending.reasonManual") : t("telefoniaPhone.pending.reasonMissed"));
  return (
    <div className="space-y-4">
    <AiUnattended />
    <Section icon={<CheckCircle2 />} title={t("telefoniaPhone.pending.title")} help={t("telefoniaPhone.pending.help")}>
      <div><Button variant="outline" size="sm" onClick={() => setState(state === "pending" ? "resolved" : "pending")}>{state === "pending" ? t("telefoniaPhone.pending.showResolved") : t("telefoniaPhone.pending.showPending")}</Button></div>
      {q.isLoading ? <PanelLoading /> : q.isError || !q.data ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data.length ? <PanelEmpty title={state === "pending" ? t("telefoniaPhone.pending.empty") : t("telefoniaPhone.pending.emptyResolved")} /> : (
        <ul className="divide-y">
          {(q.data as DeskCall[]).map((c) => (
            <li key={c.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 text-sm">
              <DirIcon d={c.direction} />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{otherParty(c)}</div>
                <div className="text-xs text-muted-foreground">{reason(c.followup?.reason)} · {t("telefoniaPhone.pending.waitingSince", { when: when(c.startedAt) })}{c.followup?.attempts ? ` · ${t("telefoniaPhone.history.attempts", { n: c.followup.attempts })}` : ""}{c.followup?.autoResolved ? ` · ${t("telefoniaPhone.pending.autoResolved")}` : ""}</div>
              </div>
              {state === "pending" ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={upd.isPending} onClick={() => upd.mutate({ callKey: c.key, attempt: true })}>{t("telefoniaPhone.pending.attempted")}</Button>
                  <Button size="sm" disabled={upd.isPending} onClick={() => upd.mutate({ callKey: c.key, state: "resolved" })}>{t("telefoniaPhone.pending.resolve")}</Button>
                </div>
              ) : <Button size="sm" variant="outline" disabled={upd.isPending} onClick={() => upd.mutate({ callKey: c.key, state: "pending" })}><RotateCcw className="mr-1 h-3.5 w-3.5" />{t("telefoniaPhone.pending.reopen")}</Button>}
            </li>
          ))}
        </ul>
      )}
    </Section>
    </div>
  );
}

export function DeskTeam({ onManage }: { onManage: () => void }) {
  const { t } = useI18n();
  const q = trpc.zadarma.deskTeam.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  return (
    <Section icon={<Users />} title={t("telefoniaPhone.team.title")} help={t("telefoniaPhone.team.help")}>
      {q.isLoading ? <PanelLoading /> : q.isError || !q.data ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data.extensions.length ? <PanelEmpty title={t("telefoniaPhone.team.empty")} description={t("telefoniaPhone.team.emptyAdmin")} /> : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {q.data.extensions.map((e) => (
            <li key={e.number} className="rounded-lg border bg-card p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{e.name || t("telefoniaPhone.team.extension", { n: e.number })}</span>
                <span className="text-muted-foreground">{e.name ? `· ${e.number}` : ""}</span>
                {e.mine && <StatusBadge tone="success">{t("telefoniaPhone.team.mine")}</StatusBadge>}
                {e.isGeneral && <StatusBadge tone="neutral">{t("telefoniaPhone.team.general")}</StatusBadge>}
                {e.kind === "ai" && <StatusBadge tone="info" icon={<Sparkles />}>{t("telefoniaPhone.team.elea")}</StatusBadge>}
              </div>
              <p className="mt-1 text-muted-foreground">{e.kind === "ai" ? "Elea" : e.people.length ? e.people.map((p) => p.name).join(", ") : t("telefoniaPhone.team.unassigned")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("telefoniaPhone.team.ringedToday", { n: e.ringedToday })} · {t("telefoniaPhone.team.answeredToday", { n: e.answeredToday })} · {t("telefoniaPhone.team.presence")}</p>
            </li>
          ))}
        </ul>
      )}
      <div><Button variant="outline" size="sm" onClick={onManage}>{t("telefoniaPhone.team.manage")}</Button></div>
    </Section>
  );
}

/** Estado real de Elea (lo informa Voice) y sus llamadas atendidas (las guarda Phone). No mezcla «configurada», «probada» y «atendiendo al público». */
export function DeskElea() {
  const { t } = useI18n();
  const when = useWhen();
  const st = trpc.voiceSetup.eleaPhoneStatus.useQuery(undefined, { retry: false });
  const h = trpc.zadarma.deskHistory.useQuery({ result: "ai" }, { retry: false });
  const pend = trpc.zadarma.deskPending.useQuery({ state: "pending" }, { retry: false });
  const s = st.data as { ready?: boolean; provisioned?: boolean; enabled?: boolean; ringSeconds?: number; error?: string | null } | undefined;
  const aiPending = ((pend.data as DeskCall[] | undefined) ?? []).filter((c) => c.followup?.reason === "ai").length;
  const line = (ok: boolean, yes: string, no: string) => <li className={ok ? "text-foreground" : "text-muted-foreground"}><span className="sr-only">{ok ? "✓ " : "✗ "}</span><span aria-hidden="true">{ok ? "✓ " : "· "}</span>{ok ? yes : no}</li>;
  return (
    <div className="space-y-4">
      <Section icon={<Sparkles />} title={t("telefoniaPhone.elea.title")} help={t("telefoniaPhone.elea.help")}>
        {st.isLoading ? <PanelLoading /> : st.isError || !s ? (
          <div className="space-y-2 rounded-lg border bg-muted/30 p-4">
            <p className="text-sm font-medium">{t("telefoniaPhone.elea.offerTitle")}</p>
            <p className="text-sm text-muted-foreground">{t("telefoniaPhone.elea.offerBody")}</p>
            <Button asChild variant="outline"><Link href="/admin/ampliar/connect-reception-ai">{t("telefoniaPhone.elea.offerButton")}</Link></Button>
          </div>
        ) : (
          <>
            <ul className="space-y-1 text-sm">
              {line(!!s.ready, t("telefoniaPhone.elea.ready"), t("telefoniaPhone.elea.notReady"))}
              {line(!!s.provisioned, t("telefoniaPhone.elea.provisioned"), t("telefoniaPhone.elea.notProvisioned"))}
              {line(!!s.enabled, t("telefoniaPhone.elea.enabled"), t("telefoniaPhone.elea.disabled"))}
            </ul>
            {s.ringSeconds ? <p className="text-sm text-muted-foreground">{t("telefoniaPhone.elea.ring", { n: s.ringSeconds })}</p> : null}
            {s.error ? <p className="text-sm text-warning">{t("telefoniaPhone.elea.error", { msg: s.error })}</p> : null}
            <p className="text-xs text-muted-foreground">{t("telefoniaPhone.elea.publicUnverified")}</p>
            {!s.ready && <Button asChild variant="outline"><Link href="/admin/ampliar/connect-reception-ai">{t("telefoniaPhone.elea.completeButton")}</Link></Button>}
          </>
        )}
      </Section>
      <Section icon={<PhoneIncoming />} title={t("telefoniaPhone.elea.handled")}>
        {aiPending > 0 && <p className="text-sm text-warning">{t("telefoniaPhone.elea.needsHuman")}: {aiPending}</p>}
        {h.isLoading ? <PanelLoading /> : !h.data?.rows.length ? <p className="text-sm text-muted-foreground">{t("telefoniaPhone.elea.handledEmpty")}</p> : (
          <ul className="divide-y">{(h.data.rows as DeskCall[]).map((c) => <li key={c.key} className="flex flex-wrap items-center gap-3 py-2 text-sm"><span className="font-medium">{otherParty(c)}</span><span className="text-muted-foreground">{when(c.startedAt)}</span><span>{c.durationSeconds ? `${c.durationSeconds} s` : "—"}</span></li>)}</ul>
        )}
      </Section>
    </div>
  );
}

/** Reparto efectivo leído del proveedor y diferencias con el previsto. Solo lectura: no hay botón de aplicar. */
export function DeskRouting() {
  const { t } = useI18n();
  const [asked, setAsked] = useState(false);
  const q = trpc.zadarma.routingEffective.useQuery(undefined, { enabled: asked, retry: false, refetchOnWindowFocus: false });
  const tone = (s: string) => (s === "same" ? "success" : s === "different" ? "warning" : "neutral") as "success" | "warning" | "neutral";
  const label = (s: string) => (s === "same" ? t("telefoniaPhone.routing.same") : s === "different" ? t("telefoniaPhone.routing.different") : t("telefoniaPhone.routing.unknown"));
  const field = (f: string) => (f === "first" ? t("telefoniaPhone.routing.first") : f === "second" ? t("telefoniaPhone.routing.second") : t("telefoniaPhone.routing.secondDelay"));
  return (
    <Section icon={<Clock />} title={t("telefoniaPhone.routing.title")} help={t("telefoniaPhone.routing.help")}>
      <div><Button variant="outline" disabled={q.isFetching} onClick={() => (asked ? void q.refetch() : setAsked(true))}>{t("telefoniaPhone.routing.check")}</Button></div>
      {asked && (q.isLoading ? <PanelLoading /> : q.isError || !q.data ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="space-y-3 text-sm">
          <div className="flex flex-wrap gap-2"><StatusBadge tone="info">{t("telefoniaPhone.routing.source")}</StatusBadge><StatusBadge tone="neutral">{t("telefoniaPhone.routing.notApplied")}</StatusBadge></div>
          {!q.data.menus.length ? <p className="text-muted-foreground">{t("telefoniaPhone.routing.noMenus")}</p> : q.data.menus.map((m) => (
            <ul key={m.id} className="rounded-lg border p-2">{m.scenarios.map((s) => <li key={s.id}>{t("telefoniaPhone.routing.scenario", { id: s.id, title: s.title ? ` · ${s.title}` : "" })}: {s.first.join(", ") || "—"}{s.second.length ? ` → ${s.second.join(", ")} (${s.secondDelay ?? "?"} s)` : ""}</li>)}</ul>
          ))}
          <h4 className="font-medium">{t("telefoniaPhone.routing.target")}</h4>
          <table className="w-full text-left"><thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1"> </th><th>{t("telefoniaPhone.routing.colNow")}</th><th>{t("telefoniaPhone.routing.colTarget")}</th><th /></tr></thead>
            <tbody>{q.data.diff.rows.map((r) => <tr key={r.field} className="border-b"><td className="py-1.5">{field(r.field)}</td><td>{r.current ?? "—"}</td><td>{r.target}</td><td><StatusBadge tone={tone(r.status)}>{label(r.status)}</StatusBadge></td></tr>)}</tbody></table>
          <p className="text-xs text-muted-foreground">{t("telefoniaPhone.routing.notVerifiable")}</p>
        </div>
      ))}
    </Section>
  );
}

/** Capacidades del proveedor: qué hay y, de lo que no, la limitación exacta y la referencia que falta. Sin botones ficticios. */
export function DeskCapabilities() {
  const { t } = useI18n();
  const q = trpc.zadarma.deskOverview.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  if (!q.data) return q.isLoading ? <PanelLoading /> : <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const caps = q.data.capabilities as Record<string, "yes" | "unverified" | "no">;
  const limits = q.data.capabilityLimits as Record<string, { missing: string }>;
  const order = ["webPhone", "receiveEvents", "callHistory", "extensionsRead", "routingRead", "recordingLink", "mute", "hangup", "hold", "dtmf", "transferBlind", "transferAttended", "clickToCall", "routingWrite", "presence"];
  return (
    <Section icon={<CheckCircle2 />} title={t("telefoniaPhone.limits.title")} help={t("telefoniaPhone.limits.help")}>
      <ul className="divide-y text-sm">
        {order.map((op) => (
          <li key={op} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2">
            <span className="min-w-0 flex-1 font-medium">{t(`telefoniaPhone.limits.${op}` as never)}</span>
            <StatusBadge tone={caps[op] === "yes" ? "success" : caps[op] === "unverified" ? "warning" : "neutral"}>{t(`telefoniaPhone.limits.${caps[op] ?? "no"}` as never)}</StatusBadge>
            {caps[op] !== "yes" && limits[op] && <p className="basis-full text-xs text-muted-foreground">{t("telefoniaPhone.limits.missing", { text: limits[op].missing })}</p>}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t("telefoniaPhone.limits.notifications")}</p>
      <p className="text-xs text-muted-foreground">{t("telefoniaPhone.limits.simultaneous")}</p>
    </Section>
  );
}

type FallbackRule = { action: "voicemail" | "extension" | "hangup" | "elea"; destination: string | null };
type Draft = {
  mainNumber: string | null;
  first: { extensions: string[]; ringSeconds: number; simultaneous: boolean };
  elea: { enabled: boolean; extension: string | null; ifFails: FallbackRule };
  schedule: { days: number[]; from: string; to: string };
  holidays: string[]; offHours: FallbackRule; busy: FallbackRule; noAnswer: FallbackRule;
};
const BLANK: Draft = {
  mainNumber: null, first: { extensions: [], ringSeconds: 20, simultaneous: true }, elea: { enabled: false, extension: null, ifFails: { action: "voicemail", destination: null } },
  schedule: { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" }, holidays: [], offHours: { action: "voicemail", destination: null }, busy: { action: "voicemail", destination: null }, noAnswer: { action: "voicemail", destination: null },
};

function RuleSelect({ label, rule, onChange, exts, allowElea }: { label: string; rule: FallbackRule; onChange: (r: FallbackRule) => void; exts: string[]; allowElea: boolean }) {
  const { t } = useI18n();
  const actions: FallbackRule["action"][] = ["voicemail", "hangup", "extension", ...(allowElea ? (["elea"] as const) : [])];
  return (
    <div className="space-y-1 text-sm">
      <label className="block text-xs text-muted-foreground">{label}
        <select className={selectClass} value={rule.action} onChange={(e) => onChange({ action: e.target.value as FallbackRule["action"], destination: e.target.value === "extension" ? rule.destination : null })}>
          {actions.map((a) => <option key={a} value={a}>{t(`telefoniaPhone.editor.action_${a}` as never)}</option>)}
        </select>
      </label>
      {rule.action === "extension" && (
        <select className={selectClass} aria-label={t("telefoniaPhone.editor.destination")} value={rule.destination ?? ""} onChange={(e) => onChange({ ...rule, destination: e.target.value || null })}>
          <option value="">—</option>{exts.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      )}
    </div>
  );
}

/** Editor del reparto previsto: borrador interno, validación, comparación y aplicación solo cuando todo es verificable. */
/** ¿El horario de atención de la recepcionista (si lo hay) cubre otros días u horas que el borrador de la centralita? */
export function hoursDiffer(schedule: { days: number[]; from: string; to: string }, human: ReadonlyArray<{ day: number; from: string; to: string }>): boolean {
  if (!human.length) return false;
  return human.some((r) => !schedule.days.includes(r.day) || r.from < schedule.from || r.to > schedule.to) || schedule.days.some((day) => !human.some((r) => r.day === day));
}

export function DeskRoutingEditor() {
  const { t } = useI18n();
  const team = trpc.zadarma.deskTeam.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const saved = trpc.zadarma.routingDraft.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [d, setD] = useState<Draft>(BLANK);
  const [loaded, setLoaded] = useState(false);
  const [holiday, setHoliday] = useState("");
  if (saved.data && !loaded) { setD({ ...BLANK, ...(saved.data as Draft) }); setLoaded(true); }
  const exts = (team.data?.extensions ?? []).map((e) => e.number);
  const humans = (team.data?.extensions ?? []).filter((e) => e.kind === "human").map((e) => e.number);
  const [preview, setPreview] = useState<{ problems: Array<{ field: string; code: string }>; plan: Array<{ kind: string; status: string; reason: string | null }>; currentSource: string; canApply: boolean } | null>(null);
  const done = () => setPreview(null);
  const save = trpc.zadarma.routingSaveDraft.useMutation({ onSuccess: () => toast.success(t("telefoniaPhone.editor.saved")), onError: (e) => toastError(e) });
  const prev = trpc.zadarma.routingPreview.useMutation({ onSuccess: (r) => setPreview(r), onError: (e) => toastError(e) });
  const apply = trpc.zadarma.routingApply.useMutation({ onSuccess: () => { toast.success(t("telefoniaPhone.editor.applied")); done(); }, onError: (e) => toastError(e) });
  const set = (p: Partial<Draft>) => { setD((x) => ({ ...x, ...p })); done(); };
  const dayNames = t("telefoniaPhone.editor.dayNames").split(",");
  // Cada canal tiene su horario: aquí solo se avisa si el de atención de la recepcionista no coincide con este borrador.
  const reception = trpc.receptionAi.overview.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const differs = hoursDiffer(d.schedule, reception.data?.settings.enabled ? reception.data.settings.humanHours : []);
  return (
    <Section icon={<Clock />} title={t("telefoniaPhone.editor.title")} help={t("telefoniaPhone.editor.help")}>
      <div className="grid gap-4 md:grid-cols-2">
        <fieldset className="space-y-2 text-sm"><legend className="text-xs font-medium text-muted-foreground">{t("telefoniaPhone.editor.first")}</legend>
          <div className="flex flex-wrap gap-3">{humans.map((n) => <label key={n} className="flex items-center gap-1"><input type="checkbox" checked={d.first.extensions.includes(n)} onChange={(e) => set({ first: { ...d.first, extensions: e.target.checked ? [...d.first.extensions, n] : d.first.extensions.filter((x) => x !== n) } })} />{n}</label>)}</div>
          <label className="flex items-center gap-1"><input type="checkbox" checked={d.first.simultaneous} onChange={(e) => set({ first: { ...d.first, simultaneous: e.target.checked } })} />{t("telefoniaPhone.editor.simultaneous")}</label>
          <label className="block text-xs text-muted-foreground">{t("telefoniaPhone.editor.ring")}
            <select className={selectClass} value={d.first.ringSeconds} onChange={(e) => set({ first: { ...d.first, ringSeconds: Number(e.target.value) } })}>{[10, 15, 20, 25, 30, 45, 60].map((s) => <option key={s} value={s}>{s} s</option>)}</select></label>
        </fieldset>
        <fieldset className="space-y-2 text-sm"><legend className="text-xs font-medium text-muted-foreground">Elea</legend>
          <label className="flex items-center gap-1"><input type="checkbox" checked={d.elea.enabled} onChange={(e) => set({ elea: { ...d.elea, enabled: e.target.checked } })} />{t("telefoniaPhone.editor.elea")}</label>
          {d.elea.enabled && (<>
            <label className="block text-xs text-muted-foreground">{t("telefoniaPhone.editor.eleaExt")}
              <select className={selectClass} value={d.elea.extension ?? ""} onChange={(e) => set({ elea: { ...d.elea, extension: e.target.value || null } })}><option value="">—</option>{exts.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <RuleSelect label={t("telefoniaPhone.editor.eleaFails")} rule={d.elea.ifFails} exts={exts} allowElea={false} onChange={(r) => set({ elea: { ...d.elea, ifFails: r } })} />
          </>)}
        </fieldset>
        <fieldset className="space-y-2 text-sm"><legend className="text-xs font-medium text-muted-foreground">{t("telefoniaPhone.editor.schedule")}</legend>
          <div className="flex flex-wrap gap-2">{dayNames.map((nm, i) => <label key={i} className="flex items-center gap-1"><input type="checkbox" checked={d.schedule.days.includes(i)} onChange={(e) => set({ schedule: { ...d.schedule, days: e.target.checked ? [...d.schedule.days, i].sort() : d.schedule.days.filter((x) => x !== i) } })} />{nm}</label>)}</div>
          <div className="flex gap-2"><label className="text-xs text-muted-foreground">{t("telefoniaPhone.editor.from")}<Input type="time" value={d.schedule.from} onChange={(e) => set({ schedule: { ...d.schedule, from: e.target.value } })} /></label><label className="text-xs text-muted-foreground">{t("telefoniaPhone.editor.to")}<Input type="time" value={d.schedule.to} onChange={(e) => set({ schedule: { ...d.schedule, to: e.target.value } })} /></label></div>
          <p className="text-xs text-muted-foreground">{t("telefoniaPhone.editor.scheduleScope")}</p>
          {differs && <p className="text-xs text-warning" data-testid="schedule-differs">{t("telefoniaPhone.editor.scheduleDiffers")}</p>}
        </fieldset>
        <fieldset className="space-y-2 text-sm"><legend className="text-xs font-medium text-muted-foreground">{t("telefoniaPhone.editor.holidays")}</legend>
          <div className="flex flex-wrap gap-1">{d.holidays.map((h) => <button key={h} type="button" className="rounded-full border px-2 py-0.5 text-xs" aria-label={`${h} ×`} onClick={() => set({ holidays: d.holidays.filter((x) => x !== h) })}>{h} ×</button>)}</div>
          <div className="flex gap-2"><Input type="date" value={holiday} onChange={(e) => setHoliday(e.target.value)} aria-label={t("telefoniaPhone.editor.holidayAdd")} /><Button size="sm" variant="outline" disabled={!holiday || d.holidays.includes(holiday)} onClick={() => { set({ holidays: [...d.holidays, holiday].sort() }); setHoliday(""); }}>{t("telefoniaPhone.editor.holidayAdd")}</Button></div>
        </fieldset>
        <RuleSelect label={t("telefoniaPhone.editor.offHours")} rule={d.offHours} exts={exts} allowElea={d.elea.enabled} onChange={(r) => set({ offHours: r })} />
        <RuleSelect label={t("telefoniaPhone.editor.busy")} rule={d.busy} exts={exts} allowElea={d.elea.enabled} onChange={(r) => set({ busy: r })} />
        <RuleSelect label={t("telefoniaPhone.editor.noAnswer")} rule={d.noAnswer} exts={exts} allowElea={d.elea.enabled} onChange={(r) => set({ noAnswer: r })} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate(d)}>{t("telefoniaPhone.editor.save")}</Button>
        <Button variant="outline" disabled={prev.isPending} onClick={() => prev.mutate(d)}>{t("telefoniaPhone.editor.preview")}</Button>
        <Button disabled={!preview?.canApply || apply.isPending} onClick={() => apply.mutate(d)}>{t("telefoniaPhone.editor.apply")}</Button>
      </div>
      {preview && (
        <div className="space-y-2 text-sm" aria-live="polite">
          {preview.problems.length > 0 && (<div className="rounded-lg border border-destructive/40 p-2"><p className="font-medium">{t("telefoniaPhone.editor.problems")}</p><ul className="list-disc pl-5">{preview.problems.map((p, i) => <li key={i}>{p.field}: {t(`telefoniaPhone.editor.p_${p.code}` as never)}</li>)}</ul></div>)}
          <p className="text-xs text-muted-foreground">{t("telefoniaPhone.editor.comparedWith", { source: t(`telefoniaPhone.editor.src_${preview.currentSource}` as never) })}</p>
          <h4 className="font-medium">{t("telefoniaPhone.editor.changes")}</h4>
          {!preview.plan.length ? <p className="text-muted-foreground">{t("telefoniaPhone.editor.none")}</p> : (
            <ul className="space-y-1">{preview.plan.map((c) => <li key={c.kind} className="flex flex-wrap items-center gap-2"><span>{t(`telefoniaPhone.editor.kind_${c.kind}` as never)}</span><StatusBadge tone={c.status === "applicable" ? "success" : "warning"}>{c.status === "applicable" ? t("telefoniaPhone.editor.applicable") : t(`telefoniaPhone.editor.blocked_${c.reason}` as never)}</StatusBadge></li>)}</ul>
          )}
          {!preview.canApply && <p className="text-xs text-muted-foreground">{t("telefoniaPhone.editor.blockedExplain")}</p>}
        </div>
      )}
    </Section>
  );
}
