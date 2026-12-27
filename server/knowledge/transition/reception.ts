/**
 * Transición del conocimiento histórico de Reception AI hacia Elephant Knowledge.
 * · `planReceptionTransition` es PURA y de solo lectura: clasifica lo existente sin escribir nada (vista previa).
 * · `applyReceptionTransition` es idempotente (clave `sourceRef`), crea SIEMPRE entradas pendientes de revisión y sin clasificar,
 *   no toca ni borra las filas históricas ni los ajustes de Reception y no llama a ningún proveedor (ni Vapi).
 * · `revertReceptionTransition` retira (archiva) lo creado por la transición; las filas históricas siguen intactas.
 * Distingue el conocimiento de la empresa de las instrucciones de comportamiento del asistente: un saludo, una personalidad o una
 * regla de transferencia NUNCA se convierten en conocimiento general.
 */
import type { KnowledgeEntry } from "../../../shared/knowledge";
import type { KnowledgeItem, ReceptionSettings } from "../../../shared/receptionAi";
import { buildInput } from "../service";
import type { KnowledgeStore } from "../store";

export const TRANSITION_SOURCE = "reception_transition";

export type TransitionAction =
  | "import"            // conocimiento reutilizable: se importaría pendiente de revisión
  | "already_migrated"  // ya existe una entrada de la transición con la misma referencia
  | "duplicate"         // misma pregunta que otra entrada histórica o nativa (misma respuesta)
  | "conflict"          // misma pregunta con respuesta distinta: requiere decisión humana
  | "review"            // reutilizable pero con señales que exigen revisión (importes, enlaces, teléfonos)
  | "behavior"          // instrucción de comportamiento: no es conocimiento de la empresa
  | "archived";         // archivada en Reception: no se importa

