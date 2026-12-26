/**
 * Web externa: importación controlada del contenido público de la web de la empresa (sin Elephant Studio).
 * Declarar dominio → previsualizar → elegir páginas → importar (siempre pendiente de revisión y sin clasificar).
 * Si la función no está habilitada en la instalación se dice con claridad: no se simula nada.
 */
import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n, useFormat } from "@/i18n/I18nProvider";
import { toastError } from "@/lib/errorMessage";
import { Button, Checkbox, Field, Input, Notice } from "./ui";

type Preview = {
  domain: string; stoppedBy: string;
  pages: Array<{ url: string; depth: number; status: "ok" | "excluded"; reason: string | null; title: string; chars: number; redactions: number; suspiciousLines: number; snippet: string; change: string | null }>;
};

export function WebExternaPanel() {
  const { t } = useI18n();
  const { dateTime } = useFormat();
  const utils = trpc.useUtils();
  const st = trpc.knowledge.webExterna.status.useQuery();
  const [domain, setDomain] = useState("");
  const [subs, setSubs] = useState("");
  const [maxPages, setMaxPages] = useState(20);
  const [maxDepth, setMaxDepth] = useState(2);
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const refresh = () => { void utils.knowledge.webExterna.status.invalidate(); void utils.knowledge.list.invalidate(); void utils.knowledge.summary.invalidate(); void utils.knowledge.sources.invalidate(); };

  const configure = trpc.knowledge.webExterna.configure.useMutation({ onSuccess: () => { toast.success(t("conocimiento.webExterna.saved")); setPreview(null); refresh(); }, onError: (e) => toastError(e) });
  const run = trpc.knowledge.webExterna.preview.useMutation({
    onSuccess: (r) => { setPreview(r as Preview); setPicked((r.pages as Preview["pages"]).filter((p) => p.status === "ok" && p.change && p.change !== "unchanged").map((p) => p.url)); refresh(); },
    onError: (e) => toastError(e),
  });
  const apply = trpc.knowledge.webExterna.importPages.useMutation({
    onSuccess: (r) => { if (r.blocked === "source_disabled") toast.warning(t("conocimiento.webExterna.sourceOff")); else toast.success(t("conocimiento.webExterna.imported", { n: r.counts.create + r.counts.update + r.counts.reactivate })); refresh(); },
    onError: (e) => toastError(e),
  });
  const resync = trpc.knowledge.webExterna.resync.useMutation({
    onSuccess: (r) => { if (r.blocked === "source_disabled") toast.warning(t("conocimiento.webExterna.sourceOff")); else toast.success(t("conocimiento.webExterna.resynced", { u: r.counts.update + r.counts.reactivate, o: r.counts.obsolete })); refresh(); },
    onError: (e) => toastError(e),
  });
  const retire = trpc.knowledge.webExterna.retire.useMutation({ onSuccess: (r) => { toast.success(t("conocimiento.webExterna.retired", { n: r.retired })); refresh(); }, onError: (e) => toastError(e) });

  const s = st.data;
  const cfg = s?.config ?? null;
  const reason = (r: string | null) => (r ? t(`conocimiento.webExterna.reason.${r}`) : "");
  const busy = run.isPending || apply.isPending || resync.isPending;

  return (
    <section className="space-y-4 rounded-lg border border-border p-4" aria-labelledby="kn-web-title">
      <h2 id="kn-web-title" className="text-base font-semibold text-foreground">{t("conocimiento.webExterna.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("conocimiento.webExterna.intro")}</p>
      {s && !s.flagEnabled ? <Notice tone="warning">{t("conocimiento.webExterna.flagOff")}</Notice> : null}
      {s && s.flagEnabled && !s.sourceEnabled ? <Notice tone="info">{t("conocimiento.webExterna.sourceOffHint")}</Notice> : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("conocimiento.webExterna.domain")} htmlFor="kw-domain" hint={t("conocimiento.webExterna.domainHelp")}>
          <Input id="kw-domain" value={domain} placeholder={cfg?.domain ?? "www.mi-empresa.es"} onChange={(e) => setDomain(e.target.value)} />
        </Field>
        <Field label={t("conocimiento.webExterna.subdomains")} htmlFor="kw-subs" hint={t("conocimiento.webExterna.subdomainsHelp")}>
          <Input id="kw-subs" value={subs} placeholder={cfg ? cfg.subdomains.join(", ") : "www.mi-empresa.es"} onChange={(e) => setSubs(e.target.value)} />
        </Field>
        <Field label={t("conocimiento.webExterna.maxPages")} htmlFor="kw-pages">
          <Input id="kw-pages" type="number" min={1} max={s?.limits.maxPages ?? 50} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value) || 1)} />
        </Field>
        <Field label={t("conocimiento.webExterna.maxDepth")} htmlFor="kw-depth">
          <Input id="kw-depth" type="number" min={0} max={s?.limits.maxDepth ?? 3} value={maxDepth} onChange={(e) => setMaxDepth(Number(e.target.value) || 0)} />
        </Field>
      </div>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <Checkbox checked={confirm} onCheckedChange={(v) => setConfirm(v === true)} aria-label={t("conocimiento.webExterna.confirm")} />
        <span>{t("conocimiento.webExterna.confirm")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={configure.isPending || !domain.trim() || !confirm}
          onClick={() => configure.mutate({ domain: domain.trim(), subdomains: subs.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean), confirmOwnership: confirm, maxPages, maxDepth })}>
          {t("conocimiento.webExterna.save")}
        </Button>
        {cfg ? <span className="text-sm text-muted-foreground">{t("conocimiento.webExterna.current", { domain: cfg.domain, date: dateTime(cfg.authorizedAt) })}</span> : null}
      </div>

      {cfg ? (
        <div className="space-y-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={busy || !s?.flagEnabled} onClick={() => run.mutate()}>{run.isPending ? t("conocimiento.webExterna.previewing") : t("conocimiento.webExterna.preview")}</Button>
            <Button type="button" variant="outline" disabled={busy || !s?.flagEnabled || (s?.imported ?? 0) + (s?.obsolete ?? 0) === 0} onClick={() => resync.mutate()}>{resync.isPending ? t("conocimiento.webExterna.resyncing") : t("conocimiento.webExterna.resync")}</Button>
            <span className="text-xs text-muted-foreground">{t("conocimiento.webExterna.runsToday", { n: s?.runsToday ?? 0, max: s?.limits.maxRunsPerDay ?? 10 })}</span>
          </div>
          <p className="text-xs text-muted-foreground">{t("conocimiento.webExterna.previewHint")}</p>

          {preview ? (
            <div className="space-y-2">
              {preview.stoppedBy !== "done" ? <Notice tone="warning">{t(`conocimiento.webExterna.stopped.${preview.stoppedBy}`)}</Notice> : null}
              {preview.pages.length === 0 ? <p className="text-sm text-muted-foreground">{t("conocimiento.webExterna.nothing")}</p> : null}
              <ul className="max-h-96 space-y-2 overflow-y-auto text-sm">
                {preview.pages.map((p) => (
                  <li key={p.url} className="rounded-md border border-border p-2">
                    <label className="flex items-start gap-2">
                      <Checkbox disabled={p.status !== "ok"} checked={picked.includes(p.url)} aria-label={p.url}
                        onCheckedChange={(v) => setPicked((cur) => (v ? cur.concat([p.url]) : cur.filter((x) => x !== p.url)))} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-all font-medium text-foreground">{p.title || p.url}</span>
                        <span className="block break-all text-xs text-muted-foreground">{p.url}</span>
                        {p.status === "ok" ? (
                          <span className="block text-xs text-muted-foreground">
                            {t("conocimiento.webExterna.chars", { n: p.chars })} · {p.change ? t(`conocimiento.webExterna.change.${p.change}`) : ""}
                            {p.redactions > 0 ? ` · ${t("conocimiento.webExterna.redactions", { n: p.redactions })}` : ""}
                            {p.suspiciousLines > 0 ? ` · ${t("conocimiento.webExterna.suspicious", { n: p.suspiciousLines })}` : ""}
                          </span>
                        ) : <span className="block text-xs text-muted-foreground">{t("conocimiento.webExterna.excluded")}: {reason(p.reason)}</span>}
                        {p.snippet ? <span className="mt-1 block text-xs text-muted-foreground">{p.snippet}</span> : null}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              <Button type="button" disabled={busy || picked.length === 0} onClick={() => apply.mutate({ urls: picked })}>{apply.isPending ? t("conocimiento.webExterna.importing") : t("conocimiento.webExterna.importN", { n: picked.length })}</Button>
              <p className="text-xs text-muted-foreground">{t("conocimiento.webExterna.pendingNote")}</p>
            </div>
          ) : null}

          {s && s.pages.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-medium text-foreground">{t("conocimiento.webExterna.importedList", { n: s.imported })}</h3>
              <ul className="max-h-64 space-y-1 overflow-y-auto text-sm">
                {s.pages.map((p) => (
                  <li key={p.url} className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-all text-muted-foreground">{p.title} <span className="text-xs">({p.status === "obsolete" ? t("conocimiento.webExterna.obsolete") : p.fetchedAt ? dateTime(p.fetchedAt) : ""})</span></span>
                    {p.status !== "obsolete" ? <Button type="button" size="sm" variant="ghost" disabled={retire.isPending} onClick={() => retire.mutate({ urls: [p.url] })}>{t("conocimiento.webExterna.retire")}</Button> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
