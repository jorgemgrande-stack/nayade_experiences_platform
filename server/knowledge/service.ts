/**
 * Casos de uso de Elephant Knowledge, con el almacén inyectado (pruebas sin BD). El conocimiento pertenece a la empresa:
 * gestionarlo NO exige licencia de ningún asistente. Los consumidores (WhatsApp AI, Reception AI, Elea, Copilot…) lo piden
 * mediante `forConsumer`, que aplica la política de acceso ANTES de recuperar y devuelve un estado explícito.
 */
import {
  KNOWLEDGE_KINDS, KNOWLEDGE_LEVELS, KNOWLEDGE_LIMITS, KNOWLEDGE_STATUSES, KNOWLEDGE_USES, EXTERNAL_CHANNELS, applyUseRules, channelModeOf, usageOf, type KnowledgeUse, type KnowledgeChannelMode, SOURCE_CHANGED_TAG, accessDecision, allowedLevels, isExternal, contentHash, deriveState, detectConflicts,
  renderKnowledgeBlock, retrieveKnowledge, type KnowledgeChannel, type KnowledgeConsumer, type KnowledgeEntry, type KnowledgeLevel, type KnowledgeResult,
  type KnowledgeStatus, type RetrieveResult, type Retrieved,
} from "../../shared/knowledge";
import { isGuideArtifact } from "../../shared/knowledgeGuide";
import { isRuleArtifact } from "../../shared/commercialRules";
import { tariffAnswer, tariffEntry, type Tariff } from "./commercial";
import { KnowledgeNotInstalled, type EntryInput, type KnowledgeStore } from "./store";
import { KNOWN_LEGACY_TERMS } from "./pilot/pilot";
import { CHANNELS_BY_ASSISTANT, channelOverview, type ChannelOverview } from "./channelOverview";
import { KNOWLEDGE_CONSUMERS } from "./flags";
import type { SemanticSearch } from "./semantic/engine";

export class KnowledgeError extends Error {
  constructor(public readonly code: "invalid_input" | "not_found" | "forbidden", message: string) {
    super(message);
    this.name = "KnowledgeError";
  }
}
const invalid = (m: string) => new KnowledgeError("invalid_input", m);
/** Guías, casos y reglas comerciales: tienen su propia pantalla y ninguna operación genérica los ve. */
const isHiddenArtifact = (e: { source: string }) => isGuideArtifact(e) || isRuleArtifact(e);

export interface DraftInput {
  usage?: KnowledgeUse;
  kind: EntryInput["kind"];
  title: string;
  question?: string | null;
  answer?: string | null;
  content?: string | null;
  category?: string | null;
  lang?: string | null;
  tags?: string[];
  level?: KnowledgeLevel | null;
  channels?: KnowledgeChannel[];
  channelMode?: KnowledgeChannelMode;
  url?: string | null;
  priority?: number;
  validFrom?: number | null;
  validUntil?: number | null;
}

const clean = (s: string | null | undefined, max: number) => (s == null ? null : s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max) || null);

