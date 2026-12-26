/**
 * «Mejoras sugeridas» (aprendizaje supervisado) — casos de uso y puertos de persistencia.
 *
 * Reglas inamovibles:
 *  - Ninguna conversación ni análisis modifica el conocimiento. Una mejora es solo una PROPUESTA pendiente de revisión.
 *  - Aprobar (acción humana) crea una entrada NUEVA en `pending_review`, SIN clasificar (level = null) y jamás publicada.
 *  - Todo texto se redacta (sin teléfonos, correos, direcciones, nombres…) ANTES de persistirse; si la persona escribe
 *    una respuesta con datos personales, se rechaza en lugar de guardarla.
 *  - Cada decisión queda en la auditoría (quién, cuándo, qué).
 *  - La generación desde conversaciones (señales) está detrás de una bandera apagada y no existe lector real de conversaciones.
 */
import { detectConflicts, type KnowledgeEntry, type KnowledgeKind } from "../../../shared/knowledge";
import { KnowledgeError, buildInput, type KnowledgeService } from "../service";
import type { KnowledgeStore } from "../store";
import { containsPersonalData, redactPersonalData } from "./redactor";
import type { SignalReader, SignalWindow } from "./signals";
import { buildSuggestions } from "./suggestions";

export const IMPROVEMENT_TYPES = ["faq_gap", "company_incomplete", "contradiction", "outdated", "new_qa", "employee"] as const;
export type ImprovementType = (typeof IMPROVEMENT_TYPES)[number];
export const IMPROVEMENT_STATES = ["pending_review", "approved", "dismissed"] as const;
export type ImprovementState = (typeof IMPROVEMENT_STATES)[number];
/** rules: análisis determinista del propio conocimiento · signals: señales agregadas de conversaciones (bandera) · employee: persona. */
export type ImprovementOrigin = "rules" | "signals" | "employee";
export type AuditAction = "created" | "edited" | "approved" | "dismissed";

