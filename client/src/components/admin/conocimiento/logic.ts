/**
 * Lógica pura de la pantalla «Conocimiento de mi empresa» (sin React ni alias): mapeos estado→etiqueta, reglas de
 * visibilidad en lenguaje llano y validación del formulario. Se prueba en `server/conocimientoUi.test.ts`.
 */
import { KNOWLEDGE_LIMITS, EXTERNAL_CHANNELS, accessDecision, type KnowledgeEntry, type KnowledgeChannel, type KnowledgeChannelMode, type KnowledgeKind, type KnowledgeLevel, type KnowledgeStatus, type KnowledgeUse } from "../../../../../shared/knowledge";

export type UiTone = "success" | "warning" | "danger" | "info" | "neutral" | "brand";

export const LEGACY_SOURCE = "reception_legacy";

export const STATUS_TONE: Record<KnowledgeStatus, UiTone> = {
  draft: "neutral", pending_review: "warning", published: "success", disabled: "neutral", archived: "neutral", obsolete: "warning", error: "danger",
};
export const LEVEL_TONE: Record<KnowledgeLevel | "none", UiTone> = { public: "success", commercial: "info", internal: "warning", restricted: "danger", none: "warning" };

/** Entrada histórica de Reception: se ve, pero no se edita desde esta pantalla. */
export function isLegacy(e: { id: string; source: string }): boolean {
  return e.source === LEGACY_SOURCE || e.id.startsWith("r:");
}

