/**
 * Elephant Centralita (/admin/atencion-comercial/centralita): número principal, extensiones, grupo de atención, saludo y
 * destino si nadie responde; historial de llamadas con perdidas y grabaciones; teléfono web. Lo que la API de Zadarma no
 * permite (nombres de extensión, horarios, saludo sintetizado) se dice tal cual: «solo en el panel de Zadarma».
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Loader2, PhoneCall, PhoneIncoming, PhoneMissed, PhoneOutgoing, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelEmpty, PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader, StatusBadge } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { MODULE_LABELS, MODULE_LIMITS, NUMBERS_PATH } from "@shared/zadarma";
import { PbxAuthorizationCard } from "./PbxAuthorizationCard";
import { Field, Section, SimulatedBanner, selectClass } from "./telefoniaUi";

type Cfg = {
  mainNumber: string | null;
  greeting: { text: string };
  extensions: Array<{ number: string; name: string }>;
  groups: Array<{ id: string; name: string; members: string[]; strategy: "off" | "random" | "roundrobin" | "leastrecent" | "rrmemory" | "fewestcalls"; ringSeconds: number }>;
  fallback: { type: "voicemail" | "phone" | "extension" | "hangup"; destination: string | null };
  voiceTransfer: { destination: string | null; message: string | null };
};
const STRATEGIES: Array<Cfg["groups"][number]["strategy"]> = ["off", "roundrobin", "random", "leastrecent", "fewestcalls", "rrmemory"];
const FALLBACKS: Array<Cfg["fallback"]["type"]> = ["voicemail", "phone", "extension", "hangup"];
const APPLY_TONES: Record<string, "success" | "info" | "warning" | "danger" | "neutral"> = { applied: "success", simulated: "info", panel_only: "warning", pending_validation: "warning", skipped: "neutral", error: "danger" };

/** Recorrido de una llamada entrante según lo que hay en pantalla (guardado o no): a quién suena y qué pasa si nadie contesta. */
function CallRoute({ cfg, usedBy }: { cfg: Cfg; usedBy: string[] }) {
  const { t } = useI18n();
  const name = (n: string) => { const e = cfg.extensions.find((x) => x.number === n); return e?.name ? `${e.name} (${n})` : t("telefoniaC.pbx.route.extension", { number: n }); };
  const g = cfg.groups[0];
  const strategy = g ? (STRATEGIES.includes(g.strategy) ? t(`telefoniaC.pbx.strategyInline.${g.strategy}`) : g.strategy) : "";
  const members = g ? g.members.filter((m) => cfg.extensions.some((e) => e.number === m)) : [];
  const fb = cfg.fallback;
  const fbText = fb.type === "voicemail" ? t("telefoniaC.pbx.route.fbVoicemail") : fb.type === "hangup" ? t("telefoniaC.pbx.route.fbHangup") : fb.destination ? (fb.type === "phone" ? t("telefoniaC.pbx.route.fbPhone", { destination: fb.destination }) : t("telefoniaC.pbx.route.fbExtension", { name: name(fb.destination) })) : t("telefoniaC.pbx.route.fbMissing");
  const steps: Array<{ ok: boolean; text: string }> = [
    { ok: !!cfg.mainNumber, text: cfg.mainNumber ? t("telefoniaC.pbx.route.calling", { number: cfg.mainNumber }) : t("telefoniaC.pbx.route.noMain") },
    ...(cfg.greeting.text.trim() ? [{ ok: true, text: t("telefoniaC.pbx.route.greeting") }] : []),
    g && members.length ? { ok: true, text: t("telefoniaC.pbx.route.rings", { group: g.name, members: members.map(name).join(", "), strategy, seconds: g.ringSeconds }) } : cfg.extensions.length ? { ok: false, text: t("telefoniaC.pbx.route.noGroup") } : { ok: false, text: t("telefoniaC.pbx.route.noExtensions") },
    { ok: fb.type !== "phone" && fb.type !== "extension" || !!fb.destination, text: t("telefoniaC.pbx.route.nobody", { fallback: fbText }) },
  ];
  return (
    <Section title={t("telefoniaC.pbx.route.title")} help={t("telefoniaC.pbx.route.help")}>
      <ol className="space-y-1.5 text-sm">
        {steps.map((s, i) => <li key={i} className={s.ok ? "text-foreground" : "text-warning"}><span aria-hidden="true">{i + 1}. </span><span className="sr-only">{s.ok ? t("telefoniaC.common.okPrefix") : t("telefoniaC.common.reviewPrefix")}</span>{s.text}</li>)}
      </ol>
      {usedBy.length > 0 && <p className="text-xs text-muted-foreground">{t("telefoniaC.pbx.route.alsoUsedBy", { modules: usedBy.join(", ") })}</p>}
    </Section>
  );
}

