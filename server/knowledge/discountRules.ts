/**
 * Reglas de descuento: gestión y evaluación. La evaluación completa (con motivo y regla) es solo para el administrador;
 * lo que puede oír un asistente sale de `discountDecision.ts`.
 */
import { contentHash, normalizeText, stem, tokenize, type KnowledgeEntry } from "../../shared/knowledge";
import {
  DISCOUNT_MODES, RULE_LIMITS, RULE_SCOPES, RULE_SOURCE, isRuleArtifact,
  type DiscountMode, type DiscountOutcome, type DiscountReason, type DiscountRequest, type DiscountRule, type DiscountRuleInput,
} from "../../shared/commercialRules";
import { KnowledgeError } from "./service";
import { KnowledgeNotInstalled, type EntryInput, type KnowledgeStore } from "./store";

const invalid = (m: string) => new KnowledgeError("invalid_input", m);
const STALE = "Otra persona ha cambiado esta regla. Vuelve a cargar la página antes de continuar.";
const MODE_REF = "mode";

export interface Evaluation {
  outcome: DiscountOutcome;
  reason: DiscountReason;
  ruleName: string | null;
}

// ── Evaluación (pura) ─────────────────────────────────────────────────────────
const words = (s: string | null | undefined) => normalizeText(s ?? "").split(" ").filter(Boolean);
const within = (a: string[], b: string[]) => a.length > 0 && a.every((w) => b.includes(w));
/** ¿Comparten alguna palabra con contenido? («bono 5» y «bono 10 sesiones»). */
const overlap = (a: string, b: string) => {
  const own = new Set(tokenize(a).map(stem));
  return tokenize(b).some((w) => own.has(stem(w)));
};

const SEVERITY: Record<DiscountOutcome, number> = { allowed: 0, needs_person: 1, not_allowed: 2 };
const strictest = (list: Evaluation[]) => list.reduce((a, b) => (SEVERITY[b.outcome] > SEVERITY[a.outcome] ? b : a));
const person = (reason: DiscountReason, ruleName: string | null = null): Evaluation => ({ outcome: "needs_person", reason, ruleName });

const known = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;
const met = (r: DiscountRule, q: DiscountRequest) =>
  (r.minQuantity == null || (known(q.quantity) && q.quantity >= r.minQuantity)) && (r.minAmount == null || (known(q.amount) && q.amount >= r.minAmount));
const unknownFact = (r: DiscountRule, q: DiscountRequest) => (r.minQuantity != null && !known(q.quantity)) || (r.minAmount != null && !known(q.amount));
/** `a` es un escalón más alto que `b`: pide al menos lo mismo en todo y más en algo. */
const above = (a: DiscountRule, b: DiscountRule) => {
  const q = (a.minQuantity ?? 0) - (b.minQuantity ?? 0), m = (a.minAmount ?? 0) - (b.minAmount ?? 0);
  return q >= 0 && m >= 0 && q + m > 0;
};

function byPercent(r: DiscountRule, percent: number): Evaluation {
  if (percent > r.maxPercent) return { outcome: "not_allowed", reason: "above_max", ruleName: r.name };
  if (percent > r.autoPercent) return person("above_auto", r.name);
  return { outcome: "allowed", reason: "within_auto", ruleName: r.name };
}

/** Reglas de un mismo producto, categoría o generales: manda el escalón más alto cumplido; entre iguales, la más estricta. */
function evaluateGroup(group: DiscountRule[], q: DiscountRequest): Evaluation {
  // Un escalón que no se puede comprobar y que sería más estricto: no se adivina.
  const blind = group.find((r) => unknownFact(r, q) && q.percent > r.autoPercent);
  if (blind) return person("condition_not_met", blind.name);
  const ok = group.filter((r) => met(r, q));
  if (!ok.length) return person("condition_not_met");
  return strictest(ok.filter((r) => !ok.some((o) => above(o, r))).map((r) => byPercent(r, q.percent)));
}

const byTarget = (rules: DiscountRule[]) =>
  Array.from(rules.reduce((m, r) => m.set(words(r.target).join(" "), [...(m.get(words(r.target).join(" ")) ?? []), r]), new Map<string, DiscountRule[]>()).values());

/**
 * Determinista. Manda lo más concreto: producto → categoría → general. Ante cualquier duda (producto sin identificar, nombre
 * ambiguo, dato que falta) decide una persona: nunca se cae a una regla general que pudiera ser más generosa.
 */