/** El identificador numérico real de las entradas nuevas (las históricas no tienen). */
export function numericId(e: { id: string }): number | null {
  const m = /^k:(\d+)$/.exec(e.id) ?? /^(\d+)$/.exec(e.id);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

export type EntryAction = "publish" | "disable" | "archive" | "restore";

/** Acciones de estado disponibles. Publicar exige haber indicado quién puede ver la información. */
export function availableActions(e: { status: KnowledgeStatus; level: KnowledgeLevel | null; source: string; id: string }): EntryAction[] {
  if (isLegacy(e)) return [];
  switch (e.status) {
    case "published": return ["disable", "archive"];
    case "archived": return ["restore"];
    default: return ["publish", "archive"];
  }
}
export const canPublish = (e: { level: KnowledgeLevel | null }) => e.level != null;

/** Estado al que lleva cada acción («restore» vuelve a borrador para revisarlo antes de publicar). */
export const ACTION_TARGET: Record<EntryAction, KnowledgeStatus> = { publish: "published", disable: "disabled", archive: "archived", restore: "draft" };

export interface DraftForm {
  usage: KnowledgeUse;
  kind: KnowledgeKind;
  title: string;
  question: string;
  answer: string;
  content: string;
  category: string;
  lang: string;
  tags: string;
  level: KnowledgeLevel | "none";
  channels: KnowledgeChannel[];
  /** Distribución de contenido público: todos los canales (sin configurar) · solo los marcados · ninguno. */
  channelMode: KnowledgeChannelMode;
  url: string;
  validFrom: string;
  validUntil: string;
}

export const emptyForm = (kind: KnowledgeKind = "faq"): DraftForm => ({
  usage: "information", kind, title: "", question: "", answer: "", content: "", category: "", lang: "", tags: "", level: "none", channels: [], channelMode: "unset", url: "", validFrom: "", validUntil: "",
});

export type FormError = "title" | "question" | "answer" | "content" | "answerTooLong" | "contentTooLong" | "url" | "dates";

export function parseTags(raw: string): string[] {
  return Array.from(new Set(raw.split(/[,\n]/).map((t) => t.trim().toLowerCase().slice(0, KNOWLEDGE_LIMITS.tagMax)).filter(Boolean))).slice(0, KNOWLEDGE_LIMITS.tagsMax);
}

/** Fecha «yyyy-mm-dd» → milisegundos (inicio o fin del día en hora local); vacío → null. */
export function dateToMs(v: string, endOfDay = false): number | null {
  if (!v) return null;
  const [y, m, d] = v.split("-").map(Number);
  if (!y || !m || !d) return null;
  return (endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0)).getTime();
}
export function msToDate(ms: number | null | undefined): string {
  if (ms == null) return "";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function validateForm(f: DraftForm): FormError[] {
  const errs: FormError[] = [];
  if (!f.title.trim()) errs.push("title");
  if (f.kind === "faq") {
    if (!f.question.trim()) errs.push("question");
    if (!f.answer.trim()) errs.push("answer");
  } else if (!f.answer.trim() && !f.content.trim()) errs.push("content");
  if (f.answer.length > KNOWLEDGE_LIMITS.answerMax) errs.push("answerTooLong");
  if (f.content.length > KNOWLEDGE_LIMITS.contentMax) errs.push("contentTooLong");
  if (f.url.trim() && !/^https?:\/\//i.test(f.url.trim())) errs.push("url");
  const a = dateToMs(f.validFrom), b = dateToMs(f.validUntil, true);
  if (a != null && b != null && b < a) errs.push("dates");
  return errs;
}

/** Cuerpo para `knowledge.create` / `knowledge.update`. Los canales solo cuentan para «comercial». */
export function toPayload(f: DraftForm) {
  const faq = f.kind === "faq";
  return {
    usage: f.usage,
    kind: f.kind,
    title: f.title.trim(),
    question: faq ? f.question.trim() : f.question.trim() || null,
    answer: f.answer.trim() || null,
    content: f.content.trim() || null,
    category: f.category.trim() || null,
    lang: f.lang || null,
    tags: parseTags(f.tags),
    // En entrenamiento y confidencial la visibilidad la fija el servidor
    level: f.usage !== "information" || f.level === "none" ? null : f.level,
    ...channelPayload(f),
    url: f.url.trim() || null,
    validFrom: dateToMs(f.validFrom),
    validUntil: dateToMs(f.validUntil, true),
  };
}

/** Canales externos que usan HOY esta entrada (publicada, vigente, clasificada y autorizada para el canal). Misma política que el servidor. */
export function usedInChannels(e: KnowledgeEntry, now: number = Date.now()): KnowledgeChannel[] {
  return EXTERNAL_CHANNELS.filter((c) => accessDecision(e, { channel: c }, now).allowed);
}

/** Interno y restringido nunca se distribuyen: no se guardan canales. Comercial exige elegirlos; público admite todos / algunos / ninguno. */
export function channelPayload(f: Pick<DraftForm, "level" | "channels" | "channelMode"> & { usage?: KnowledgeUse }): { channels: KnowledgeChannel[]; channelMode: KnowledgeChannelMode } {
  const list = f.channels.filter((c) => EXTERNAL_CHANNELS.includes(c));
  if (f.usage === "confidential") return { channels: [], channelMode: "none" };
  if (f.usage === "training") return { channels: list, channelMode: list.length ? "selected" : "none" };
  if (f.level === "commercial") return { channels: list, channelMode: list.length ? "selected" : "unset" };
  if (f.level !== "public") return { channels: [], channelMode: "unset" };
  if (f.channelMode === "none") return { channels: [], channelMode: "none" };
  if (f.channelMode === "selected") return { channels: list, channelMode: list.length ? "selected" : "none" };
  return { channels: [], channelMode: "unset" };
}

export function toggleChannel(list: KnowledgeChannel[], c: KnowledgeChannel): KnowledgeChannel[] {
  return list.includes(c) ? list.filter((x) => x !== c) : [...list, c];
}

export interface SummaryLike { schema: { ready: boolean | null; missing: string[]; legacyReady: boolean | null } }
/** Estado de preparación técnica: «ready» sí, «missing» falta la migración, «unknown» no se pudo comprobar. */
export function schemaState(s: SummaryLike["schema"]): "ready" | "missing" | "unknown" {
  if (s.ready === true) return "ready";
  if (s.ready === false) return "missing";
  return "unknown";
}

export const SIM_DENY_KEYS = ["unclassified", "level", "channel_not_authorized", "status", "expired", "not_yet_valid", "archived", "dynamic_copy", "duplicate", "context_limit", "low_relevance", "superseded", "usage"] as const;
export const isKnownDeny = (r: string): boolean => (SIM_DENY_KEYS as readonly string[]).includes(r);

/** Etiqueta de una fuente: las conocidas se traducen; el resto se muestra tal cual. */
export function sourceKey(source: string): string | null {
  const base = source.split(":")[0];
  return ["manual", "reception_legacy", "studio", "catalog", "company", "studio_collections", "studio_catalog", "studio_global", "document", "web", "web_externa"].includes(base) ? base : null;
}

/** Estado de la última sincronización de una fuente → clave de texto («other» = se muestra tal cual). */
export function sourceStatusKey(status: string | null): "ok" | "source_disabled" | "read_failed" | "empty_extraction" | "blocked" | "other" {
  if (status == null) return "other";
  if (status === "ok") return "ok";
  if (status === "source_disabled" || status === "read_failed" || status === "blocked") return status;
  if (status.startsWith("empty_extraction")) return "empty_extraction";
  return "other";
}

/** Fuentes con descripción propia en la pantalla de Fuentes. */
export const DESCRIBED_SOURCES = ["studio", "catalog", "company", "studio_collections", "studio_catalog", "studio_global"] as const;
/** Fuentes automáticas que se previsualizan y sincronizan con previewSource y syncSource (todas salvo studio, que tiene su propio método). */
export type AutoSource = "catalog" | "company" | "studio_collections" | "studio_catalog" | "studio_global";

// ── Mejoras sugeridas ─────────────────────────────────────────────────────────
export const IMPROVEMENT_TYPES = ["faq_gap", "company_incomplete", "contradiction", "outdated", "new_qa", "employee"] as const;
export type ImprovementTypeUi = (typeof IMPROVEMENT_TYPES)[number];
export const IMPROVEMENT_TONE: Record<ImprovementTypeUi, UiTone> = { faq_gap: "warning", company_incomplete: "info", contradiction: "danger", outdated: "warning", new_qa: "brand", employee: "neutral" };

/** Filtra por tipo (o todos) sin tocar el original. */
export function filterImprovements<T extends { type: string }>(list: readonly T[], type: ImprovementTypeUi | "all"): T[] {
  return type === "all" ? list.slice() : list.filter((i) => i.type === type);
}

export type ApproveError = "question" | "answer" | "answerTooLong";
export function validateApprove(f: { question: string; answer: string }): ApproveError[] {
  const e: ApproveError[] = [];
  if (!f.question.trim()) e.push("question");
  if (!f.answer.trim()) e.push("answer");
  if (f.answer.length > KNOWLEDGE_LIMITS.answerMax) e.push("answerTooLong");
  return e;
}
export const validateProposal = (f: { title: string }): Array<"title"> => (f.title.trim() ? [] : ["title"]);

/** Motivo de «outdated» («expired», «stale», «legacy_term:Nombre») → clave y dato. */
export function parseOutdated(detail: string | null): { reason: "expired" | "stale" | "legacy_term"; term: string | null } {
  const [r, ...rest] = (detail ?? "").split(":");
  return { reason: r === "expired" || r === "legacy_term" ? r : "stale", term: rest.join(":") || null };
}
export const CORE_KIND_KEYS = ["contact", "schedule", "location", "policy"] as const;

// ── Simulador por canal ───────────────────────────────────────────────────────
/** Los cuatro consumidores. «audience»: público (nunca ve interno/restringido) o interno (equipo autenticado). */
export const SIM_CHANNELS = [
  { id: "whatsapp_ai", channel: "whatsapp", audience: "public" },
  { id: "reception_ai", channel: "voice", audience: "public" },
  { id: "web_chat", channel: "web_chat", audience: "public" },
  { id: "copilot", channel: "copilot", audience: "internal" },
] as const satisfies ReadonlyArray<{ id: string; channel: KnowledgeChannel; audience: "public" | "internal" }>;
export type SimChannelId = (typeof SIM_CHANNELS)[number]["id"];
export const simChannel = (id: SimChannelId) => SIM_CHANNELS.find((c) => c.id === id)!;

/**
 * Número escrito en español o alemán («1.000», «1.000,50», «12,5»; también «12.5»). null si no es un número o se puede leer de
 * dos maneras («1,000», «0.500»): nunca se adivina una cifra comercial.
 */
export function parseDecimal(text: string): number | null {
  const s = text.trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d{1,2})?$/.test(s)) return Number(s.replace(/\./g, "").replace(",", "."));
  return /^\d+[.,]\d{1,2}$/.test(s) ? Number(s.replace(",", ".")) : null;
}
