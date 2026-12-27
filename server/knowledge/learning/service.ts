/**
 * Casos de uso de «Mejoras sugeridas». Las propuestas se guardan SIEMPRE como `ai_proposed` / `pending_review` y sin
 * respuesta. Solo `approveSuggestion` (acción humana, con respuesta escrita por una persona) crea una entrada de
 * conocimiento, y la crea en borrador: publicarla es otro paso humano (`KnowledgeService.setStatus`).
 */
import type { KnowledgeChannel, KnowledgeLevel } from "../../../shared/knowledge";
import { KnowledgeError, buildInput } from "../service";
import type { KnowledgeStore } from "../store";
import { containsPersonalData } from "./redactor";
import type { SignalReader, SignalWindow } from "./signals";
import { buildSuggestions, fingerprintOfQuestion, type Suggestion, type SuggestionOptions } from "./suggestions";

export type SuggestionState = "pending_review" | "approved" | "dismissed" | "muted";

export interface StoredSuggestion extends Suggestion {
  state: SuggestionState;
  decidedBy: number | null;
  decidedAt: number | null;
  /** Id de la entrada creada al aprobar. */
  entryId: number | null;
}

/** Puerto de persistencia (la implementación real necesita tablas nuevas: ver PROPUESTA_ESQUEMA.md). */
export interface SuggestionStore {
  list(): Promise<StoredSuggestion[]>;
  get(fingerprint: string): Promise<StoredSuggestion | null>;
  save(s: StoredSuggestion): Promise<void>;
  /** Huellas con «no volver a sugerir» (incluye las escritas a mano sin propuesta). */
  mutedFingerprints(): Promise<string[]>;
  mute(fingerprint: string, actor: number | null, at: number): Promise<void>;
}

export class MemorySuggestionStore implements SuggestionStore {
  private rows = new Map<string, StoredSuggestion>();
  private muted = new Set<string>();
  async list() { return Array.from(this.rows.values()).map((r) => ({ ...r })); }
  async get(f: string) { const r = this.rows.get(f); return r ? { ...r } : null; }
  async save(s: StoredSuggestion) { this.rows.set(s.fingerprint, { ...s }); }
  async mutedFingerprints() { return Array.from(this.muted); }
  async mute(f: string) { this.muted.add(f); }
}

export class LearningService {
  constructor(
    private readonly reader: SignalReader,
    private readonly store: SuggestionStore,
    private readonly knowledge: KnowledgeStore,
    private readonly now: () => number = Date.now,
  ) {}

  /** Calcula y guarda propuestas nuevas; refresca recuentos de las pendientes; no toca las ya decididas ni las silenciadas. */
  async refresh(w: SignalWindow, opts: Omit<SuggestionOptions, "suppressed"> = {}) {
    const signals = await this.reader.read(w);
    const existing = await this.store.list();
    const decided = existing.filter((s) => s.state !== "pending_review").map((s) => s.fingerprint);
    const suppressed = new Set([...(await this.store.mutedFingerprints()), ...decided]);
    const report = buildSuggestions(signals, { ...opts, suppressed });
    for (const s of report.suggestions) {
      const cur = await this.store.get(s.fingerprint);
      await this.store.save({ ...s, state: "pending_review", decidedBy: cur?.decidedBy ?? null, decidedAt: cur?.decidedAt ?? null, entryId: cur?.entryId ?? null });
    }
    return report;
  }

  pending() { return this.store.list().then((l) => l.filter((s) => s.state === "pending_review").sort((a, b) => b.occurrences - a.occurrences || a.fingerprint.localeCompare(b.fingerprint))); }

  private async mustPending(fingerprint: string) {
    const s = await this.store.get(fingerprint);
    if (!s) throw new KnowledgeError("not_found", "No existe esa mejora sugerida.");
    if (s.state !== "pending_review") throw new KnowledgeError("invalid_input", "Esta mejora ya fue revisada.");
    return s;
  }

  /**
   * Aprobar = una persona escribe (o edita) la pregunta y REDACTA la respuesta; clasifica visibilidad y canales.
   * Se crea una entrada `ai_proposed` en BORRADOR. No se publica aquí. Se rechazan textos con datos personales.
   */
  async approveSuggestion(fingerprint: string, editedQuestion: string, answer: string, level: KnowledgeLevel, channels: KnowledgeChannel[], actor: number | null, extra: { lang?: string | null } = {}) {
    const s = await this.mustPending(fingerprint);
    if (containsPersonalData(editedQuestion) || containsPersonalData(answer)) {
      throw new KnowledgeError("invalid_input", "El texto contiene datos personales (teléfono, correo, nombre, dirección…). Retíralos antes de guardar.");
    }
    if (!answer.trim()) throw new KnowledgeError("invalid_input", "Escribe la respuesta: las mejoras sugeridas no traen respuesta.");
    const input = buildInput(
      { kind: "faq", title: editedQuestion, question: editedQuestion, answer, level, channels, lang: extra.lang ?? s.lang },
      { status: "draft", origin: "ai_proposed", source: "learning", sourceRef: `suggestion:${s.fingerprint}` },
    );
    const entryId = await this.knowledge.create(input, actor);
    await this.store.save({ ...s, state: "approved", decidedBy: actor, decidedAt: this.now(), entryId });
    return { entryId, status: "draft" as const };
  }

  /** Descartar: no vuelve a aparecer salvo que el tema reaparezca con otra huella. */
  async dismissSuggestion(fingerprint: string, actor: number | null) {
    const s = await this.mustPending(fingerprint);
    await this.store.save({ ...s, state: "dismissed", decidedBy: actor, decidedAt: this.now() });
  }

  /** «No volver a sugerir»: guarda la huella del tema (también de una pregunta escrita a mano). */
  async muteSuggestion(fingerprintOrQuestion: { fingerprint?: string; question?: string }, actor: number | null) {
    const fp = fingerprintOrQuestion.fingerprint ?? (fingerprintOrQuestion.question ? fingerprintOfQuestion(fingerprintOrQuestion.question) : null);
    if (!fp) throw new KnowledgeError("invalid_input", "Indica la mejora o la pregunta.");
    await this.store.mute(fp, actor, this.now());
    const s = await this.store.get(fp);
    if (s && s.state === "pending_review") await this.store.save({ ...s, state: "muted", decidedBy: actor, decidedAt: this.now() });
  }
}
