/** Resumen por asistente: fuentes, documentos, última actualización, restricciones e incidencias. Solo lectura. */
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { sourceKey } from "./logic";

type View = {
  accessible: number; documents: number; sources: Array<{ source: string; count: number }>; lastUpdatedAt: number | null;
  blocked: Record<"unclassified" | "channel" | "pending" | "level" | "validity", number>; conflicts: number; excluded: number; withheld: number;
};

export function ChannelSummary({ consumer, enabled, connected, view, failed }: { consumer: string; enabled: boolean; connected: boolean; view: View | undefined; failed: boolean }) {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  if (failed) return <p className="mt-2 text-xs text-destructive">{t("conocimiento.channelSummary.failed")}</p>;
  if (!view) return null;
  const name = (s: string) => { const k = sourceKey(s); return k ? t(`conocimiento.source.${k}`) : s; };
  const blocked = (Object.keys(view.blocked) as Array<keyof View["blocked"]>).filter((k) => view.blocked[k] > 0);
  const incidents = [
    enabled && !connected ? t("conocimiento.channelSummary.enabledUnwired") : null,
    enabled && connected && view.accessible === 0 ? t("conocimiento.channelSummary.enabledEmpty") : null,
    view.conflicts > 0 ? t("conocimiento.channelSummary.conflicts", { n: view.conflicts }) : null,
  ].filter((x): x is string => !!x);
  const legacy = consumer === "whatsapp" || consumer === "reception";
  return (
    <details className="mt-2 text-xs text-muted-foreground" data-testid={`channel-summary-${consumer}`} open={incidents.length > 0}>
      <summary className="cursor-pointer py-1 text-foreground">{t("conocimiento.channelSummary.toggle")}</summary>
      <div className="space-y-1 break-words pt-1">
        {!enabled && <p className="text-foreground">{t(legacy ? "conocimiento.channelSummary.legacyOff" : "conocimiento.channelSummary.off")}</p>}
        <p>{view.accessible === 0 ? t("conocimiento.channelSummary.none") : t("conocimiento.channelSummary.available", { n: view.accessible })}</p>
        {view.sources.length > 0 && <p>{t("conocimiento.channelSummary.sources", { list: view.sources.map((s) => `${name(s.source)} (${s.count})`).join(", ") })}</p>}
        {view.documents > 0 && <p>{t("conocimiento.channelSummary.documents", { n: view.documents })}</p>}
        {view.lastUpdatedAt != null && <p>{t("conocimiento.channelSummary.updated", { date: dateTime(new Date(view.lastUpdatedAt).toISOString()) })}</p>}
        <p>{t(consumer === "copilot" ? "conocimiento.channelSummary.internal" : "conocimiento.channelSummary.external")}</p>
        {(blocked.length > 0 || view.excluded > 0 || view.withheld > 0) && (
          <>
            <p className="font-medium text-foreground">{t("conocimiento.channelSummary.blocked")}</p>
            <ul className="list-disc pl-4">
              {blocked.map((k) => <li key={k}>{t(`conocimiento.channelSummary.${k}`, { n: view.blocked[k] })}</li>)}
              {view.excluded > 0 && <li>{t("conocimiento.channelSummary.excluded", { n: view.excluded })}</li>}
              {view.withheld > 0 && <li>{t("conocimiento.channelSummary.withheld", { n: view.withheld })}</li>}
            </ul>
          </>
        )}
        <p className="font-medium text-foreground">{t("conocimiento.channelSummary.incidents")}</p>
        {incidents.length === 0 ? <p>{t("conocimiento.channelSummary.noIncidents")}</p> : <ul className="list-disc pl-4 text-destructive">{incidents.map((i) => <li key={i}>{i}</li>)}</ul>}
      </div>
    </details>
  );
}
