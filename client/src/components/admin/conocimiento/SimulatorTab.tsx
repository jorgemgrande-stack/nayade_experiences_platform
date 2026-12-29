/**
 * Simulador de recuperación: qué información recuperaría el sistema para una pregunta, con la política y el nivel de acceso
 * del canal elegido. NO llama a ningún modelo, no gasta créditos y NO genera ninguna respuesta: solo muestra la recuperación.
 */
import { useState } from "react";
import { Search, FlaskConical } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { Button, Field, Input, Notice, PanelError, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatusBadge } from "./ui";
import { LEVEL_TONE, SIM_CHANNELS, isKnownDeny, simChannel, sourceKey, type SimChannelId } from "./logic";
import { ProvenanceDialog } from "./ProvenanceDialog";

type Submitted = { query: string; channel: ReturnType<typeof simChannel>["channel"]; lang: string | null };
const INTEGRATION_TONE = { connected: "success", flag_off: "neutral", not_available: "warning" } as const;

export function SimulatorTab({ initialChannel }: { initialChannel?: SimChannelId }) {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const [query, setQuery] = useState("");
  const [chId, setChId] = useState<SimChannelId>(initialChannel ?? "whatsapp_ai");
  const [lang, setLang] = useState("auto");
  const [sent, setSent] = useState<Submitted | null>(null);
  const [prov, setProv] = useState<string | null>(null);
  const res = trpc.knowledge.simulate.useQuery(sent ?? { query: "x", channel: "whatsapp", lang: null }, { enabled: !!sent, retry: false });
  const sourceName = (s: string) => { const k = sourceKey(s); return k ? t(`conocimiento.source.${k}`) : s; };
  const deny = (r: string) => t(`conocimiento.test.deny.${isKnownDeny(r) ? r : "other"}`);
  const submit = () => { if (query.trim()) setSent({ query: query.trim(), channel: simChannel(chId).channel, lang: lang === "auto" ? null : lang }); };
  const d = res.data;
  const ch = simChannel(chId);
  const shown = sent ? SIM_CHANNELS.find((c) => c.channel === sent.channel) ?? ch : ch;

  return (
    <div className="space-y-5">
      <div role="note" className="flex items-start gap-3 rounded-xl border-2 border-dashed border-warning bg-warning/10 p-4">
        <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        <div>
          <p className="font-semibold text-foreground">{t("conocimiento.sim.bannerTitle")}</p>
          <p className="mt-0.5 text-sm text-foreground">{t("conocimiento.sim.bannerBody")}</p>
        </div>
      </div>
      <Notice tone="info">{t("conocimiento.test.intro")}</Notice>
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1.2fr_1fr_auto] lg:items-end" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label={t("conocimiento.test.query")} htmlFor="k-sim-q" className="sm:col-span-2 lg:col-span-1">
          <Input id="k-sim-q" value={query} maxLength={300} placeholder={t("conocimiento.test.queryPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
        </Field>
        <Field label={t("conocimiento.sim.channel")} htmlFor="k-sim-ch" hint={t(`conocimiento.sim.audience.${ch.audience}`)}>
          <Select value={chId} onValueChange={(v) => setChId(v as SimChannelId)}>
            <SelectTrigger id="k-sim-ch"><SelectValue /></SelectTrigger>
            <SelectContent>{SIM_CHANNELS.map((c) => <SelectItem key={c.id} value={c.id}>{t(`conocimiento.sim.ch.${c.id}`)}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
        <Field label={t("conocimiento.test.lang")} htmlFor="k-sim-lang">
          <Select value={lang} onValueChange={setLang}>
            <SelectTrigger id="k-sim-lang"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{t("conocimiento.form.langAny")}</SelectItem>
              <SelectItem value="es">Español</SelectItem>
              <SelectItem value="de">Deutsch</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Button type="submit" disabled={!query.trim() || res.isFetching}><Search className="mr-1.5 h-4 w-4" aria-hidden="true" />{res.isFetching ? t("conocimiento.test.running") : t("conocimiento.test.run")}</Button>
      </form>

      {res.isError && <PanelError title={t("conocimiento.loadError")} error={res.error} onRetry={() => res.refetch()} />}
      {sent && d && !res.isFetching && (
        <div className="space-y-5 rounded-xl border border-dashed border-border p-3 sm:p-4" aria-live="polite">
          <p className="text-xs font-semibold uppercase tracking-wide text-warning">{t("conocimiento.sim.resultLabel")}</p>
          <section className="space-y-2" aria-labelledby="k-sim-ctx">
            <h3 id="k-sim-ctx" className="text-sm font-semibold text-foreground">{t("conocimiento.sim.contextTitle", { channel: t(`conocimiento.sim.ch.${shown.id}`) })}</h3>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge tone={shown.audience === "public" ? "info" : "warning"}>{t(`conocimiento.sim.audienceBadge.${shown.audience}`)}</StatusBadge>
              <span className="text-muted-foreground">{t("conocimiento.sim.levels")}:</span>
              {d.policy.levels.map((l) => <StatusBadge key={l} tone={LEVEL_TONE[l]}>{t(`conocimiento.level.${l}`)}</StatusBadge>)}
            </div>
            {d.policy.external && <p className="text-xs text-muted-foreground">{t("conocimiento.sim.externalNote")}</p>}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t("conocimiento.sim.integration")}:</span>
              <StatusBadge tone={INTEGRATION_TONE[d.integration]}>{t(`conocimiento.sim.integ.${d.integration}`)}</StatusBadge>
            </div>
          </section>
          <p className="text-xs text-muted-foreground">{t("conocimiento.test.considered", { n: d.considered })}</p>
          {d.insufficient ? (
            <Notice tone="warning" title={t("conocimiento.test.foundNone")}>
              <p>{t("conocimiento.test.insufficient")}</p>
              {d.missing && <p className="mt-1">{t(`conocimiento.sim.missing.${d.missing}`)}</p>}
            </Notice>
          ) : (
            <Notice tone="success" title={t("conocimiento.sim.sufficient")}>{t("conocimiento.sim.sufficientBody", { n: d.hits.length })}</Notice>
          )}
          {!d.insufficient && (
            <section aria-labelledby="k-sim-src">
              <h3 id="k-sim-src" className="mb-2 text-sm font-semibold text-foreground">{t("conocimiento.sim.sourcesTitle")}</h3>
              <ul className="flex flex-wrap gap-2">{d.sources.map((s) => <li key={s.source}><StatusBadge tone="neutral">{sourceName(s.source)} · {s.count}</StatusBadge></li>)}</ul>
              {d.documents.length > 0 && (
                <>
                  <h4 className="mb-1 mt-3 text-xs font-medium text-muted-foreground">{t("conocimiento.sim.documentsTitle")}</h4>
                  <ul className="list-disc space-y-0.5 pl-5 text-sm text-foreground">{d.documents.map((x) => <li key={x.id} className="break-words">{x.title}</li>)}</ul>
                </>
              )}
            </section>
          )}
          {!d.insufficient && (
            <section aria-labelledby="k-sim-hits">
              <h3 id="k-sim-hits" className="mb-2 text-sm font-semibold text-foreground">{t("conocimiento.test.foundTitle")}</h3>
              <ul className="space-y-3">
                {d.hits.map((h) => (
                  <li key={h.id} className="rounded-xl border border-border bg-card p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 break-words font-medium text-foreground">{h.title}</p>
                      <StatusBadge tone={LEVEL_TONE[h.level ?? "none"]}>{t(`conocimiento.level.${h.level ?? "none"}`)}</StatusBadge>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{t("conocimiento.test.source")}: {sourceName(h.source)} · {t("conocimiento.test.updated", { date: h.updatedAt ? dateTime(h.updatedAt) : t("conocimiento.common.unknown") })} · {t("conocimiento.test.relevance", { n: h.score })}</p>
                    <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setProv(h.id)}>{t("conocimiento.provenance.open")}</Button>
                    <p className="mt-2 text-xs font-medium text-muted-foreground">{t("conocimiento.test.text")}</p>
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-foreground">{h.text}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {d.conflicts.length > 0 && (
            <section aria-labelledby="k-sim-conf">
              <h3 id="k-sim-conf" className="mb-2 text-sm font-semibold text-foreground">{t("conocimiento.test.conflictsTitle")}</h3>
              <ul className="space-y-2">
                {d.conflicts.map((c) => (
                  <li key={c.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
                    <StatusBadge tone={c.resolved ? "success" : "warning"}>{c.resolved ? t("conocimiento.test.conflictResolved") : t("conocimiento.test.conflictOpen")}</StatusBadge>
                    <span className="text-muted-foreground">{t(`conocimiento.test.rule.${c.rule}`)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="k-sim-drop">
            <h3 id="k-sim-drop" className="mb-2 text-sm font-semibold text-foreground">{t("conocimiento.test.droppedTitle")}</h3>
            {d.dropped.length === 0 ? <p className="text-sm text-muted-foreground">{t("conocimiento.test.droppedNone")}</p> : (
              <ul className="space-y-1.5">
                {d.dropped.map((x, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="break-words text-foreground">{x.title ?? t("conocimiento.test.droppedHidden")}</span>
                    <StatusBadge tone="neutral">{deny(x.reason)}</StatusBadge>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      <ProvenanceDialog entryId={prov} onClose={() => setProv(null)} />
    </div>
  );
}