/** Valida y normaliza la entrada de una persona. Lo escrito a mano nace como `manual` y con corrección protegida. */
export function buildInput(d: DraftInput, base?: Partial<EntryInput>): EntryInput {
  if (!KNOWLEDGE_KINDS.includes(d.kind)) throw invalid("Tipo de contenido no válido.");
  const title = clean(d.title, KNOWLEDGE_LIMITS.titleMax);
  if (!title) throw invalid("El título es obligatorio.");
  const question = clean(d.question, KNOWLEDGE_LIMITS.questionMax);
  const answer = clean(d.answer, KNOWLEDGE_LIMITS.answerMax);
  const content = clean(d.content, KNOWLEDGE_LIMITS.contentMax);
  if (d.kind === "faq" && (!question || !answer)) throw invalid("Una pregunta frecuente necesita pregunta y respuesta.");
  if (!answer && !content) throw invalid("Añade el contenido o la respuesta.");
  if (d.level != null && !KNOWLEDGE_LEVELS.includes(d.level)) throw invalid("Nivel de visibilidad no válido.");
  const channels = Array.from(new Set(d.channels ?? [])).filter((c) => EXTERNAL_CHANNELS.includes(c));
  const channelMode = normalizeChannelMode(d.channelMode, channels);
  const tags = Array.from(new Set((d.tags ?? []).map((t) => t.trim().toLowerCase().slice(0, KNOWLEDGE_LIMITS.tagMax)).filter(Boolean))).slice(0, KNOWLEDGE_LIMITS.tagsMax);
  if (d.url && !/^https?:\/\//i.test(d.url)) throw invalid("El enlace debe empezar por http:// o https://.");
  if (d.validFrom != null && d.validUntil != null && d.validUntil < d.validFrom) throw invalid("La caducidad no puede ser anterior al inicio de vigencia.");
  const usage = d.usage ?? base?.usage ?? "information";
  if (!KNOWLEDGE_USES.includes(usage)) throw invalid("Uso del contenido no válido.");
  return applyUseRules<EntryInput>({
    usage, kind: d.kind, title, question, answer, content, category: clean(d.category, 80), lang: clean(d.lang, 8), tags, level: d.level ?? null, channels: channelMode === "none" ? [] : channels, channelMode,
    status: base?.status ?? "draft", origin: base?.origin ?? "manual", source: base?.source ?? "manual", sourceRef: base?.sourceRef ?? null,
    url: clean(d.url, 500), priority: Math.max(-3, Math.min(3, Math.trunc(d.priority ?? 0))), validFrom: d.validFrom ?? null, validUntil: d.validUntil ?? null,
    conflictKey: base?.conflictKey ?? null, manualOverride: true, dynamic: base?.dynamic ?? false,
    hash: contentHash([title, question, answer, content]),
  });
}

/** «unset» solo con lista vacía; «selected» sin canales equivale a «ningún asistente» (nunca a «todos»). */
export function normalizeChannelMode(mode: KnowledgeChannelMode | undefined, channels: readonly KnowledgeChannel[]): KnowledgeChannelMode {
  if (mode === "none") return "none";
  if (mode === "selected") return channels.length ? "selected" : "none";
  if (mode === "unset") return "unset";
  return channels.length ? "selected" : "unset";
}

const toInput = (e: KnowledgeEntry): EntryInput => ({
  usage: usageOf(e), kind: e.kind, title: e.title, question: e.question, answer: e.answer, content: e.content, category: e.category, lang: e.lang, tags: e.tags, level: e.level,
  channels: e.channels, channelMode: channelModeOf(e), status: e.status, origin: e.origin, source: e.source, sourceRef: e.sourceRef, url: e.url, priority: e.priority, validFrom: e.validFrom,
  validUntil: e.validUntil, conflictKey: e.conflictKey, manualOverride: e.manualOverride, dynamic: e.dynamic, hash: e.hash,
});

export interface Summary {
  schema: { ready: boolean | null; missing: string[]; legacyReady: boolean | null };
  total: number;
  byStatus: Record<string, number>;
  byLevel: Record<string, number>;
  unclassified: number;
  pendingReview: number;
  conflicts: number;
  legacyCount: number;
  lastUpdatedAt: number | null;
}

/**
 * Las entradas antiguas de Reception no tienen canal ni nivel propios: solo siguen llegando a quien ya las usaba (Reception AI
 * y WhatsApp AI). Un asistente posterior no las recibe (decisión de Dirección, 29/12/2026).
 */
const LEGACY = "reception_legacy";
const NEW_ASSISTANTS: ReadonlySet<string> = new Set(["elea", "voice-tool", "copilot"]);
const NEW_CONSUMERS: ReadonlySet<string> = new Set(["elea", "voice_tool", "copilot"]);

/** Tope del texto de tarifas dentro de una respuesta. */
const TARIFF_MAX_CHARS = 700;
/** Lo que se espera por las tarifas: la voz dispone de 1,5 s en total y sin ellas la respuesta documental sigue valiendo. */
const TARIFF_WAIT_MS = 700;

export class KnowledgeService {
  constructor(private readonly store: KnowledgeStore, private readonly now: () => number = Date.now, private readonly tariffs?: () => Promise<Tariff[]>, private readonly semantic?: SemanticSearch) {}

  /** Tarifas vigentes que responden a la consulta (dato en vivo, no una entrada guardada). Cualquier fallo: ninguna. */
  private async liveHit(query: string, maxChars: number): Promise<Retrieved | null> {
    if (!this.tariffs) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const late = new Promise<Tariff[]>((resolve) => { timer = setTimeout(() => resolve([]), TARIFF_WAIT_MS); });
      const text = tariffAnswer(await Promise.race([this.tariffs(), late]), query, Math.min(maxChars, TARIFF_MAX_CHARS));
      return text ? { entry: tariffEntry(text, this.now()), score: 100, reasons: ["tarifas vigentes"] } : null;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** La recuperación de siempre con las tarifas en vivo por delante, cuando la pregunta va de eso. */
  private async retrieve(entries: readonly KnowledgeEntry[], query: string, consumer: KnowledgeConsumer, opts: { lang?: string | null; limit?: number; maxChars?: number; live?: boolean }): Promise<RetrieveResult> {
    // Apagada la búsqueda por significado, `pending` es null y el recorrido es el de siempre
    const pending = this.semantic?.similarities(entries, query, consumer, this.now()) ?? null;
    // Encendida, las tarifas se piden a la vez para que las dos esperas no se sumen
    const early = pending && opts.live !== false ? this.liveHit(query, opts.maxChars ?? 3000) : null;
    const semantic = pending ? await pending : null;
    const r = retrieveKnowledge(entries, query, consumer, { now: this.now(), ...opts, ...(semantic ? { semantic } : {}) });
    const live = opts.live === false ? null : await (early ?? this.liveHit(query, opts.maxChars ?? 3000));
    return live ? { ...r, hits: [live, ...r.hits].slice(0, Math.max(1, opts.limit ?? 6)), insufficient: false, needsDetail: false } : r;
  }

  /** Todo lo conocido de la empresa: entradas nuevas más el conocimiento histórico de Reception (solo lectura). */
  private async all(): Promise<{ entries: KnowledgeEntry[]; installed: boolean }> {
    let entries: KnowledgeEntry[] = [];
    let installed = true;
    try { entries = await this.store.list(); } catch (e) { if (e instanceof KnowledgeNotInstalled) installed = false; else throw e; }
    // La guía, los casos y las reglas comerciales no son conocimiento: ni listas, ni cifras, ni fuentes, ni consumidores.
    return { entries: [...entries.filter((e) => !isHiddenArtifact(e)), ...(await this.store.legacy())], installed };
  }

  /** Lo que un canal puede llegar a ver: WhatsApp no recibe lo heredado que la empresa excluyó. */
  private async forChannel(consumer: KnowledgeConsumer): Promise<KnowledgeEntry[]> {
    const all = (await this.all()).entries;
    const entries = NEW_ASSISTANTS.has(consumer.assistant ?? "") ? all.filter((e) => e.source !== LEGACY) : all;
    if (consumer.channel !== "whatsapp" || !this.store.whatsappExcluded) return entries;
    const excluded = new Set(await this.store.whatsappExcluded());
    return excluded.size ? entries.filter((e) => !excluded.has(e.id)) : entries;
  }

  /** Qué puede recibir cada asistente ahora mismo (cifras y fuentes, sin contenido). */
  async channels(): Promise<Array<ChannelOverview & { consumer: (typeof KNOWLEDGE_CONSUMERS)[number]; excluded: number; withheld: number }>> {
    const { entries } = await this.all();
    const excluded = new Set(this.store.whatsappExcluded ? await this.store.whatsappExcluded() : []);
    return KNOWLEDGE_CONSUMERS.map((consumer) => {
      const older = NEW_CONSUMERS.has(consumer);
      const own = older ? entries.filter((e) => e.source !== LEGACY) : consumer === "whatsapp" && excluded.size ? entries.filter((e) => !excluded.has(e.id)) : entries;
      const gone = entries.length - own.length;
      return { consumer, excluded: older ? 0 : gone, withheld: older ? gone : 0, ...channelOverview(own, CHANNELS_BY_ASSISTANT[consumer], this.now()) };
    });
  }

  /** Antes de la migración 0121 solo existe la información: el resto se rechaza con un motivo legible. */
  private async assertUsage(usage: KnowledgeUse) {
    if (usage !== "information" && this.store.supportsUsage && !(await this.store.supportsUsage())) {
      throw invalid("El entrenamiento de asistentes todavía no está disponible para tu empresa.");
    }
  }

  async usageReady(): Promise<boolean> {
    return this.store.supportsUsage ? this.store.supportsUsage() : true;
  }

  async list(f: { usage?: KnowledgeUse; status?: KnowledgeStatus; kind?: string; level?: KnowledgeLevel | "none"; search?: string; source?: string } = {}) {
    const { entries } = await this.all();
    const q = (f.search ?? "").trim().toLowerCase();
    return entries.filter((e) =>
      (!f.usage || usageOf(e) === f.usage) && (!f.status || e.status === f.status) && (!f.kind || e.kind === f.kind) && (!f.source || e.source === f.source) &&
      (!f.level || (f.level === "none" ? e.level == null : e.level === f.level)) &&
      (!q || `${e.title} ${e.question ?? ""} ${e.answer ?? ""} ${e.tags.join(" ")}`.toLowerCase().includes(q)));
  }

  async summary(): Promise<Summary> {
    const schema = await this.store.schema();
    const { entries } = await this.all();
    const count = (k: (e: KnowledgeEntry) => string) => entries.reduce<Record<string, number>>((m, e) => ((m[k(e)] = (m[k(e)] ?? 0) + 1), m), {});
    return {
      schema, total: entries.length, byStatus: count((e) => e.status), byLevel: count((e) => e.level ?? "none"),
      unclassified: entries.filter((e) => e.level == null).length, pendingReview: entries.filter((e) => e.status === "pending_review").length,
      conflicts: detectConflicts(entries.filter((e) => e.status === "published")).filter((c) => !c.winnerId).length,
      legacyCount: entries.filter((e) => e.source === "reception_legacy").length,
      lastUpdatedAt: entries.reduce<number | null>((m, e) => (m == null || e.updatedAt > m ? e.updatedAt : m), null),
    };
  }

  /** Información que conviene revisar: caducada, sin actualizar en un año, o con denominaciones anteriores. Solo lectura. */
  async review(): Promise<Array<{ id: string; title: string; reason: "expired" | "stale" | "legacy_term"; detail: string | null }>> {
    const { entries } = await this.all();
    const now = this.now();
    const yearAgo = now - 365 * 24 * 3600 * 1000;
    const out: Array<{ id: string; title: string; reason: "expired" | "stale" | "legacy_term"; detail: string | null }> = [];
    for (const e of entries) {
      if (e.status === "archived" || e.status === "obsolete") continue;
      if (e.validUntil != null && e.validUntil < now) { out.push({ id: e.id, title: e.title, reason: "expired", detail: null }); continue; }
      const text = [e.title, e.question, e.answer, e.content].filter(Boolean).join(" ").toLowerCase();
      const term = KNOWN_LEGACY_TERMS.find((t) => text.includes(t.term.toLowerCase()));
      if (term) { out.push({ id: e.id, title: e.title, reason: "legacy_term", detail: term.term }); continue; }
      if (e.status === "published" && e.updatedAt < yearAgo && e.source !== "reception_legacy") out.push({ id: e.id, title: e.title, reason: "stale", detail: null });
    }
    return out.slice(0, 100);
  }

  async create(d: DraftInput, actor: number | null) {
    const input = buildInput(d);
    await this.assertUsage(input.usage!);
    return { id: await this.store.create(input, actor) };
  }

  private async mustGet(id: number) {
    const e = await this.store.get(id);
    // Sus identificadores tampoco sirven en las acciones genéricas: se gestionan solo en su pantalla.
    if (!e || isHiddenArtifact(e)) throw new KnowledgeError("not_found", "No existe esa entrada de conocimiento.");
    return e;
  }

  /** Una edición humana de una entrada importada la protege de futuras sincronizaciones (manualOverride). */
  async update(id: number, d: DraftInput, actor: number | null) {
    const cur = await this.mustGet(id);
    // El idioma forma parte de la identidad de lo importado (fuente + referencia + idioma): editarlo a mano no puede cambiarla, o la
    // siguiente sincronización no reconocería la entrada, la duplicaría y perdería la protección de la corrección manual.
    const next = buildInput(cur.sourceRef ? { ...d, lang: cur.lang } : d, { usage: usageOf(cur), status: cur.status, origin: cur.origin, source: cur.source, sourceRef: cur.sourceRef, conflictKey: cur.conflictKey, dynamic: cur.dynamic });
    if (next.status === "published" && next.level == null) throw invalid("Para publicar hay que indicar quién puede ver esta información.");
    await this.assertUsage(next.usage!);
    await this.store.update(id, next, actor);
  }

  /**
   * Cambios de estado. Publicar exige clasificación explícita: nada sin clasificar llega a un asistente, y un contenido
   * propuesto por IA o importado solo se publica con esta acción humana.
   */
  async setStatus(id: number, status: KnowledgeStatus, actor: number | null) {
    if (!KNOWLEDGE_STATUSES.includes(status)) throw invalid("Estado no válido.");
    const cur = await this.mustGet(id);
    if (status === "published" && cur.level == null) throw invalid("Antes de publicar, indica quién puede ver esta información.");
    await this.store.update(id, { ...toInput(cur), status }, actor);
  }

  async classify(id: number, level: KnowledgeLevel, channels: KnowledgeChannel[], actor: number | null, channelMode?: KnowledgeChannelMode) {
    if (!KNOWLEDGE_LEVELS.includes(level)) throw invalid("Nivel de visibilidad no válido.");
    const cur = await this.mustGet(id);
    await this.store.update(id, applyUseRules<EntryInput>({ ...toInput(cur), level, ...(() => { const ch = Array.from(new Set(channels)).filter((c) => EXTERNAL_CHANNELS.includes(c)); const m = normalizeChannelMode(channelMode, ch); return { channels: m === "none" ? [] : ch, channelMode: m }; })(), manualOverride: true }), actor);
  }

  async versions(id: number) {
    const e = await this.store.get(id);
    return e && isHiddenArtifact(e) ? [] : this.store.versions(id);
  }
  /** Fuentes conocidas siempre visibles (desactivadas si aún no hay fila): así se pueden activar sin tocar la base de datos. */
  async sources() {
    const rows = await this.store.sources();
    const known = ["studio", "catalog", "company", "studio_collections", "studio_catalog", "studio_global", "web_externa"];
    const extra = known.filter((k) => !rows.some((r) => r.source === k)).map((k) => ({ source: k, enabled: false, lastSyncAt: null, lastStatus: null }));
    const { entries } = await this.all();
    return [...rows, ...extra].sort((a, b) => a.source.localeCompare(b.source)).map((r) => {
      const own = entries.filter((e) => e.source === r.source);
      return {
        ...r,
        /** Qué hay ahora mismo en la base procedente de esta fuente. */
        counts: {
          total: own.length, pending: own.filter((e) => e.status === "pending_review").length, published: own.filter((e) => e.status === "published").length,
          obsolete: own.filter((e) => e.status === "obsolete").length, changedAtSource: own.filter((e) => e.tags.includes(SOURCE_CHANGED_TAG)).length,
        },
        /** Fuentes con sincronización propia en esta pantalla (los documentos se gestionan en su pestaña). */
        syncable: known.includes(r.source),
      };
    });
  }

  /** Procedencia de una entrada: de dónde viene, cuándo se actualizó y en qué estado está la fuente. Solo lectura. */
  async provenance(rawId: string) {
    const { entries } = await this.all();
    const e = entries.find((x) => x.id === rawId);
    if (!e) throw new KnowledgeError("not_found", "No existe esa entrada de conocimiento.");
    const src = (await this.store.sources()).find((s) => s.source === e.source) ?? null;
    return {
      id: e.id, title: e.title, source: e.source, sourceRef: e.sourceRef, origin: e.origin, lang: e.lang, url: e.url, status: e.status, level: e.level,
      updatedAt: e.updatedAt, version: e.version, manualOverride: e.manualOverride, changedAtSource: e.tags.includes(SOURCE_CHANGED_TAG), conflictKey: e.conflictKey, dynamic: e.dynamic,
      sourceEnabled: src ? src.enabled : null, sourceLastSyncAt: src?.lastSyncAt ?? null, sourceLastStatus: src?.lastStatus ?? null,
    };
  }
  setSourceEnabled(source: string, enabled: boolean, actor: number | null) {
    // Solo nombres de fuente: la base compara sin distinguir mayúsculas ni acentos, y en la misma tabla viven otros ajustes
    if (!/^[a-z][a-z0-9_]{0,59}$/.test(source)) throw invalid("Nombre de fuente no válido.");
    return this.store.setSourceEnabled(source, enabled, actor);
  }

  /** Simulador: misma política y misma recuperación que usa el consumidor real; sin modelo de chat (ver semantic/). */
  async simulate(query: string, consumer: KnowledgeConsumer, opts: { lang?: string | null } = {}) {
    const entries = await this.forChannel(consumer);
    const r = await this.retrieve(entries, query, consumer, { lang: opts.lang });
    const byId = new Map(entries.map((e) => [e.id, e]));
    return {
      insufficient: r.insufficient,
      hits: r.hits.map((h) => ({ id: h.entry.id, title: h.entry.title, source: h.entry.source, level: h.entry.level, usage: usageOf(h.entry), updatedAt: h.entry.updatedAt, score: Math.round(h.score * 10) / 10, reasons: h.reasons.slice(0, 6), text: h.entry.answer ?? h.entry.content ?? "" })),
      // Solo se explica el descarte con títulos de lo que el consumidor SÍ está autorizado a ver; lo restringido se resume sin detalle.
      dropped: r.dropped.map((d) => {
        const e = byId.get(d.id);
        const visible = e ? accessDecision(e, consumer, this.now()).allowed || ["expired", "not_yet_valid", "status", "archived", "usage"].includes(d.reason) : false;
        return { reason: d.reason, title: visible && e && (e.level !== "restricted" && e.level !== "internal" || consumer.channel === "admin") ? e.title : null };
      }),
      conflicts: r.conflicts.map((c) => ({ key: c.key, rule: c.rule, resolved: !!c.winnerId })),
      considered: r.considered,
      /** Política aplicada: qué niveles puede ver este canal (los externos nunca ven interno ni restringido). */
      policy: { external: isExternal(consumer), levels: allowedLevels(consumer) as KnowledgeLevel[] },
      /** Fuentes y documentos que intervienen en lo recuperado. */
      sources: Array.from(r.hits.reduce((m, h) => m.set(h.entry.source.split(":")[0], (m.get(h.entry.source.split(":")[0]) ?? 0) + 1), new Map<string, number>()).entries()).map(([source, count]) => ({ source, count })),
      documents: r.hits.filter((h) => h.entry.source.startsWith("document")).map((h) => ({ id: h.entry.id, title: h.entry.title })),
      /** Qué falta: sin evidencia, distingue «no hay nada que este canal pueda ver» de «hay información pero no responde a la pregunta». */
      missing: r.insufficient ? (entries.some((e) => accessDecision(e, consumer, this.now()).allowed) ? "no_match" : "nothing_accessible") : null,
      droppedByReason: r.dropped.reduce<Record<string, number>>((m, d) => ((m[d.reason] = (m[d.reason] ?? 0) + 1), m), {}),
    };
  }

  /** Lo que recibe un asistente: estado explícito + bloque ya filtrado. Un fallo técnico NUNCA se convierte en texto improvisado. */
  async forConsumer(consumer: KnowledgeConsumer, query: string, opts: { lang?: string | null; limit?: number; maxChars?: number; live?: boolean } = {}): Promise<KnowledgeResult & { retrieval: RetrieveResult | null }> {
    try {
      const schema = await this.store.schema();
      const entries = await this.forChannel(consumer);
      const r = await this.retrieve(entries, query, consumer, opts);
      const usable = entries.filter((e) => usageOf(e) === "information");
      const published = usable.filter((e) => e.status === "published");
      const usableTotal = published.filter((e) => accessDecision(e, consumer, this.now()).allowed).length;
      const stale = published.filter((e) => e.validUntil != null && e.validUntil < this.now()).length;
      const live = r.hits.some((h) => h.entry.source === "live_tariffs") ? 1 : 0;
      const state = deriveState({ schemaReady: schema.ready === false && schema.legacyReady ? true : schema.ready, total: usable.length + live, usable: usableTotal + live, staleCount: stale, conflicts: r.conflicts.filter((c) => !c.winnerId).length });
      const notes: string[] = [];
      if (r.insufficient) notes.push("sin evidencia suficiente para la consulta");
      return { state, block: r.hits.length ? renderKnowledgeBlock(r.hits) : "", notes, sources: Array.from(new Set(r.hits.map((h) => h.entry.source))), retrieval: r };
    } catch (e) {
      return { state: "error", block: "", notes: [e instanceof Error ? e.message.slice(0, 160) : "error"], sources: [], retrieval: null };
    }
  }
}
