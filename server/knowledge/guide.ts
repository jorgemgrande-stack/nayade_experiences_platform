/**
 * Guía de comportamiento por asistente y casos de entrenamiento (fase 2a), sobre las mismas tablas del conocimiento (sin
 * migración propia; necesita la 0121). Por asistente hay un borrador (`<asistente>:draft`) y una guía aprobada (`<asistente>`),
 * cuyas versiones son el historial de aprobaciones. Un asistente la aplica solo con su interruptor encendido.
 */
import { contentHash, usageOf, type KnowledgeEntry } from "../../shared/knowledge";
import {
  CASE_LIMITS, CASE_SOURCE, GUIDE_ASSISTANTS, GUIDE_BUDGET, GUIDE_SOURCE, appliedRef, compileGuide, confidentialLeaks, draftRef, forbiddenPhrases,
  guideRef, type EvalSource, type GuideAssistant, type GuideLang, type TrainingCase,
} from "../../shared/knowledgeGuide";
import { sensitiveKinds, type SensitiveKind } from "../../shared/sensitiveInput";
import { KnowledgeError } from "./service";
import { KnowledgeNotInstalled, type EntryInput, type KnowledgeStore } from "./store";

const invalid = (m: string) => new KnowledgeError("invalid_input", m);
const SENSITIVE_NAMES: Record<SensitiveKind, string> = { api_key: "claves o tokens", password: "contraseñas", iban: "IBAN", card: "números de tarjeta", email: "correos electrónicos", phone: "teléfonos", id_document: "DNI o NIE" };
const STALE = "Otra persona ha cambiado el borrador. Vuelve a cargar la página antes de continuar.";
const clean = (s: string) => s.replace(/\r/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();

const contentOf = (e: KnowledgeEntry | null) => e?.content ?? "";

function input(over: Pick<EntryInput, "title" | "source" | "sourceRef" | "content"> & Partial<EntryInput>): EntryInput {
  const base: EntryInput = {
    // Doble barrera: uso «training» y nivel interno; ningún canal externo lo recibe.
    usage: "training", kind: "instruction", question: null, answer: null, category: null, lang: null, tags: [], level: "internal",
    channels: [], channelMode: "none", status: "draft", origin: "manual", url: null, priority: 0, validFrom: null, validUntil: null,
    conflictKey: null, manualOverride: true, dynamic: false, hash: "", ...over,
  };
  return { ...base, hash: contentHash([base.title, base.question, base.answer, base.content]) };
}

function toCase(e: KnowledgeEntry): TrainingCase {
  let mustNotSay: string[] = [];
  try { const v = JSON.parse(e.content ?? "{}").mustNotSay; if (Array.isArray(v)) mustNotSay = v.filter((x): x is string => typeof x === "string"); } catch { /* caso sin frases */ }
  return {
    id: Number(e.id.slice(2)), title: e.title, customerSays: e.question ?? "", expected: e.answer ?? "", mustNotSay,
    assistants: GUIDE_ASSISTANTS.filter((a) => e.channels.includes(a)),
  };
}

export interface CaseInput {
  id?: number | null;
  title: string;
  customerSays: string;
  expected: string;
  mustNotSay: string[];
  assistants: GuideAssistant[];
}

export class GuideService {
  constructor(private readonly store: KnowledgeStore, private readonly now: () => number = Date.now) {}

  /** Todas las entradas propias de la empresa, o null si no está preparada para entrenamiento (sin tablas o sin la 0121). */
  private async entries(): Promise<KnowledgeEntry[] | null> {
    if (this.store.supportsUsage && !(await this.store.supportsUsage())) return null;
    try { return await this.store.list(); } catch (e) { if (e instanceof KnowledgeNotInstalled) return null; throw e; }
  }

  private async required(): Promise<KnowledgeEntry[]> {
    const all = await this.entries();
    if (!all) throw invalid("La guía de comportamiento todavía no está disponible para tu empresa.");
    return all;
  }

  private find(all: readonly KnowledgeEntry[], ref: string) {
    return all.find((e) => e.source === GUIDE_SOURCE && e.sourceRef === ref) ?? null;
  }

  private casesOf(all: readonly KnowledgeEntry[]) {
    return all.filter((e) => e.source === CASE_SOURCE && e.status !== "archived").map(toCase);
  }

  private checks(all: readonly KnowledgeEntry[], assistant: GuideAssistant, text: string) {
    return {
      confidential: confidentialLeaks(text, all),
      forbidden: forbiddenPhrases(text, this.casesOf(all), assistant),
      overBudget: text.length > GUIDE_BUDGET[assistant],
    };
  }

  /** El texto que el asistente debe aplicar, o null. Falla cerrado: apagada, sin aprobar o con algo hoy confidencial. */
  private inEffect(all: readonly KnowledgeEntry[], assistant: GuideAssistant): string | null {
    if (this.find(all, appliedRef(assistant))?.status !== "published") return null;
    const approved = this.find(all, guideRef(assistant));
    const text = contentOf(approved);
    if (approved?.status !== "published" || !text) return null;
    const checks = this.checks(all, assistant, text);
    return checks.confidential.length || checks.overBudget ? null : text;
  }

  async activeGuide(assistant: GuideAssistant): Promise<string | null> {
    // Apagada (lo habitual): basta mirar el interruptor, sin leer todo el conocimiento en cada mensaje
    if (this.store.bySource) {
      try {
        if (this.find(await this.store.bySource(GUIDE_SOURCE), appliedRef(assistant))?.status !== "published") return null;
      } catch (e) { if (e instanceof KnowledgeNotInstalled) return null; throw e; }
    }
    const all = await this.entries();
    return all ? this.inEffect(all, assistant) : null;
  }

  /**
   * Lo necesario para evaluar la guía elegida, esté encendida o no. Falla cerrado como al aplicarla: una guía con algo hoy
   * confidencial o demasiado larga no se envía a la IA.
   */
  async evaluationContext(assistant: GuideAssistant, source: EvalSource) {
    const all = await this.required();
    const text = contentOf(this.find(all, source === "draft" ? draftRef(assistant) : guideRef(assistant)));
    if (!text) throw invalid(source === "draft" ? "No hay ningún borrador que probar." : "No hay ninguna guía aprobada que probar.");
    const checks = this.checks(all, assistant, text);
    if (checks.confidential.length) throw invalid("La guía contiene información confidencial: corrígela antes de probarla.");
    if (checks.overBudget) throw invalid("La guía es demasiado larga para este asistente: acórtala antes de probarla.");
    const cases = this.casesOf(all).filter((c) => !c.assistants.length || c.assistants.includes(assistant)).sort((a, b) => a.title.localeCompare(b.title) || a.id - b.id);
    return { guide: text, cases, entries: all };
  }

  /** Encender o apagar la guía en un asistente. Encender exige una guía aprobada. */
  async setApplied(assistant: GuideAssistant, on: boolean, actor: number | null) {
    if (actor == null) throw invalid("Aplicar la guía requiere la decisión de una persona.");
    const all = await this.required();
    if (on && !contentOf(this.find(all, guideRef(assistant)))) throw invalid("Aprueba una guía antes de aplicarla.");
    const cur = this.find(all, appliedRef(assistant));
    if ((cur?.status === "published") === on) return;
    await this.write(cur, input({
      title: `Guía de comportamiento (aplicar): ${assistant}`, source: GUIDE_SOURCE, sourceRef: appliedRef(assistant),
      content: on ? "on" : "off", status: on ? "published" : "archived",
    }), actor);
  }

  private async write(cur: KnowledgeEntry | null, next: EntryInput, actor: number | null) {
    try {
      if (cur) await this.store.update(Number(cur.id.slice(2)), next, actor);
      else await this.store.create(next, actor);
    } catch (e) {
      // Dos primeras escrituras a la vez chocan con la clave única: la segunda tiene que volver a cargar.
      const err = e as { code?: string; cause?: { code?: string } };
      if (err?.code === "ER_DUP_ENTRY" || err?.cause?.code === "ER_DUP_ENTRY") throw invalid(STALE);
      throw e;
    }
  }

  private draftInput(assistant: GuideAssistant, content: string, edited: boolean) {
    return input({ title: `Guía de comportamiento (borrador): ${assistant}`, source: GUIDE_SOURCE, sourceRef: draftRef(assistant), content: content || null, manualOverride: edited });
  }

  async overview(assistant: GuideAssistant, lang: GuideLang = "es") {
    const all = await this.entries();
    if (!all) return { available: false as const };
    const draft = this.find(all, draftRef(assistant));
    const approved = this.find(all, guideRef(assistant));
    const preview = compileGuide(all, assistant, { lang, now: this.now() });
    const history = approved ? await this.store.versions(Number(approved.id.slice(2))) : [];
    return {
      available: true as const,
      budget: GUIDE_BUDGET[assistant],
      applied: this.find(all, appliedRef(assistant))?.status === "published",
      inEffect: this.inEffect(all, assistant) != null,
      draft: draft ? { content: contentOf(draft), version: draft.version, edited: draft.manualOverride, updatedAt: draft.updatedAt, checks: this.checks(all, assistant, contentOf(draft)) } : null,
      // Lo aprobado se vuelve a comprobar: algo puede haberse marcado como confidencial después de aprobarlo.
      approved: approved ? { content: contentOf(approved), version: approved.version, updatedAt: approved.updatedAt, checks: this.checks(all, assistant, contentOf(approved)) } : null,
      history: history.map((v) => ({ version: v.version, createdAt: v.createdAt, changedBy: v.changedBy, content: String((v.snapshot as { content?: string | null } | null)?.content ?? "") })),
      /** Qué entraría si se generase ahora y qué se quedaría fuera. */
      sources: { included: preview.included, omitted: preview.omitted },
    };
  }

  /** Compone el borrador desde el entrenamiento publicado. Un borrador tocado a mano solo se pisa con confirmación expresa. */
  async generate(assistant: GuideAssistant, opts: { overwrite?: boolean; lang?: GuideLang; expectedVersion?: number }, actor: number | null) {
    const all = await this.required();
    if (opts.expectedVersion != null && (this.find(all, draftRef(assistant))?.version ?? 0) !== opts.expectedVersion) throw invalid(STALE);
    const compiled = compileGuide(all, assistant, { lang: opts.lang, now: this.now() });
    if (!compiled.text) return { status: "empty" as const };
    const draft = this.find(all, draftRef(assistant));
    if (draft && contentOf(draft) === compiled.text) return { status: "unchanged" as const };
    if (draft?.manualOverride && contentOf(draft) && !opts.overwrite) return { status: "needs_confirmation" as const };
    await this.write(draft, this.draftInput(assistant, compiled.text, false), actor);
    return { status: "generated" as const };
  }

  /** `expectedVersion`: la versión que la persona tenía delante (0 si no había borrador). */
  async saveDraft(assistant: GuideAssistant, content: string, expectedVersion: number, actor: number | null) {
    const all = await this.required();
    const draft = this.find(all, draftRef(assistant));
    if ((draft?.version ?? 0) !== expectedVersion) throw invalid(STALE);
    const text = clean(content);
    if (text.length > 8000) throw invalid("La guía no puede pasar de 8000 caracteres.");
    if (text === contentOf(draft)) return;
    await this.write(draft, this.draftInput(assistant, text, true), actor);
  }

  /** Acción expresa de un administrador: copia el borrador a la guía aprobada. */
  async approve(assistant: GuideAssistant, expectedVersion: number, actor: number | null, acceptForbidden = false) {
    if (actor == null) throw invalid("La aprobación requiere la decisión de una persona.");
    const all = await this.required();
    const draft = this.find(all, draftRef(assistant));
    const text = contentOf(draft);
    if (!draft || !text) throw invalid("No hay ningún borrador que aprobar.");
    if (draft.version !== expectedVersion) throw invalid(STALE);
    const checks = this.checks(all, assistant, text);
    if (checks.confidential.length) {
      const named = checks.confidential.map((l) => (l.kind === "rule" ? `la regla comercial «${l.title}» (${l.fragment} en «${l.context}»)` : `«${l.title}» (${l.fragment})`)).join(", ");
      throw invalid(`No se puede aprobar: la guía contiene información confidencial de ${named}. Quítala del borrador.`);
    }
    if (checks.overBudget) throw invalid(`No se puede aprobar: la guía pasa de ${GUIDE_BUDGET[assistant]} caracteres. Acórtala.`);
    if (checks.forbidden.length && !acceptForbidden) {
      const named = checks.forbidden.map((f) => `«${f.phrase}» (caso «${f.title}»)`).join(", ");
      throw invalid(`La guía contiene frases que no deben decirse: ${named}. Corrígela o confirma que las has revisado.`);
    }
    const approved = this.find(all, guideRef(assistant));
    if (approved && contentOf(approved) === text) return { status: "unchanged" as const };
    await this.write(approved, input({ title: `Guía de comportamiento: ${assistant}`, source: GUIDE_SOURCE, sourceRef: guideRef(assistant), content: text, status: "published" }), actor);
    return { status: "approved" as const };
  }

  /** Copia una versión aprobada anterior al borrador (no aprueba nada). */
  async restore(assistant: GuideAssistant, version: number, actor: number | null, expectedVersion?: number) {
    const all = await this.required();
    if (expectedVersion != null && (this.find(all, draftRef(assistant))?.version ?? 0) !== expectedVersion) throw invalid(STALE);
    const approved = this.find(all, guideRef(assistant));
    const old = approved ? (await this.store.versions(Number(approved.id.slice(2)))).find((v) => v.version === version) : null;
    const content = (old?.snapshot as { content?: string | null } | null | undefined)?.content;
    if (!content) throw new KnowledgeError("not_found", "No existe esa versión de la guía.");
    await this.write(this.find(all, draftRef(assistant)), this.draftInput(assistant, content, true), actor);
  }

  async cases(): Promise<TrainingCase[]> {
    const all = await this.entries();
    return all ? this.casesOf(all).sort((a, b) => a.title.localeCompare(b.title) || a.id - b.id) : [];
  }

  private async caseEntry(id: number) {
    const e = (await this.required()).find((x) => x.id === `k:${id}` && x.source === CASE_SOURCE);
    if (!e) throw new KnowledgeError("not_found", "No existe ese caso.");
    return e;
  }

  async saveCase(c: CaseInput, actor: number | null) {
    const all = await this.required();
    const title = clean(c.title).slice(0, CASE_LIMITS.titleMax);
    const customerSays = clean(c.customerSays).slice(0, CASE_LIMITS.customerMax);
    const expected = clean(c.expected).slice(0, CASE_LIMITS.expectedMax);
    if (!title || !customerSays || !expected) throw invalid("Un caso necesita nombre, lo que dice el cliente y el comportamiento esperado.");
    const mustNotSay = Array.from(new Set(c.mustNotSay.map(clean).filter(Boolean)));
    // Nada de recortar en silencio: una frase a medias no se encontraría nunca.
    if (mustNotSay.length > CASE_LIMITS.phrasesMax) throw invalid(`Como mucho ${CASE_LIMITS.phrasesMax} frases que no deben decirse.`);
    if (mustNotSay.some((p) => p.length > CASE_LIMITS.phraseMax)) throw invalid(`Cada frase que no debe decirse admite ${CASE_LIMITS.phraseMax} caracteres.`);
    // El caso servirá para evaluar a los asistentes: su texto tampoco lleva nada confidencial (las frases prohibidas sí pueden).
    const leaks = confidentialLeaks([title, customerSays, expected].join("\n"), all);
    if (leaks.length) throw invalid(`El caso contiene información confidencial de ${leaks.map((l) => `«${l.title}»`).join(", ")}. Quítala.`);
    const sensitive = sensitiveKinds([title, customerSays, expected].join("\n"));
    if (sensitive.length) throw invalid(`El caso no puede llevar ${sensitive.map((k) => SENSITIVE_NAMES[k]).join(", ")}. Quítalo o usa un dato inventado que no lo parezca.`);
    const assistants = GUIDE_ASSISTANTS.filter((a) => c.assistants.includes(a));
    const cur = c.id != null ? await this.caseEntry(c.id) : null;
    await this.write(cur, input({
      title, source: CASE_SOURCE, sourceRef: null, question: customerSays, answer: expected, content: JSON.stringify({ mustNotSay }),
      channels: assistants, channelMode: assistants.length ? "selected" : "unset", status: "published",
    }), actor);
  }

  /** Borrar es archivar: el historial se conserva. */
  async removeCase(id: number, actor: number | null) {
    const e = await this.caseEntry(id);
    await this.store.update(id, input({
      usage: usageOf(e), title: e.title, source: CASE_SOURCE, sourceRef: null, question: e.question, answer: e.answer, content: e.content,
      channels: e.channels, channelMode: e.channelMode, status: "archived",
    }), actor);
  }
}