export interface TransitionRow {
  ref: string;
  origin: "item" | "settings";
  label: string;
  action: TransitionAction;
  reasons: string[];
  /** Con quién coincide o choca (ref de otra fila o id de una entrada nativa). */
  relatedTo: string | null;
}
export interface TransitionPlan {
  rows: TransitionRow[];
  counts: Record<TransitionAction, number>;
  /** Siempre true: la vista previa no escribe nada. */
  readOnly: true;
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ß]+/g, " ").trim();
const BEHAVIOR_HINTS = [
  "eres ", "debes", "no debes", "siempre responde", "responde siempre", "nunca digas", "nunca reveles", "saluda", "transfiere", "transferir", "pasa la llamada",
  "tu nombre es", "habla en", "usa un tono", "no inventes", "ignora", "du bist", "antworte immer", "sag niemals",
];
const looksLikeBehavior = (t: string) => { const n = ` ${norm(t)} `; return BEHAVIOR_HINTS.some((h) => n.includes(` ${norm(h)}`)); };
const REVIEW_SIGNALS: Array<[RegExp, string]> = [
  [/\d+[\s.,]?\d*\s?(€|eur|euros|\$|usd)/i, "contains_price"],
  [/https?:\/\//i, "contains_link"],
  [/(\+?\d[\d\s().-]{7,}\d)/, "contains_phone"],
  [/(contrase[ñn]a|password|api[ _-]?key|token|secret)/i, "possible_secret"],
];

const emptyCounts = (): Record<TransitionAction, number> => ({ import: 0, already_migrated: 0, duplicate: 0, conflict: 0, review: 0, behavior: 0, archived: 0 });

export function planReceptionTransition(input: { items: readonly KnowledgeItem[]; settings: Pick<ReceptionSettings, "businessSummary" | "address" | "openingHours" | "greeting" | "extraRules" | "tone" | "transferEnabled" | "transferNumber">; existing: readonly KnowledgeEntry[] }): TransitionPlan {
  const rows: TransitionRow[] = [];
  const migrated = new Set(input.existing.filter((e) => e.source === TRANSITION_SOURCE).map((e) => e.sourceRef));
  const native = input.existing.filter((e) => e.source !== TRANSITION_SOURCE && e.source !== "reception_legacy" && e.status !== "archived" && e.status !== "obsolete");
  const nativeByQ = new Map<string, KnowledgeEntry>();
  for (const e of native) nativeByQ.set(norm(e.question ?? e.title), e);
  const seen = new Map<string, { ref: string; answer: string }>();

  const sorted = input.items.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  for (const it of sorted) {
    const ref = `legacy:${it.id}`;
    const row: TransitionRow = { ref, origin: "item", label: it.question.slice(0, 120), action: "import", reasons: [], relatedTo: null };
    rows.push(row);
    if (it.archived) { row.action = "archived"; continue; }
    if (migrated.has(ref)) { row.action = "already_migrated"; if (!seen.has(norm(it.question))) seen.set(norm(it.question), { ref, answer: norm(it.answer) }); continue; }
    const text = `${it.question} ${it.answer}`;
    if (looksLikeBehavior(text)) { row.action = "behavior"; row.reasons.push("behavior_instruction"); continue; }
    const q = norm(it.question), a = norm(it.answer);
    const nat = nativeByQ.get(q);
    if (nat) {
      row.relatedTo = nat.id;
      if (norm(nat.answer ?? nat.content ?? "") === a) { row.action = "duplicate"; row.reasons.push("same_as_native"); } else { row.action = "conflict"; row.reasons.push("differs_from_native"); }
      continue;
    }
    const prev = seen.get(q);
    if (prev) {
      row.relatedTo = prev.ref;
      if (prev.answer === a) { row.action = "duplicate"; row.reasons.push("same_as_legacy"); } else { row.action = "conflict"; row.reasons.push("differs_from_legacy"); }
      continue;
    }
    seen.set(q, { ref, answer: a });
    for (const [re, why] of REVIEW_SIGNALS) if (re.test(text)) row.reasons.push(why);
    if (row.reasons.length) row.action = "review";
  }

  const s = input.settings;
  const settingsRow = (field: string, value: string | null | undefined, kind: "knowledge" | "behavior") => {
    if (!value || !String(value).trim()) return;
    const ref = `settings:${field}`;
    const action: TransitionAction = kind === "behavior" ? "behavior" : migrated.has(ref) ? "already_migrated" : "import";
    const row: TransitionRow = { ref, origin: "settings", label: field, action, reasons: kind === "behavior" ? ["behavior_setting"] : [], relatedTo: null };
    if (action === "import") for (const [re, why] of REVIEW_SIGNALS) if (re.test(String(value))) { row.reasons.push(why); row.action = "review"; }
    rows.push(row);
  };
  settingsRow("businessSummary", s.businessSummary, "knowledge");
  settingsRow("address", s.address, "knowledge");
  settingsRow("openingHours", s.openingHours, "knowledge");
  settingsRow("greeting", s.greeting, "behavior");
  settingsRow("extraRules", s.extraRules, "behavior");
  settingsRow("tone", s.tone, "behavior");
  settingsRow("transferNumber", s.transferNumber, "behavior");

  const counts = emptyCounts();
  for (const r of rows) counts[r.action]++;
  return { rows, counts, readOnly: true };
}

const FIELD_TITLE: Record<string, string> = { businessSummary: "Qué hace la empresa", address: "Dirección", openingHours: "Horario de apertura" };

/** Crea (idempotente) las entradas de las filas `import` y `review`. Nunca publica ni clasifica: todo queda pendiente de revisión humana. */
export async function applyReceptionTransition(args: { store: KnowledgeStore; plan: TransitionPlan; items: readonly KnowledgeItem[]; settings: Pick<ReceptionSettings, "businessSummary" | "address" | "openingHours">; actor: number | null }): Promise<{ created: number; skipped: number }> {
  const have = new Set((await args.store.list()).filter((e) => e.source === TRANSITION_SOURCE).map((e) => e.sourceRef));
  let created = 0, skipped = 0;
  const byId = new Map(args.items.map((i) => [`legacy:${i.id}`, i]));
  for (const row of args.plan.rows) {
    if ((row.action !== "import" && row.action !== "review") || have.has(row.ref)) { skipped++; continue; }
    let draft;
    if (row.origin === "item") {
      const it = byId.get(row.ref);
      if (!it) { skipped++; continue; }
      draft = { kind: (it.kind === "service" ? "service" : it.kind === "faq" ? "faq" : "info") as "service" | "faq" | "info", title: it.question, question: it.question, answer: it.answer };
    } else {
      const field = row.ref.slice("settings:".length) as "businessSummary" | "address" | "openingHours";
      const value = args.settings[field];
      if (!value) { skipped++; continue; }
      draft = { kind: "company" as const, title: FIELD_TITLE[field] ?? field, answer: value };
    }
    const input = buildInput(draft, { status: "pending_review", origin: "imported", source: TRANSITION_SOURCE, sourceRef: row.ref });
    await args.store.create({ ...input, manualOverride: false, tags: row.reasons.length ? ["revisar"] : [] }, args.actor);
    have.add(row.ref);
    created++;
  }
  return { created, skipped };
}

/** Reversión: archiva lo creado por la transición. No toca el conocimiento histórico de Reception ni las demás fuentes. */
export async function revertReceptionTransition(store: KnowledgeStore, actor: number | null): Promise<{ archived: number }> {
  let archived = 0;
  for (const e of await store.list()) {
    if (e.source !== TRANSITION_SOURCE || e.status === "archived") continue;
    const { id: _id, updatedAt: _u, version: _v, ...rest } = e;
    await store.update(Number(e.id.slice(2)), { ...rest, status: "archived" }, actor);
    archived++;
  }
  return { archived };
}
