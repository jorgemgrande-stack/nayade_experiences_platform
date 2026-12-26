/** Probar conocimiento: búsqueda determinista sobre la información de la empresa. No invoca ninguna IA. */
import { useState } from "react";
import { Search } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { KNOWLEDGE_CHANNELS, type KnowledgeChannel } from "../../../../../shared/knowledge";
import { Button, Field, Input, Notice, PanelError, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, StatusBadge } from "./ui";
import { LEVEL_TONE, isKnownDeny, sourceKey } from "./logic";
import { ProvenanceDialog } from "./ProvenanceDialog";

type Submitted = { query: string; channel: KnowledgeChannel; lang: string | null };

export function SimulatorTab() {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState<KnowledgeChannel>("whatsapp");
  const [lang, setLang] = useState("auto");
  const [sent, setSent] = useState<Submitted | null>(null);
  const [prov, setProv] = useState<string | null>(null);
  const res = trpc.knowledge.simulate.useQuery(sent ?? { query: "x", channel: "whatsapp", lang: null }, { enabled: !!sent, retry: false });
  const sourceName = (s: string) => { const k = sourceKey(s); return k ? t(`conocimiento.source.${k}`) : s; };
  const deny = (r: string) => t(`conocimiento.test.deny.${isKnownDeny(r) ? r : "other"}`);
  const submit = () => { if (query.trim()) setSent({ query: query.trim(), channel, lang: lang === "auto" ? null : lang }); };
  const d = res.data;

  return (
    <div className="space-y-5">
      <Notice tone="info">{t("conocimiento.test.intro")}</Notice>
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto] lg:items-end" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label={t("conocimiento.test.query")} htmlFor="k-sim-q" className="sm:col-span-2 lg:col-span-1">
          <Input id="k-sim-q" value={query} maxLength={300} placeholder={t("conocimiento.test.queryPlaceholder")} onChange={(e) => setQuery(e.target.value)} />
        </Field>
        <Field label={t("conocimiento.test.channel")} htmlFor="k-sim-ch">
          <Select value={channel} onValueChange={(v) => setChannel(v as KnowledgeChannel)}>
            <SelectTrigger id="k-sim-ch"><SelectValue /></SelectTrigger>
            <SelectContent>{KNOWLEDGE_CHANNELS.map((c) => <SelectItem key={c} value={c}>{t(`conocimiento.channel.${c}`)}</SelectItem>)}</SelectContent>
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
        <div className="space-y-5" aria-live="polite">
          <p className="text-xs text-muted-foreground">{t("conocimiento.test.considered", { n: d.considered })}</p>
          {d.insufficient ? <Notice tone="warning" title={t("conocimiento.test.foundNone")}>{t("conocimiento.test.insufficient")}</Notice> : (
            <section>
              <h3 className="mb-2 text-sm font-semibold text-foreground">{t("conocimiento.test.foundTitle")}</h3>
              <ul className="space-y-3">
                {d.hits.map((h) => (
                  <li key={h.id} className="rounded-xl border border-border bg-card p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-foreground">{h.title}</p>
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
            <section>
              <h3 className="mb-2 text-sm font-semibold text-foreground">{t("conocimiento.test.conflictsTitle")}</h3>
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
          <section>
            <h3 className="mb-2 text-sm font-semibold text-foreground">{t("conocimiento.test.droppedTitle")}</h3>
            {d.dropped.length === 0 ? <p className="text-sm text-muted-foreground">{t("conocimiento.test.droppedNone")}</p> : (
              <ul className="space-y-1.5">
                {d.dropped.map((x, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-foreground">{x.title ?? t("conocimiento.test.droppedHidden")}</span>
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
