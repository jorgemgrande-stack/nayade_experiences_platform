/**
 * Sincronización incremental e idempotente de una fuente automática («catalog», «company»…) hacia Elephant Knowledge.
 *
 *  - Lo nuevo nace `imported` + `pending_review` + nivel NULL (sin clasificar): nada llega a un asistente hasta que una persona lo apruebe.
 *  - La decisión por entrada la toma `decideSync` (dominio puro): una corrección manual nunca se sobrescribe; las bajas pasan a `obsolete`.
 *  - `preview` calcula el plan sin escribir. `apply` solo escribe si la fuente está activada en knowledge_sources (nace desactivada).
 *  - Si el lector falla NO se da de baja nada: un fallo de lectura no equivale a «la fuente está vacía».
 */
import { contentHash, decideSync, SOURCE_CHANGED_TAG, type KnowledgeEntry, type SyncDecision } from "../../../shared/knowledge";
import { KNOWLEDGE_LIMITS } from "../../../shared/knowledge";
import type { EntryInput, KnowledgeStore } from "../store";

/** Lo que una fuente propone: solo contenido documental. Nivel, canales, estado y origen los pone la sincronización. */
export interface SourceDoc {
  sourceRef: string;
  kind: EntryInput["kind"];
  title: string;
  question?: string | null;
  answer?: string | null;
  content?: string | null;
  category?: string | null;
  lang?: string | null;
  tags?: string[];
  url?: string | null;
  conflictKey?: string | null;
  /** Solo si el texto contiene un dato dinámico copiado (las fuentes de este módulo no copian ninguno). */
  dynamic?: boolean;
}

export type SyncMode = "preview" | "apply";

export interface SyncChange {
  sourceRef: string;
  title: string;
  decision: SyncDecision;
  /** Primeras líneas del contenido propuesto (vista previa). */
  excerpt?: string;
}

export interface SyncReport {
  source: string;
  mode: SyncMode;
  /** `apply` pedido pero la fuente está desactivada: se devuelve el plan sin escribir. */
  applied: boolean;
  skippedReason: "source_disabled" | "read_failed" | null;
  /** Código controlado (ver `ReadErrorCode`), nunca un mensaje del motor. */
  error: ReadErrorCode | null;
  counts: Record<SyncDecision, number>;
  changes: SyncChange[];
  /** Entradas con corrección manual cuya fuente ha cambiado: se conservan y quedan señaladas para revisión. */
  needsReview: string[];
}

const emptyCounts = (): Record<SyncDecision, number> => ({ create: 0, update: 0, unchanged: 0, keep_manual_flag_review: 0, obsolete: 0, reactivate: 0 });