function ConfigTab({ mode, numbers }: { mode: "simulated" | "live"; numbers: Array<{ e164: string; assignments: Array<{ module: string }> }> }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.zadarma.pbx.useQuery(undefined, { retry: false });
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [results, setResults] = useState<Array<{ item: string; state: string; note: string }>>([]);
  useEffect(() => { if (q.data && !cfg) setCfg(q.data.config as Cfg); }, [q.data, cfg]);
  const save = trpc.zadarma.savePbx.useMutation({ onError: (e) => toastError(e) });
  const apply = trpc.zadarma.applyPbx.useMutation({ onSuccess: (r) => { setResults(r); void utils.zadarma.pbx.invalidate(); }, onError: (e) => toastError(e) });
  if (q.isLoading) return <PanelLoading />;
  if (q.isError || !q.data || !cfg) return <PanelError error={q.error} onRetry={() => q.refetch()} />;
  const set = (p: Partial<Cfg>) => setCfg({ ...cfg, ...p });
  const nums = cfg.extensions.map((e) => e.number);
  const persist = async (thenApply: boolean) => {
    try { await save.mutateAsync(cfg); toast.success(t("telefoniaC.pbx.saved")); await utils.zadarma.overview.invalidate(); if (thenApply) apply.mutate(); } catch { /* toast ya mostrado */ }
  };
  return (
    <div className="space-y-4">
      <PbxAuthorizationCard />
      <Section icon={<PhoneIncoming />} title={t("telefoniaC.pbx.mainTitle")} help={t("telefoniaC.pbx.mainHelp")}>
        {q.data.mainNumberOptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("telefoniaC.pbx.noNumberYet")} <Link href={NUMBERS_PATH} className="text-primary underline">{t("telefoniaC.pbx.requestNumber")}</Link>.</p>
        ) : (
          <Field label={t("telefoniaC.pbx.mainNumber")}><select className={selectClass} value={cfg.mainNumber ?? ""} onChange={(e) => set({ mainNumber: e.target.value || null })}><option value="">{t("telefoniaC.common.chooseNumber")}</option>{q.data.mainNumberOptions.map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        )}
        <Field label={t("telefoniaC.pbx.greetingLabel")} hint={t("telefoniaC.pbx.greetingHint")}><textarea className="min-h-[72px] w-full rounded-md border border-input bg-background p-2 text-sm" maxLength={MODULE_LIMITS.greetingMax} value={cfg.greeting.text} onChange={(e) => set({ greeting: { text: e.target.value } })} /></Field>
      </Section>

      <Section icon={<PhoneCall />} title={t("telefoniaC.pbx.extTitle")} help={t("telefoniaC.pbx.extHelp")}>
        <ul className="space-y-2">
          {cfg.extensions.map((e, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <Input className="w-24" inputMode="numeric" maxLength={3} value={e.number} aria-label={t("telefoniaC.pbx.extension")} onChange={(ev) => set({ extensions: cfg.extensions.map((x, j) => (j === i ? { ...x, number: ev.target.value.replace(/\D/g, "") } : x)) })} />
              <Input className="min-w-[10rem] flex-1" value={e.name} maxLength={60} aria-label={t("telefoniaC.pbx.name")} placeholder={t("telefoniaC.pbx.namePlaceholder")} onChange={(ev) => set({ extensions: cfg.extensions.map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)) })} />
              <Button size="icon" variant="ghost" aria-label={t("telefoniaC.pbx.removeExtension")} onClick={() => set({ extensions: cfg.extensions.filter((_, j) => j !== i), groups: cfg.groups.map((g) => ({ ...g, members: g.members.filter((m) => m !== e.number) })) })}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
        <Button size="sm" variant="outline" onClick={() => set({ extensions: [...cfg.extensions, { number: String(101 + cfg.extensions.length), name: "" }] })}><Plus className="mr-2 h-4 w-4" />{t("telefoniaC.pbx.addExtension")}</Button>
      </Section>

      <Section title={t("telefoniaC.pbx.groupTitle")} help={t("telefoniaC.pbx.groupHelp")}>
        {cfg.groups.map((g, i) => (
          <div key={g.id} className="space-y-2 rounded-lg border border-border p-3">
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label={t("telefoniaC.pbx.name")}><Input value={g.name} maxLength={60} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /></Field>
              <Field label={t("telefoniaC.pbx.howRing")}><select className={selectClass} value={g.strategy} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, strategy: e.target.value as typeof g.strategy } : x)) })}>{STRATEGIES.map((v) => <option key={v} value={v}>{t(`telefoniaC.pbx.strategy.${v}`)}</option>)}</select></Field>
              <Field label={t("telefoniaC.pbx.ringSeconds")}><Input type="number" min={5} max={120} value={g.ringSeconds} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, ringSeconds: Number(e.target.value) } : x)) })} /></Field>
            </div>
            <div className="flex flex-wrap gap-3 text-sm">
              {nums.map((n) => (
                <label key={n} className="flex items-center gap-1.5"><input type="checkbox" checked={g.members.includes(n)} onChange={(e) => set({ groups: cfg.groups.map((x, j) => (j === i ? { ...x, members: e.target.checked ? [...x.members, n] : x.members.filter((m) => m !== n) } : x)) })} />{n} {cfg.extensions.find((x) => x.number === n)?.name}</label>
              ))}
              {nums.length === 0 && <span className="text-muted-foreground">{t("telefoniaC.pbx.addExtensionsFirst")}</span>}
            </div>
            <Button size="sm" variant="ghost" onClick={() => set({ groups: cfg.groups.filter((_, j) => j !== i) })}><Trash2 className="mr-2 h-4 w-4" />{t("telefoniaC.pbx.removeGroup")}</Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => set({ groups: [...cfg.groups, { id: `g${Date.now().toString(36)}`, name: t("telefoniaC.pbx.defaultGroupName"), members: cfg.extensions.map((x) => x.number), strategy: "roundrobin", ringSeconds: 20 }] })}><Plus className="mr-2 h-4 w-4" />{t("telefoniaC.pbx.addGroup")}</Button>
      </Section>

      <Section title={t("telefoniaC.pbx.nobodyTitle")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("telefoniaC.pbx.destination")}><select className={selectClass} value={cfg.fallback.type} onChange={(e) => set({ fallback: { type: e.target.value as Cfg["fallback"]["type"], destination: null } })}>{FALLBACKS.map((v) => <option key={v} value={v}>{t(`telefoniaC.pbx.fallback.${v}`)}</option>)}</select></Field>
          {(cfg.fallback.type === "phone" || cfg.fallback.type === "extension") && <Field label={cfg.fallback.type === "phone" ? t("telefoniaC.pbx.phoneField") : t("telefoniaC.pbx.extensionField")}><Input value={cfg.fallback.destination ?? ""} onChange={(e) => set({ fallback: { ...cfg.fallback, destination: e.target.value } })} /></Field>}
        </div>
        <p className="text-sm text-muted-foreground">{t("telefoniaC.pbx.advancedNote")}</p>
      </Section>

      <CallRoute cfg={cfg} usedBy={(numbers.find((n) => n.e164 === cfg.mainNumber)?.assignments ?? []).filter((a) => a.module !== "pbx").map((a) => MODULE_LABELS[a.module as keyof typeof MODULE_LABELS])} />

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => void persist(false)} disabled={save.isPending}>{t("telefoniaC.pbx.save")}</Button>
        <Button onClick={() => void persist(true)} disabled={save.isPending || apply.isPending || !cfg.mainNumber}>{(save.isPending || apply.isPending) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaC.pbx.saveAndApply")}</Button>
      </div>
      {mode === "simulated" && <p className="text-sm text-muted-foreground">{t("telefoniaC.pbx.simNote")}</p>}
      <Section title={t("telefoniaC.pbx.coverTitle")}>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li><span className="font-medium text-foreground">{t("telefoniaC.pbx.coverApplied")}</span>{t("telefoniaC.pbx.coverAppliedText")}</li>
          <li><span className="font-medium text-foreground">{t("telefoniaC.pbx.coverPanel")}</span>{t("telefoniaC.pbx.coverPanelText")}</li>
          <li><span className="font-medium text-foreground">{t("telefoniaC.pbx.coverPending")}</span>{t("telefoniaC.pbx.coverPendingText")}</li>
        </ul>
      </Section>
      {results.length > 0 && (
        <Section title={t("telefoniaC.pbx.resultTitle")}>
          <ul className="space-y-1.5 text-sm">{results.map((r, i) => { const sk = APPLY_TONES[r.state] ? r.state : "skipped"; return <li key={i} className="flex flex-wrap items-center gap-2"><StatusBadge tone={APPLY_TONES[sk]}>{t(`telefoniaC.pbx.apply.${sk}`)}</StatusBadge><span className="font-medium">{r.item}</span><span className="text-muted-foreground">{r.note}</span></li>; })}</ul>
        </Section>
      )}
    </div>
  );
}

