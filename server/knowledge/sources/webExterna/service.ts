/**
 * Importación controlada de la web pública de una empresa SIN Elephant Studio («web_externa»).
 *
 *  1. configure: el titular declara su dominio (y subdominios explícitos) y confirma que es suyo.            (sin red)
 *  2. preview:   lee la web (robots, límites, SSRF) y MUESTRA lo que importaría; no escribe entradas.          (red; bandera)
 *  3. apply:     importa solo las páginas elegidas → entradas pendientes de revisión y SIN clasificar.        (red; bandera + fuente activada)
 *  4. resync:    vuelve a leer lo ya importado: cambia el hash → actualización pendiente de revisión; 404/410/noindex/robots → obsoleta.
 *  5. retire:    retira páginas concretas (entradas obsoletas); no usa la red.
 * Nada se publica solo; una corrección manual nunca se sobrescribe; un fallo de lectura jamás retira contenido.
 */
import { decideSync, type KnowledgeEntry, type SyncDecision } from "../../../../shared/knowledge";
import type { EntryInput, KnowledgeStore } from "../../store";
import { docToInput, type SourceDoc } from "../sync";
import { crawl, readPage, type CrawlContext } from "./crawler";
import { canonicalPageUrl } from "./extract";
import { RequestBudgetExceeded, SafeFetcher, type HttpClient } from "./fetcher";
import { allowedHosts, assertAllowedUrl, normalizeHosts, UrlRejected, type Resolver } from "./ssrf";
import type { WebStateStore } from "./stateStore";
import { emptyState, WEB_LIMITS, WEB_SOURCE, type ExclusionReason, type PageResult, type WebConfig, type WebState } from "./types";

export type WebErrorCode = "flag_off" | "not_configured" | "source_disabled" | "rate_limited" | "invalid" | "ownership_required";
export class WebExternaError extends Error {
  constructor(public readonly code: WebErrorCode, message: string) { super(message); this.name = "WebExternaError"; }
}

export interface WebDeps {
  http: HttpClient;
  resolve: Resolver;
  store: KnowledgeStore;
  state: WebStateStore;
  enabled: () => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Pausa entre peticiones (las pruebas la ponen a 0). */
  delayMs?: number;
}

export interface PreviewPage {
  url: string; depth: number; status: "ok" | "excluded"; reason: ExclusionReason | null; title: string; lang: string | null;
  chars: number; hash: string; redactions: number; suspiciousLines: number; snippet: string;
  /** Qué ocurriría al importarla (solo para páginas «ok»). */
  change: SyncDecision | null;
}

export type ApplyBlock = "source_disabled" | null;
export interface ApplyReport {
  applied: boolean;
  blocked: ApplyBlock;
  counts: { create: number; update: number; unchanged: number; obsolete: number; reactivate: number; keepManualReview: number; failed: number };
  items: Array<{ url: string; action: SyncDecision | "failed"; title: string; reason: ExclusionReason | null }>;
}

const OBSOLETE_REASONS: ReadonlySet<ExclusionReason> = new Set<ExclusionReason>(["not_found", "robots", "noindex", "private_area", "login_form", "redirect_off_domain", "off_domain", "query_string"]);
const idOf = (e: KnowledgeEntry) => Number(e.id.replace(/^k:/, ""));
const toInput = (e: KnowledgeEntry): EntryInput => ({
  kind: e.kind, title: e.title, question: e.question, answer: e.answer, content: e.content, category: e.category, lang: e.lang, tags: e.tags, level: e.level,
  channels: e.channels, status: e.status, origin: e.origin, source: e.source, sourceRef: e.sourceRef, url: e.url, priority: e.priority, validFrom: e.validFrom,
  validUntil: e.validUntil, conflictKey: e.conflictKey, manualOverride: e.manualOverride, dynamic: e.dynamic, hash: e.hash,
});