const cut = (s: string | null | undefined, max: number) => {
  const t = (s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  return t ? t.slice(0, max) : null;
};

export function docToInput(source: string, d: SourceDoc): EntryInput {
  const title = cut(d.title, KNOWLEDGE_LIMITS.titleMax) ?? d.sourceRef;
  const question = cut(d.question, KNOWLEDGE_LIMITS.questionMax);
  const answer = cut(d.answer, KNOWLEDGE_LIMITS.answerMax);
  const content = cut(d.content, KNOWLEDGE_LIMITS.contentMax);
  const url = d.url && /^https?:\/\//i.test(d.url) ? d.url.slice(0, 500) : null;
  const category = cut(d.category, 80);
  const lang = cut(d.lang, 8);
  return {
    kind: d.kind, title, question, answer, content, category, lang,
    tags: (d.tags ?? []).slice(0, KNOWLEDGE_LIMITS.tagsMax), level: null, channels: [], status: "pending_review", origin: "imported",
    source, sourceRef: d.sourceRef, url, priority: 0, validFrom: null, validUntil: null, conflictKey: d.conflictKey ?? null,
    manualOverride: false, dynamic: d.dynamic === true,
    hash: contentHash([title, question, answer, content, category, url, lang]),
  };
}

const entryToInput = (e: KnowledgeEntry): EntryInput => ({
  kind: e.kind, title: e.title, question: e.question, answer: e.answer, content: e.content, category: e.category, lang: e.lang, tags: e.tags, level: e.level,
  channels: e.channels, status: e.status, origin: e.origin, source: e.source, sourceRef: e.sourceRef, url: e.url, priority: e.priority, validFrom: e.validFrom,
  validUntil: e.validUntil, conflictKey: e.conflictKey, manualOverride: e.manualOverride, dynamic: e.dynamic, hash: e.hash,
});

const idOf = (e: KnowledgeEntry) => Number(e.id.replace(/^k:/, ""));

/** Códigos controlados de un fallo de lectura: es lo único que sale al cliente (nunca el mensaje del motor, SQL ni tablas). */
export type ReadErrorCode = "not_installed" | "permission_denied" | "temporary" | "read_error";

function causeChain(e: unknown): any[] {
  const out: any[] = [];
  for (let x: any = e, n = 0; x && typeof x === "object" && n < 6; x = x.cause, n++) out.push(x);
  return out;
}

/** Tabla inexistente SOLO con evidencia del motor (ER_NO_SUCH_TABLE / errno 1146, también envuelta en `cause`). Un mensaje suelto con «doesn't exist» no basta. */
export function isMissingTableError(e: unknown): boolean {
  return causeChain(e).some((x) => x.code === "ER_NO_SUCH_TABLE" || x.errno === 1146);
}

const DENIED_CODES = new Set(["ER_TABLEACCESS_DENIED_ERROR", "ER_COLUMNACCESS_DENIED_ERROR", "ER_DBACCESS_DENIED_ERROR", "ER_ACCESS_DENIED_ERROR"]);
const DENIED_ERRNO = new Set([1044, 1045, 1142, 1143]);
const TEMP_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE", "PROTOCOL_CONNECTION_LOST", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "ER_CON_COUNT_ERROR", "ER_SERVER_SHUTDOWN"]);
const TEMP_ERRNO = new Set([1205, 1213, 1040, 1053]);

/** Clasifica un fallo de lectura en un código controlado. */
export function classifyReadError(e: unknown): ReadErrorCode {
  if (isMissingTableError(e)) return "not_installed";
  const c = causeChain(e);
  if (c.some((x) => DENIED_CODES.has(x.code) || DENIED_ERRNO.has(x.errno))) return "permission_denied";
  if (c.some((x) => TEMP_CODES.has(x.code) || TEMP_ERRNO.has(x.errno))) return "temporary";
  return "read_error";
}

/** Registro interno saneado: solo fuente, código controlado y códigos del motor. Ni mensaje, ni SQL, ni datos. */
function logReadFailure(source: string, code: ReadErrorCode, e: unknown): void {
  const x = causeChain(e).find((y) => y.code || y.errno) ?? {};
  console.warn("[knowledge] lectura de fuente fallida", { source, code, engineCode: typeof x.code === "string" ? x.code.slice(0, 40) : null, errno: typeof x.errno === "number" ? x.errno : null });
}

export async function syncSource(args: {
  store: KnowledgeStore;
  source: string;
  mode: SyncMode;
  read: () => Promise<SourceDoc[]>;
  actor?: number | null;
}): Promise<SyncReport> {
  const { store, source, mode } = args;
  const actor = args.actor ?? null;
  const report: SyncReport = { source, mode, applied: false, skippedReason: null, error: null, counts: emptyCounts(), changes: [], needsReview: [] };

  let docs: SourceDoc[];
  try { docs = await args.read(); } catch (e) {
    report.skippedReason = "read_failed";
    // Al cliente solo un código controlado; el detalle técnico queda en el registro interno saneado.
    report.error = classifyReadError(e);
    logReadFailure(source, report.error, e);
    return report;
  }
  // Dos documentos con la misma referencia serían una fuente defectuosa: gana el primero.
  const desired = new Map<string, EntryInput>();
  for (const d of docs) if (!desired.has(d.sourceRef)) desired.set(d.sourceRef, docToInput(source, d));

  const existing = (await store.list()).filter((e) => e.source === source && e.sourceRef != null);
  const bySource = new Map(existing.map((e) => [e.sourceRef as string, e]));

  type Plan = { ref: string; title: string; decision: SyncDecision; cur: KnowledgeEntry | null; next: EntryInput | null };
  const plan: Plan[] = [];
  desired.forEach((next, ref) => {
    const cur = bySource.get(ref) ?? null;
    plan.push({ ref, title: next.title, decision: decideSync(cur, next), cur, next });
  });
  bySource.forEach((cur, ref) => { if (!desired.has(ref)) plan.push({ ref, title: cur.title, decision: decideSync(cur, null), cur, next: null }); });

  for (const p of plan) {
    report.counts[p.decision]++;
    if (p.decision !== "unchanged") report.changes.push({ sourceRef: p.ref, title: p.title, decision: p.decision, excerpt: p.next ? [p.next.question, p.next.answer, p.next.content].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 240) : undefined });
    if (p.decision === "keep_manual_flag_review") report.needsReview.push(p.ref);
  }
  if (mode === "preview") return report;

  const enabled = (await store.sources()).some((s) => s.source === source && s.enabled);
  if (!enabled) { report.skippedReason = "source_disabled"; return report; }

  for (const p of plan) {
    if (p.decision === "create" && p.next) await store.create(p.next, actor);
    // Contenido nuevo ⇒ de nuevo a revisión; se conservan nivel, canales y prioridad que decidió la persona.
    else if (p.decision === "update" && p.cur && p.next) {
      await store.update(idOf(p.cur), { ...p.next, level: p.cur.level, channels: p.cur.channels, priority: p.cur.priority, validFrom: p.cur.validFrom, validUntil: p.cur.validUntil, status: "pending_review" }, actor);
    } else if (p.decision === "obsolete" && p.cur) await store.update(idOf(p.cur), { ...entryToInput(p.cur), status: "obsolete" }, actor);
    else if (p.decision === "reactivate" && p.cur) await store.update(idOf(p.cur), { ...entryToInput(p.cur), status: "pending_review" }, actor);
    // Corrección manual con la fuente cambiada: el texto no se toca; solo una marca persistente para revisarlo.
    else if (p.decision === "keep_manual_flag_review" && p.cur && !p.cur.tags.includes(SOURCE_CHANGED_TAG)) await store.update(idOf(p.cur), { ...entryToInput(p.cur), tags: [...p.cur.tags, SOURCE_CHANGED_TAG] }, actor);
    // unchanged: no se escribe nada.
  }
  report.applied = true;
  return report;
}
