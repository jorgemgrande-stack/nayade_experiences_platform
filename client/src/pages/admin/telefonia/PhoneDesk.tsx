/**
 * Puesto de trabajo de Elephant Phone: Inicio (resumen de hoy), Historial comercial y Pendientes de devolver.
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
  followup: { state: "pending" | "resolved"; attempts: number; reason: string; autoResolved: boolean; resolvedAt: string | null } | null;
};

function ResultBadge({ c }: { c: DeskCall }) {
  const { t } = useI18n();
  if (c.state !== "ended") return <StatusBadge tone="info">{c.state === "ringing" ? t("telefoniaPhone.history.ringing") : t("telefoniaPhone.history.inProgress")}</StatusBadge>;
  if (c.result === "missed") return <StatusBadge tone="danger" icon={<PhoneMissed />}>{t("telefoniaPhone.history.resMissed")}</StatusBadge>;
  if (c.result === "ai") return <StatusBadge tone="info" icon={<Sparkles />}>{t("telefoniaPhone.history.resAi")}</StatusBadge>;
  if (c.result === "answered") return <StatusBadge tone="success">{t("telefoniaPhone.history.resAnswered")}</StatusBadge>;
  if (c.result === "internal") return <StatusBadge tone="neutral">{t("telefoniaPhone.history.resInternal")}</StatusBadge>;
  return <StatusBadge tone="neutral">{t("telefoniaPhone.history.resOther")}</StatusBadge>;
}

const otherParty = (c: DeskCall) => (c.direction === "out" ? c.to : c.from) ?? "—";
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
  if (q.isLoading) return <PanelLoading />;
  if (q.isError || !q.data) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const c = o.counts;
  return (
    <div className="space-y-4">
      <DeskSetup onSettings={onSettings} />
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
      {c.extensions.length > 0 && <p className="text-muted-foreground">{t("telefoniaPhone.history.ringedExtensions", { list: c.extensions.join(", ") })}</p>}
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
                    <td><span className="inline-flex items-center gap-1.5"><DirIcon d={c.direction} />{otherParty(c)}</span>{c.contactRef ? <span className="ml-1 text-xs text-muted-foreground">· {t("telefoniaPhone.history.contact")}</span> : null}</td>
                    <td><ResultBadge c={c} /></td>
                    <td>{c.durationSeconds ? `${c.durationSeconds} s` : "—"}</td>
                    <td>{c.answeredBy ? (c.result === "ai" ? t("telefoniaPhone.history.elea") : `${t("telefoniaPhone.history.team")} (${c.answeredBy})`) : "—"}</td>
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
        {st.isLoading ? <PanelLoading /> : st.isError || !s ? <p className="text-sm text-muted-foreground">{t("telefoniaPhone.elea.unavailable")}</p> : (
          <>
            <ul className="space-y-1 text-sm">
              {line(!!s.ready, t("telefoniaPhone.elea.ready"), t("telefoniaPhone.elea.notReady"))}
              {line(!!s.provisioned, t("telefoniaPhone.elea.provisioned"), t("telefoniaPhone.elea.notProvisioned"))}
              {line(!!s.enabled, t("telefoniaPhone.elea.enabled"), t("telefoniaPhone.elea.disabled"))}
            </ul>
            {s.ringSeconds ? <p className="text-sm text-muted-foreground">{t("telefoniaPhone.elea.ring", { n: s.ringSeconds })}</p> : null}
            {s.error ? <p className="text-sm text-warning">{t("telefoniaPhone.elea.error", { msg: s.error })}</p> : null}
            <p className="text-xs text-muted-foreground">{t("telefoniaPhone.elea.publicUnverified")}</p>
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