export function evaluateDiscount(rules: readonly DiscountRule[], q: DiscountRequest): Evaluation {
  if (!Number.isFinite(q.percent) || q.percent <= 0 || q.percent > 100) return person("invalid_request");
  const active = rules.filter((r) => r.active);
  if (!active.length) return person("no_rule");

  const pick = (scope: "product" | "category", value: string | null | undefined): Evaluation | "none" => {
    const scoped = active.filter((r) => r.scope === scope);
    if (!scoped.length) return "none";
    const asked = words(value);
    if (!asked.length) return person("unidentified");
    const matched = scoped.filter((r) => within(words(r.target), asked));
    if (matched.length) return strictest(byTarget(matched).map((g) => evaluateGroup(g, q)));
    // «bono» o «bono 5» cuando las reglas hablan de «bono 10»: puede ser ese; no se cae a una regla más general.
    return scoped.some((r) => within(asked, words(r.target)) || overlap(r.target!, value!)) ? person("unidentified") : "none";
  };

  const product = pick("product", q.product);
  if (product !== "none") return product;
  const category = pick("category", q.category);
  if (category !== "none") return category;
  const general = active.filter((r) => r.scope === "all");
  return general.length ? evaluateGroup(general, q) : person("no_rule");
}

// ── Almacenamiento ────────────────────────────────────────────────────────────
const num = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** null si lo guardado no se entiende: quien decide debe pasarlo entonces a una persona. */
function toRule(e: KnowledgeEntry): DiscountRule | null {
  try {
    const v = JSON.parse(e.content ?? "");
    if (!(RULE_SCOPES as readonly string[]).includes(v.scope) || !num(v.maxPercent, 0, 100) || !num(v.autoPercent, 0, v.maxPercent)) return null;
    if (v.scope !== "all" && !words(v.target).length) return null;
    if (v.minQuantity != null && !num(v.minQuantity, 1, Number.MAX_SAFE_INTEGER)) return null;
    if (v.minAmount != null && !num(v.minAmount, 0, Number.MAX_SAFE_INTEGER)) return null;
    return {
      id: Number(e.id.slice(2)), version: e.version, name: e.title, scope: v.scope, target: v.scope === "all" ? null : String(v.target),
      minQuantity: v.minQuantity ?? null, minAmount: v.minAmount ?? null, maxPercent: v.maxPercent, autoPercent: v.autoPercent, active: e.status === "published",
    };
  } catch {
    return null;
  }
}

/**
 * El texto confidencial de la regla: con él, la barrera de la guía de comportamiento detecta sus cifras. Solo cifras y
 * etiquetas breves.
 */
const summary = (r: DiscountRuleInput) =>
  [
    `Descuento máximo ${r.maxPercent} %`, `sin persona ${r.autoPercent} %`,
    ...(r.minQuantity != null ? [`mínimo ${r.minQuantity} uds`] : []), ...(r.minAmount != null ? [`mínimo ${r.minAmount} €`] : []),
  ].join("; ");

function entryInput(over: Pick<EntryInput, "title" | "content" | "answer" | "status" | "sourceRef">): EntryInput {
  return {
    usage: "confidential", kind: "policy", question: null, category: null, lang: null, tags: [], level: "restricted", channels: [], channelMode: "none",
    origin: "manual", source: RULE_SOURCE, url: null, priority: 0, validFrom: null, validUntil: null, conflictKey: null, manualOverride: true, dynamic: false,
    ...over, hash: contentHash([over.title, over.answer, over.content]),
  };
}

export interface RuleBook {
  mode: DiscountMode;
  rules: DiscountRule[];
  /** Reglas guardadas que no se pueden interpretar (solo se pueden borrar). */
  unreadable: Array<{ id: number; name: string }>;
}

export class DiscountRuleService {
  constructor(private readonly store: KnowledgeStore) {}

  /** null = la empresa no está preparada (sin tablas o sin la migración 0121). */
  private async entries(): Promise<KnowledgeEntry[] | null> {
    if (this.store.supportsUsage && !(await this.store.supportsUsage())) return null;
    try {
      const all = this.store.bySource ? await this.store.bySource(RULE_SOURCE) : await this.store.list();
      return all.filter(isRuleArtifact);
    } catch (e) {
      if (e instanceof KnowledgeNotInstalled) return null;
      throw e;
    }
  }

  private async required() {
    const all = await this.entries();
    if (!all) throw invalid("Las reglas comerciales todavía no están disponibles para tu empresa.");
    return all;
  }