/** Contenido web = DATO: solo texto documental, sin nivel, sin canales, pendiente de revisión. */
export function pageToDoc(p: PageResult, host: string): SourceDoc {
  return { sourceRef: p.url, kind: "info", title: p.title, content: p.text, category: host, lang: p.lang, tags: ["web_externa"], url: p.url };
}

export class WebExternaService {
  constructor(private readonly d: WebDeps) {}
  private now() { return (this.d.now ?? Date.now)(); }

  // ── Estado y configuración ──────────────────────────────────────────────────
  async status() {
    const [state, entries, sources] = await Promise.all([this.d.state.load(), this.d.store.list(), this.d.store.sources()]);
    const mine = entries.filter((e) => e.source === WEB_SOURCE);
    const since = this.now() - 86_400_000;
    return {
      flagEnabled: this.d.enabled(),
      sourceEnabled: sources.some((s) => s.source === WEB_SOURCE && s.enabled),
      config: state.config,
      limits: { maxPages: WEB_LIMITS.maxPages, maxDepth: WEB_LIMITS.maxDepth, maxRunsPerDay: WEB_LIMITS.maxRunsPerDay, maxSubdomains: WEB_LIMITS.maxSubdomains },
      runsToday: state.runs.filter((t) => t > since).length,
      imported: mine.filter((e) => e.status !== "obsolete").length,
      obsolete: mine.filter((e) => e.status === "obsolete").length,
      pages: mine.map((e) => ({ url: e.sourceRef ?? "", title: e.title, status: e.status, level: e.level, fetchedAt: state.pages[e.sourceRef ?? ""]?.fetchedAt ?? null, hash: e.hash })).slice(0, 200),
    };
  }

  async configure(input: { domain: string; subdomains?: string[]; confirmOwnership: boolean; maxPages?: number; maxDepth?: number }, actor: number | null): Promise<WebConfig> {
    if (input.confirmOwnership !== true) throw new WebExternaError("ownership_required", "Debes confirmar que el dominio es de tu empresa y autorizar la lectura de su contenido público.");
    if ((input.subdomains ?? []).length > WEB_LIMITS.maxSubdomains) throw new WebExternaError("invalid", `Máximo ${WEB_LIMITS.maxSubdomains} subdominios.`);
    let hosts;
    try { hosts = normalizeHosts(input.domain, input.subdomains ?? []); } catch (e) {
      if (e instanceof UrlRejected) throw new WebExternaError("invalid", e.message);
      throw e;
    }
    const clamp = (v: number | undefined, def: number, max: number, min: number) => Math.min(max, Math.max(min, Math.trunc(Number.isFinite(v) ? (v as number) : def)));
    const config: WebConfig = {
      domain: hosts.domain, subdomains: hosts.subdomains,
      maxPages: clamp(input.maxPages, WEB_LIMITS.defaultPages, WEB_LIMITS.maxPages, 1),
      maxDepth: clamp(input.maxDepth, WEB_LIMITS.defaultDepth, WEB_LIMITS.maxDepth, 0),
      confirmedOwnership: true, authorizedAt: this.now(), authorizedBy: actor,
    };
    const state = await this.d.state.load();
    await this.d.state.save({ ...state, config }, actor);
    return config;
  }