export interface Improvement {
  id: number;
  type: ImprovementType;
  fingerprint: string;
  title: string;
  question: string | null;
  detail: string | null;
  refEntryId: string | null;
  occurrences: number;
  distinctActors: number;
  byOutcome: Record<string, number>;
  lang: string | null;
  origin: ImprovementOrigin;
  state: ImprovementState;
  entryId: number | null;
  createdBy: number | null;
  decidedBy: number | null;
  decidedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export type NewImprovement = Pick<Improvement, "type" | "fingerprint" | "title" | "question" | "detail" | "refEntryId" | "occurrences" | "distinctActors" | "byOutcome" | "lang" | "origin" | "createdBy">;

export interface AuditRow { action: AuditAction; actor: number | null; at: number; detail: string | null }

export class ImprovementsNotInstalled extends Error {
  constructor() {
    super("Las mejoras sugeridas todavía no están preparadas: falta aplicar la actualización de base de datos «knowledge_suggestions» (pendiente de numerar) en la base de datos de la empresa.");
    this.name = "ImprovementsNotInstalled";
  }
}

export interface ImprovementStore {
  list(f?: { type?: ImprovementType; state?: ImprovementState }): Promise<Improvement[]>;
  get(id: number): Promise<Improvement | null>;
  /** Inserta si la huella no existe (devuelve null si ya existía: nunca pisa lo ya decidido ni edita lo pendiente). */
  insertIfNew(i: NewImprovement, at: number): Promise<number | null>;
  /** Refresca recuentos de una pendiente de señales. */
  updateCounts(fingerprint: string, c: { occurrences: number; distinctActors: number; byOutcome: Record<string, number> }, at: number): Promise<void>;
  edit(id: number, p: { title: string; question: string | null; detail: string | null }, at: number): Promise<boolean>;
  /** Transición atómica pending_review → estado. false si ya no estaba pendiente (evita aprobar dos veces). */
  decide(id: number, state: "approved" | "dismissed", actor: number | null, at: number): Promise<boolean>;
  setEntry(id: number, entryId: number): Promise<void>;
  /** Revierte una decisión si falló lo posterior (p. ej. crear la entrada). */
  reopen(id: number): Promise<void>;
  isMuted(fingerprint: string): Promise<boolean>;
  audit(id: number, a: AuditRow): Promise<void>;
  auditOf(id: number): Promise<AuditRow[]>;
}

export class MemoryImprovementStore implements ImprovementStore {
  rows = new Map<number, Improvement>();
  auditRows: Array<AuditRow & { id: number }> = [];
  muted = new Set<string>();
  private seq = 0;
  async list(f: { type?: ImprovementType; state?: ImprovementState } = {}) {
    return Array.from(this.rows.values()).filter((r) => (!f.type || r.type === f.type) && (!f.state || r.state === f.state)).map((r) => ({ ...r })).sort((a, b) => b.occurrences - a.occurrences || a.id - b.id);
  }
  async get(id: number) { const r = this.rows.get(id); return r ? { ...r } : null; }
  async insertIfNew(i: NewImprovement, at: number) {
    if (Array.from(this.rows.values()).some((r) => r.fingerprint === i.fingerprint)) return null;
    const id = ++this.seq;
    this.rows.set(id, { ...i, id, state: "pending_review", entryId: null, decidedBy: null, decidedAt: null, createdAt: at, updatedAt: at });
    return id;
  }
  async updateCounts(fp: string, c: { occurrences: number; distinctActors: number; byOutcome: Record<string, number> }, at: number) {
    this.rows.forEach((r) => { if (r.fingerprint === fp && r.state === "pending_review") Object.assign(r, c, { updatedAt: at }); });
  }
  async edit(id: number, p: { title: string; question: string | null; detail: string | null }, at: number) {
    const r = this.rows.get(id); if (!r || r.state !== "pending_review") return false;
    Object.assign(r, p, { updatedAt: at }); return true;
  }
  async decide(id: number, state: "approved" | "dismissed", actor: number | null, at: number) {
    const r = this.rows.get(id); if (!r || r.state !== "pending_review") return false;
    Object.assign(r, { state, decidedBy: actor, decidedAt: at, updatedAt: at }); return true;
  }
  async setEntry(id: number, entryId: number) { const r = this.rows.get(id); if (r) r.entryId = entryId; }
  async reopen(id: number) { const r = this.rows.get(id); if (r) Object.assign(r, { state: "pending_review", decidedBy: null, decidedAt: null }); }
  async isMuted(fp: string) { return this.muted.has(fp); }
  async audit(id: number, a: AuditRow) { this.auditRows.push({ ...a, id }); }
  async auditOf(id: number) { return this.auditRows.filter((x) => x.id === id).map(({ id: _i, ...a }) => a); }
}

/** Hash corto determinista (FNV-1a de 32 bits en hex) para huellas de análisis. */
function fp(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

const clip = (s: string | null | undefined, n: number) => { const t = (s ?? "").replace(/\s+/g, " ").trim().slice(0, n); return t || null; };
/** Redacta antes de persistir. Devuelve también si hubo cambios (para avisar a la persona). */
export function sanitize(s: string | null | undefined, max: number): { text: string | null; redacted: boolean } {
  const raw = clip(s, max * 2);
  if (!raw) return { text: null, redacted: false };
  const out = redactPersonalData(raw).slice(0, max);
  return { text: out || null, redacted: out !== raw.slice(0, max) };
}

const CORE_KINDS: KnowledgeKind[] = ["contact", "schedule", "location", "policy"];

export interface ImprovementsDeps {
  store: ImprovementStore;
  knowledge: Pick<KnowledgeService, "list" | "review">;
  entries: KnowledgeStore;
  /** Lector de señales de conversaciones: NO existe uno real; con la bandera apagada ni se consulta. */
  signals?: SignalReader | null;
  signalsEnabled?: () => boolean;
  now?: () => number;
}

export class ImprovementsService {
  private readonly now: () => number;
  constructor(private readonly d: ImprovementsDeps) { this.now = d.now ?? Date.now; }

  list(f: { type?: ImprovementType; state?: ImprovementState } = {}) { return this.d.store.list(f); }
  async counts() {
    const all = await this.d.store.list();
    const byType: Record<string, number> = {}; const byState: Record<string, number> = {};
    all.forEach((r) => { byState[r.state] = (byState[r.state] ?? 0) + 1; if (r.state === "pending_review") byType[r.type] = (byType[r.type] ?? 0) + 1; });
    return { byType, byState, pending: byState.pending_review ?? 0 };
  }
  audit(id: number) { return this.d.store.auditOf(id); }

  private async add(i: NewImprovement, actor: number | null) {
    if (await this.d.store.isMuted(i.fingerprint)) return false;
    const at = this.now();
    const id = await this.d.store.insertIfNew(i, at);
    if (id == null) return false;
    await this.d.store.audit(id, { action: "created", actor, at, detail: i.origin });
    return true;
  }

  /**
   * Análisis determinista del PROPIO conocimiento (sin conversaciones, sin IA, sin red): contradicciones abiertas,
   * información desactualizada e información empresarial básica que falta. No cambia ninguna entrada.
   */
  async analyze(actor: number | null) {
    const entries = await this.d.knowledge.list();
    const published = entries.filter((e) => e.status === "published");
    let created = 0;
    const base = { occurrences: 0, distinctActors: 0, byOutcome: {}, lang: null, origin: "rules" as const, createdBy: actor };
    for (const c of detectConflicts(published).filter((x) => !x.winnerId)) {
      const titles = c.entryIds.map((id) => entries.find((e) => e.id === id)?.title ?? id).slice(0, 4).join(" / ");
      const ok = await this.add({ ...base, type: "contradiction", fingerprint: `contradiction:${fp(c.key)}`, title: sanitize(titles, 200).text ?? "Contradicción", question: null, detail: null, refEntryId: c.entryIds[0] ?? null }, actor);
      if (ok) created++;
    }
    for (const r of await this.d.knowledge.review()) {
      const ok = await this.add({ ...base, type: "outdated", fingerprint: `outdated:${r.reason}:${fp(r.id)}`, title: sanitize(r.title, 200).text ?? r.id, question: null, detail: r.reason + (r.detail ? `:${r.detail}` : ""), refEntryId: r.id }, actor);
      if (ok) created++;
    }
    for (const kind of CORE_KINDS) {
      if (published.some((e) => e.kind === kind && e.source !== "reception_legacy")) continue;
      const ok = await this.add({ ...base, type: "company_incomplete", fingerprint: `company_incomplete:${kind}`, title: kind, question: null, detail: kind, refEntryId: null }, actor);
      if (ok) created++;
    }
    return { created };
  }

  /** Señales de conversaciones → propuestas. SOLO con la bandera encendida y un lector real (hoy no hay): si no, no hace nada. */
  async refreshFromSignals(w: SignalWindow, actor: number | null): Promise<{ status: "disabled" | "no_reader" | "ok"; created: number }> {
    if (!this.d.signalsEnabled?.()) return { status: "disabled", created: 0 };
    if (!this.d.signals) return { status: "no_reader", created: 0 };
    const report = buildSuggestions(await this.d.signals.read(w), {});
    let created = 0;
    for (const s of report.suggestions) {
      const q = sanitize(s.question, 300).text;
      if (!q) continue;
      const ok = await this.add({ type: s.byOutcome.insufficient ? "faq_gap" : "new_qa", fingerprint: `signals:${s.fingerprint}`, title: q.slice(0, 200), question: q, detail: null, refEntryId: null, occurrences: s.occurrences, distinctActors: s.distinctActors, byOutcome: s.byOutcome, lang: s.lang, origin: "signals", createdBy: actor }, actor);
      if (ok) created++;
      else await this.d.store.updateCounts(`signals:${s.fingerprint}`, { occurrences: s.occurrences, distinctActors: s.distinctActors, byOutcome: s.byOutcome }, this.now());
    }
    return { status: "ok", created };
  }

  /** Propuesta de una persona (empleado). Se redacta antes de guardar; no toca el conocimiento. */
  async propose(input: { title: string; question?: string | null; detail?: string | null; lang?: string | null }, actor: number | null) {
    const title = sanitize(input.title, 200);
    if (!title.text) throw new KnowledgeError("invalid_input", "Escribe el título de la propuesta.");
    const question = sanitize(input.question, 300);
    const detail = sanitize(input.detail, 2000);
    const f = `employee:${fp(`${title.text}|${question.text ?? ""}|${actor ?? 0}|${this.now()}`)}`;
    const id = await this.d.store.insertIfNew({ type: "employee", fingerprint: f, title: title.text, question: question.text, detail: detail.text, refEntryId: null, occurrences: 1, distinctActors: 1, byOutcome: {}, lang: input.lang ?? null, origin: "employee", createdBy: actor }, this.now());
    if (id == null) throw new KnowledgeError("invalid_input", "Esa propuesta ya existe.");
    await this.d.store.audit(id, { action: "created", actor, at: this.now(), detail: title.redacted || question.redacted || detail.redacted ? "redacted" : "employee" });
    return { id, redacted: title.redacted || question.redacted || detail.redacted };
  }

  private async mustPending(id: number) {
    const s = await this.d.store.get(id);
    if (!s) throw new KnowledgeError("not_found", "No existe esa mejora sugerida.");
    if (s.state !== "pending_review") throw new KnowledgeError("invalid_input", "Esta mejora ya fue revisada.");
    return s;
  }

  async edit(id: number, p: { title: string; question?: string | null; detail?: string | null }, actor: number | null) {
    await this.mustPending(id);
    const title = sanitize(p.title, 200);
    if (!title.text) throw new KnowledgeError("invalid_input", "Escribe el título.");
    const question = sanitize(p.question, 300); const detail = sanitize(p.detail, 2000);
    if (!(await this.d.store.edit(id, { title: title.text, question: question.text, detail: detail.text }, this.now()))) throw new KnowledgeError("invalid_input", "Esta mejora ya fue revisada.");
    await this.d.store.audit(id, { action: "edited", actor, at: this.now(), detail: null });
    return { redacted: title.redacted || question.redacted || detail.redacted };
  }

  /**
   * Aprobar: una persona escribe pregunta y respuesta (se rechazan datos personales). Crea una entrada NUEVA en
   * `pending_review`, sin clasificar (level null, sin canales) y con origen propuesto. Publicarla/clasificarla es otro paso humano.
   */
  async approve(id: number, a: { question: string; answer: string; lang?: string | null }, actor: number | null) {
    const s = await this.mustPending(id);
    if (containsPersonalData(a.question) || containsPersonalData(a.answer)) {
      throw new KnowledgeError("invalid_input", "El texto contiene datos personales (teléfono, correo, nombre, dirección…). Retíralos antes de guardar.");
    }
    if (!a.answer.trim()) throw new KnowledgeError("invalid_input", "Escribe la respuesta: las mejoras sugeridas no la traen.");
    const input = buildInput(
      { kind: "faq", title: a.question, question: a.question, answer: a.answer, level: null, channels: [], lang: a.lang ?? s.lang },
      { status: "pending_review", origin: s.origin === "employee" ? "manual" : "ai_proposed", source: "learning", sourceRef: `suggestion:${s.id}` },
    );
    if (!(await this.d.store.decide(id, "approved", actor, this.now()))) throw new KnowledgeError("invalid_input", "Esta mejora ya fue revisada.");
    try {
      const entryId = await this.d.entries.create(input, actor);
      await this.d.store.setEntry(id, entryId);
      await this.d.store.audit(id, { action: "approved", actor, at: this.now(), detail: `entry:${entryId}` });
      return { entryId, status: "pending_review" as const };
    } catch (e) {
      await this.d.store.reopen(id);
      throw e;
    }
  }

  async dismiss(id: number, actor: number | null) {
    await this.mustPending(id);
    if (!(await this.d.store.decide(id, "dismissed", actor, this.now()))) throw new KnowledgeError("invalid_input", "Esta mejora ya fue revisada.");
    await this.d.store.audit(id, { action: "dismissed", actor, at: this.now(), detail: null });
  }
}

export type { KnowledgeEntry };
export const signalsFlagOn = (env: Record<string, string | undefined> = process.env) => ["on", "1", "true"].includes((env.ES_KNOWLEDGE_LEARNING_SIGNALS ?? "").trim().toLowerCase());