function CallsTab() {
  const { t, format } = useI18n();
  const when = (iso: string | null | undefined) => format.dateTime(iso, { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const [missed, setMissed] = useState(false);
  const q = trpc.zadarma.calls.useQuery({ limit: 100, missedOnly: missed }, { retry: false });
  const rec = trpc.zadarma.recording.useMutation({ onSuccess: (r) => { if (r.links[0]) window.open(r.links[0], "_blank", "noopener"); else toast.message(t("telefoniaC.pbx.noLink")); }, onError: (e) => toastError(e) });
  const place = trpc.zadarma.placeCall.useMutation({ onSuccess: () => toast.success(t("telefoniaC.pbx.callRequested")), onError: (e) => toastError(e) });
  const pbx = trpc.zadarma.pbx.useQuery(undefined, { retry: false });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  return (
    <div className="space-y-4">
      <Section icon={<PhoneOutgoing />} title={t("telefoniaC.pbx.callFromTitle")} help={t("telefoniaC.pbx.callFromHelp")}>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("telefoniaC.pbx.extension")}><select className={selectClass} value={from} onChange={(e) => setFrom(e.target.value)}><option value="">{t("telefoniaC.pbx.choose")}</option>{pbx.data?.config.extensions.map((e) => <option key={e.number} value={e.number}>{e.number} {e.name}</option>)}</select></Field>
          <Field label={t("telefoniaC.pbx.targetNumber")}><Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="+34600111222" /></Field>
          <Button disabled={!from || !to || place.isPending} onClick={() => place.mutate({ from, to })}>{t("telefoniaC.pbx.call")}</Button>
        </div>
      </Section>
      <Section icon={<PhoneMissed />} title={t("telefoniaC.pbx.historyTitle")}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={missed} onChange={(e) => setMissed(e.target.checked)} />{t("telefoniaC.pbx.onlyMissed")}</label>
        {q.isLoading ? <PanelLoading /> : q.isError ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? <PanelEmpty title={t("telefoniaC.pbx.noCalls")} description={t("telefoniaC.pbx.noCallsDesc")} /> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="border-b text-xs text-muted-foreground"><th className="py-1.5">{t("telefoniaC.pbx.colDate")}</th><th>{t("telefoniaC.pbx.colDirection")}</th><th>{t("telefoniaC.pbx.colFromTo")}</th><th>{t("telefoniaC.pbx.colExtensions")}</th><th>{t("telefoniaC.pbx.colResult")}</th><th>{t("telefoniaC.pbx.colContact")}</th><th /></tr></thead>
            <tbody>{q.data.map((c) => (
              <tr key={c.key} className="border-b">
                <td className="py-1.5">{when(c.startedAt)}</td>
                <td>{c.direction === "in" ? t("telefoniaC.pbx.dirIn") : c.direction === "out" ? t("telefoniaC.pbx.dirOut") : t("telefoniaC.pbx.dirInternal")}</td>
                <td>{c.from ?? "—"} → {c.to ?? c.did ?? "—"}</td>
                <td>{c.extensions.join(", ") || "—"}</td>
                <td>{c.state !== "ended" ? <StatusBadge tone="info">{c.state === "ringing" ? t("telefoniaC.pbx.ringing") : t("telefoniaC.pbx.inProgress")}</StatusBadge> : c.missed ? <StatusBadge tone="danger">{t("telefoniaC.pbx.missed")}</StatusBadge> : <span>{t("telefoniaC.common.seconds", { n: c.durationSeconds ?? 0 })}</span>}</td>
                <td>{c.contactRef ?? "—"}</td>
                <td>{c.hasRecording ? <Button size="sm" variant="outline" disabled={rec.isPending} onClick={() => rec.mutate({ callKey: c.key })}>{t("telefoniaC.pbx.recording")}</Button> : c.state === "ended" && c.disposition === "answered" ? <span className="text-xs text-muted-foreground">{t("telefoniaC.pbx.recordingPending")}</span> : null}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Section>
    </div>
  );
}

function WebPhoneTab({ simulated }: { simulated: boolean }) {
  const { t } = useI18n();
  const pbx = trpc.zadarma.pbx.useQuery(undefined, { retry: false });
  const [ext, setExt] = useState("");
  const key = trpc.zadarma.webPhoneKey.useMutation({ onError: (e) => toastError(e) });
  return (
    <Section title={t("telefoniaC.pbx.webTitle")} help={t("telefoniaC.pbx.webHelp")}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("telefoniaC.pbx.extension")}><select className={selectClass} value={ext} onChange={(e) => setExt(e.target.value)}><option value="">{t("telefoniaC.pbx.choose")}</option>{pbx.data?.config.extensions.map((e) => <option key={e.number} value={e.number}>{e.number} {e.name}</option>)}</select></Field>
        <Button disabled={!ext || key.isPending} onClick={() => key.mutate({ extension: ext })}>{t("telefoniaC.pbx.requestKey")}</Button>
      </div>
      {key.data && <p className="text-sm text-muted-foreground">{t("telefoniaC.pbx.keyObtained", { hours: key.data.validForHours, simulated: simulated || key.data.simulated ? t("telefoniaC.pbx.keySimulated") : "" })}</p>}
      <p className="text-sm text-muted-foreground">{t("telefoniaC.pbx.webPending")}</p>
    </Section>
  );
}

export default function Centralita() {
  const { t } = useI18n();
  const o = trpc.zadarma.overview.useQuery(undefined, { retry: false });
  const [tab, setTab] = useState<"config" | "calls" | "web">("config");
  const tabs: Array<["config" | "calls" | "web", string]> = [["config", t("telefoniaC.pbx.tabConfig")], ["calls", t("telefoniaC.pbx.tabCalls")], ["web", t("telefoniaC.pbx.tabWeb")]];
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <PanelPageHeader className="mb-0" icon={<PhoneCall />} title={t("telefoniaC.pbx.title")} description={t("telefoniaC.pbx.description")} />
        {o.isLoading ? <PanelLoading /> : o.isError || !o.data ? <PanelError error={o.error} onRetry={() => o.refetch()} /> : !o.data.access.pbx.allowed ? <PanelEmpty title={t("telefoniaC.pbx.unavailableTitle")} description={o.data.access.pbx.reason ?? t("telefoniaC.pbx.unavailableDefault")} /> : (
          <>
            <SimulatedBanner mode={o.data.mode} />
            <div role="tablist" className="flex gap-1 border-b">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-3 py-2 text-sm font-medium ${tab === k ? "border-b-2 border-primary text-foreground" : "text-muted-foreground"}`}>{l}</button>)}</div>
            {tab === "config" && <ConfigTab mode={o.data.mode} numbers={o.data.numbers} />}
            {tab === "calls" && <CallsTab />}
            {tab === "web" && <WebPhoneTab simulated={o.data.mode === "simulated"} />}
          </>
        )}
      </div>
    </AdminLayout>
  );
}