  // ── Núcleo de red ───────────────────────────────────────────────────────────
  private async gate(actor: number | null): Promise<{ config: WebConfig; state: WebState; ctx: CrawlContext }> {
    if (!this.d.enabled()) throw new WebExternaError("flag_off", "La importación de webs externas no está habilitada en esta instalación.");
    const state = await this.d.state.load();
    if (!state.config?.confirmedOwnership) throw new WebExternaError("not_configured", "Primero declara y confirma el dominio de tu web.");
    const now = this.now();
    const runs = state.runs.filter((t) => t > now - 86_400_000);
    if (runs.length >= WEB_LIMITS.maxRunsPerDay) throw new WebExternaError("rate_limited", `Límite alcanzado: ${WEB_LIMITS.maxRunsPerDay} lecturas de la web por día.`);
    if (runs.length && now - Math.max(...runs) < WEB_LIMITS.minGapMs) throw new WebExternaError("rate_limited", "Espera unos segundos antes de volver a leer la web.");
    // Se anota la ejecución ANTES de salir a la red (aunque falle, cuenta).
    const next: WebState = { ...state, runs: runs.concat(now) };
    await this.d.state.save(next, actor);
    const hosts = allowedHosts(state.config);
    const fetcher = new SafeFetcher({ http: this.d.http, resolve: this.d.resolve, hosts, sleep: this.d.sleep, delayMs: this.d.delayMs });
    return { config: state.config, state: next, ctx: { fetcher, hosts, now: () => this.now(), sleep: this.d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), robots: new Map() } };
  }

  private mine = async () => (await this.d.store.list()).filter((e) => e.source === WEB_SOURCE);

  async preview(actor: number | null): Promise<{ domain: string; stoppedBy: string; pages: PreviewPage[]; counts: Record<string, number> }> {
    const { config, ctx } = await this.gate(actor);
    const r = await crawl(ctx, { domain: config.domain, maxPages: config.maxPages, maxDepth: config.maxDepth });
    const existing = new Map((await this.mine()).map((e) => [e.sourceRef ?? "", e]));
    const pages: PreviewPage[] = r.pages.map((p) => {
      let change: SyncDecision | null = null;
      if (p.status === "ok") change = decideSync(existing.get(p.url) ?? null, { hash: docToInput(WEB_SOURCE, pageToDoc(p, new URL(p.url).hostname)).hash });
      return { url: p.url, depth: p.depth, status: p.status, reason: p.reason, title: p.title, lang: p.lang, chars: p.chars, hash: p.hash, redactions: p.redactions, suspiciousLines: p.suspiciousLines, snippet: p.text.slice(0, 280), change };
    });
    const counts: Record<string, number> = { ok: 0, excluded: 0 };
    for (const p of pages) { counts[p.status]++; if (p.reason) counts[p.reason] = (counts[p.reason] ?? 0) + 1; }
    return { domain: config.domain, stoppedBy: r.stoppedBy, pages, counts };
  }

  /** Importa las páginas indicadas (relee cada una desde la web: nunca se confía en texto enviado por el cliente). */
  async apply(urls: string[], actor: number | null): Promise<ApplyReport> {
    return this.run(urls, actor, "apply");
  }

  /** Relee todo lo importado (activo u obsoleto) y detecta cambios, retiradas y reapariciones. */
  async resync(actor: number | null): Promise<ApplyReport> {
    const urls = (await this.mine()).map((e) => e.sourceRef ?? "").filter(Boolean);
    return this.run(urls, actor, "resync");
  }

  private async run(rawUrls: string[], actor: number | null, mode: "apply" | "resync"): Promise<ApplyReport> {
    const blank = (blocked: ApplyBlock): ApplyReport => ({ applied: false, blocked, counts: { create: 0, update: 0, unchanged: 0, obsolete: 0, reactivate: 0, keepManualReview: 0, failed: 0 }, items: [] });
    if (!this.d.enabled()) throw new WebExternaError("flag_off", "La importación de webs externas no está habilitada en esta instalación.");
    if (!(await this.d.store.sources()).some((s) => s.source === WEB_SOURCE && s.enabled)) return blank("source_disabled");
    const { config, state, ctx } = await this.gate(actor);
    const hosts = allowedHosts(config);
    const urls: string[] = [];
    for (const u of rawUrls) {
      let k: string;
      try { k = canonicalPageUrl(assertAllowedUrl(u, hosts)); } catch { if (mode === "apply") throw new WebExternaError("invalid", "Una de las páginas no pertenece al dominio autorizado."); continue; }
      if (!urls.includes(k)) urls.push(k);
    }
    if (urls.length > config.maxPages) throw new WebExternaError("invalid", `Máximo ${config.maxPages} páginas por importación.`);

    const report = blank(null);
    const existing = new Map((await this.mine()).map((e) => [e.sourceRef ?? "", e]));
    const traces = { ...state.pages };
    const note = (url: string, action: ApplyReport["items"][number]["action"], title: string, reason: ExclusionReason | null = null) => { if (report.items.length < 300) report.items.push({ url, action, title, reason }); };
    let budgetHit = false;
    for (const url of urls) {
      if (budgetHit) { report.counts.failed++; note(url, "failed", "", "limit"); continue; }
      let page: PageResult;
      try { ({ page } = await readPage(ctx, url, 0)); } catch (e) {
        if (!(e instanceof RequestBudgetExceeded)) throw e;
        budgetHit = true; report.counts.failed++; note(url, "failed", "", "limit"); continue;
      }
      const cur = existing.get(url) ?? null;
      if (page.status === "excluded") {
        if (cur && page.reason && OBSOLETE_REASONS.has(page.reason) && cur.status !== "obsolete" && cur.status !== "archived" && cur.status !== "disabled") {
          await this.d.store.update(idOf(cur), { ...toInput(cur), status: "obsolete" }, actor);
          delete traces[url];
          report.counts.obsolete++; note(url, "obsolete", cur.title, page.reason);
        } else if (cur) { report.counts.failed++; note(url, "failed", cur.title, page.reason); }
        else { report.counts.failed++; note(url, "failed", "", page.reason); }
        continue;
      }
      const input = docToInput(WEB_SOURCE, pageToDoc(page, new URL(page.url).hostname));
      const d = decideSync(cur, { hash: input.hash });
      if (d === "unchanged") { report.counts.unchanged++; traces[url] = { hash: input.hash, fetchedAt: page.fetchedAt }; continue; }
      if (d === "keep_manual_flag_review") { report.counts.keepManualReview++; note(url, d, cur!.title); continue; }
      if (d === "create") await this.d.store.create(input, actor);
      else {
        const keep = cur!.status === "archived" || cur!.status === "disabled";
        const next: EntryInput = d === "update"
          ? { ...toInput(cur!), kind: input.kind, title: input.title, question: input.question, answer: input.answer, content: input.content, url: input.url, category: input.category, lang: input.lang, hash: input.hash, status: keep ? cur!.status : "pending_review" }
          : { ...toInput(cur!), status: keep ? cur!.status : "pending_review" };
        await this.d.store.update(idOf(cur!), next, actor);
      }
      if (d === "create") report.counts.create++; else if (d === "update") report.counts.update++; else report.counts.reactivate++;
      traces[url] = { hash: input.hash, fetchedAt: page.fetchedAt };
      note(url, d, input.title);
    }
    // Se conservan solo las trazas de URLs que siguen importadas.
    const live = new Set((await this.mine()).filter((e) => e.status !== "obsolete").map((e) => e.sourceRef ?? ""));
    for (const k of Object.keys(traces)) if (!live.has(k)) delete traces[k];
    await this.d.state.save({ ...(await this.d.state.load()), pages: traces }, actor);
    await this.d.store.markSourceSynced?.(WEB_SOURCE, "ok").catch(() => undefined);
    report.applied = true;
    return report;
  }

  /** Retira páginas concretas (pasan a obsoletas; no se borra nada y se pueden reactivar con una nueva lectura). No usa la red. */
  async retire(urls: string[], actor: number | null): Promise<{ retired: number }> {
    const want = new Set(urls.map((u) => { try { return canonicalPageUrl(new URL(u)); } catch { return u; } }));
    let retired = 0;
    const state = await this.d.state.load();
    for (const e of await this.mine()) {
      if (!e.sourceRef || !want.has(e.sourceRef) || e.status === "obsolete") continue;
      await this.d.store.update(idOf(e), { ...toInput(e), status: "obsolete" }, actor);
      delete state.pages[e.sourceRef];
      retired++;
    }
    await this.d.state.save({ ...emptyState(), ...state }, actor);
    return { retired };
  }
}