  async book(): Promise<RuleBook | null> {
    const all = await this.entries();
    if (!all) return null;
    const stored = all.filter((e) => e.sourceRef !== MODE_REF && e.status !== "archived");
    const rules = stored.map(toRule).filter((r): r is DiscountRule => r !== null).sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
    const mode = all.find((e) => e.sourceRef === MODE_REF);
    return { mode: mode?.status === "published" && mode.content === "decide" ? "decide" : "person", rules, unreadable: stored.filter((e) => !toRule(e)).map((e) => ({ id: Number(e.id.slice(2)), name: e.title })) };
  }

  /** Lo que dicen las reglas, con el motivo. Solo para el administrador y para `discountDecision.ts`. */
  async evaluate(q: DiscountRequest): Promise<Evaluation & { mode: DiscountMode }> {
    const book = await this.book();
    if (!book) return { ...person("unavailable"), mode: "person" };
    // Una regla ilegible podría ser la más estricta: mientras exista, decide una persona.
    return { ...(book.unreadable.length ? person("unavailable") : evaluateDiscount(book.rules, q)), mode: book.mode };
  }

  private find(all: readonly KnowledgeEntry[], id: number) {
    const e = all.find((x) => x.id === `k:${id}` && x.sourceRef !== MODE_REF && x.status !== "archived");
    if (!e) throw new KnowledgeError("not_found", "No existe esa regla.");
    return e;
  }

  async save(input: DiscountRuleInput & { id?: number | null; expectedVersion?: number }, actor: number | null) {
    if (actor == null) throw invalid("Las reglas comerciales las guarda una persona.");
    const all = await this.required();
    const name = input.name.trim().slice(0, RULE_LIMITS.nameMax);
    if (!name) throw invalid("La regla necesita un nombre.");
    if (!RULE_SCOPES.includes(input.scope)) throw invalid("Ámbito de la regla no válido.");
    const target = input.scope === "all" ? null : (input.target ?? "").trim().slice(0, RULE_LIMITS.targetMax);
    if (input.scope !== "all" && !words(target).length) throw invalid("Indica el producto o la categoría.");
    if (!num(input.maxPercent, 0, 100)) throw invalid("El descuento máximo debe estar entre 0 y 100.");
    if (!num(input.autoPercent, 0, input.maxPercent)) throw invalid("Lo aceptable sin persona no puede pasar del máximo.");
    if (input.minQuantity != null && !(Number.isInteger(input.minQuantity) && input.minQuantity >= 1)) throw invalid("La cantidad mínima debe ser un número entero a partir de 1.");
    if (input.minAmount != null && !num(input.minAmount, 0.01, 1e12)) throw invalid("El importe mínimo debe ser mayor que cero.");
    const rule: DiscountRuleInput = {
      name, scope: input.scope, target, minQuantity: input.minQuantity ?? null, minAmount: input.minAmount ?? null,
      maxPercent: input.maxPercent, autoPercent: input.autoPercent, active: input.active,
    };
    const cur = input.id != null ? this.find(all, input.id) : null;
    if (cur && cur.version !== input.expectedVersion) throw invalid(STALE);
    if (!cur && all.filter((e) => e.sourceRef !== MODE_REF && e.status !== "archived").length >= RULE_LIMITS.rulesMax) {
      throw invalid(`Como mucho ${RULE_LIMITS.rulesMax} reglas.`);
    }
    const { name: _n, active: _a, ...data } = rule;
    const next = entryInput({ title: name, content: JSON.stringify(data), answer: summary(rule), status: rule.active ? "published" : "disabled", sourceRef: null });
    if (cur) await this.store.update(input.id!, next, actor);
    else await this.store.create(next, actor);
  }

  /** Borrar es archivar: el historial se conserva. */
  async remove(id: number, actor: number | null) {
    if (actor == null) throw invalid("Las reglas comerciales las borra una persona.");
    const e = this.find(await this.required(), id);
    await this.store.update(id, entryInput({ title: e.title, content: e.content, answer: e.answer, status: "archived", sourceRef: null }), actor);
  }

  async setMode(mode: DiscountMode, actor: number | null) {
    if (actor == null) throw invalid("Este cambio requiere la decisión de una persona.");
    if (!DISCOUNT_MODES.includes(mode)) throw invalid("Modo no válido.");
    const cur = (await this.required()).find((e) => e.sourceRef === MODE_REF);
    const next = entryInput({ title: "Reglas de descuento: modo de respuesta", content: mode, answer: null, status: "published", sourceRef: MODE_REF });
    if (cur) await this.store.update(Number(cur.id.slice(2)), next, actor);
    else await this.store.create(next, actor);
  }
}
