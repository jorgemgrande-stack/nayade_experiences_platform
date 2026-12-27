/**
 * Simulación del piloto big-elephant: módulo PURO y de solo lectura. Compara el conocimiento histórico de Elea con una
 * «fuente de catálogo autorizada» INYECTADA y genera (1) un informe de diferencias y (2) las 10 preguntas de aceptación con la
 * recuperación que se haría y la información que falta. No reescribe nada, no publica nada y no presenta nada como operativo.
 *
 * Los nombres y precios definitivos NO son constantes de Elephant Knowledge: llegan siempre por `AuthorizedCatalog`.
 */
import { contentHash, retrieveKnowledge, type KnowledgeEntry, type RetrieveResult } from "../../../shared/knowledge";

// ── Catálogo autorizado (dato inyectado) ──────────────────────────────────────
export interface CatalogProduct {
  key: string;
  /** Nombre comercial autorizado vigente. */
  name: string;
  /** Denominaciones anteriores conocidas (históricas / técnicas / obsoletas) que ahora se sustituyen por `name`. */
  formerNames?: string[];
  priceNet?: number | null;
  currency?: string;
  period?: "month" | "year" | "once";
  /** Qué incluye (p. ej. en un paquete). Si no viene, NO se inventa. */
  includes?: string[];
  /** Estado de disponibilidad confirmado por Dirección (no se deduce). */
  availability?: "available" | "pilot" | "soon" | null;
}
export interface AuthorizedCatalog { products: CatalogProduct[]; priceNote?: string }

// ── Denominaciones antiguas ───────────────────────────────────────────────────
export type TermCategory = "historical_name" | "technical_name" | "obsolete_commercial_reference";
export interface LegacyTerm { term: string; category: TermCategory; note: string }

/** Lista base de denominaciones anteriores conocidas; el catálogo puede ampliarla vía `formerNames` (categoría histórica). */
export const KNOWN_LEGACY_TERMS: readonly LegacyTerm[] = [
  { term: "Elephant Phone", category: "historical_name", note: "Nombre histórico del producto de telefonía." },
  { term: "Elephant Voice IA", category: "obsolete_commercial_reference", note: "Referencia comercial anterior a la nomenclatura actual." },
  { term: "Voice IA", category: "obsolete_commercial_reference", note: "Referencia comercial anterior a la nomenclatura actual." },
  { term: "WhatsApp IA", category: "obsolete_commercial_reference", note: "Referencia comercial anterior («IA» en vez de «AI»)." },
  { term: "Elephant Net", category: "historical_name", note: "Denominación histórica; no consta en el catálogo autorizado salvo que se inyecte." },
  { term: "elephant_phone", category: "technical_name", note: "Identificador técnico interno: no debe aparecer en textos para clientes." },
  { term: "whatsapp_ia", category: "technical_name", note: "Identificador técnico interno: no debe aparecer en textos para clientes." },
  { term: "reception_ai", category: "technical_name", note: "Identificador técnico interno: no debe aparecer en textos para clientes." },
];

export interface TermFinding {
  line: number;
  term: string;
  category: TermCategory;
  note: string;
  /** Producto del catálogo autorizado que lo sustituye, si el catálogo lo declara; null = requiere decisión de Dirección. */
  replacementKey: string | null;
  authorizedName: string | null;
  excerpt: string;
}
export interface DifferenceReport {
  findings: TermFinding[];
  /** Nombres «Elephant X» del texto que no son producto del catálogo ni denominación antigua: no se juzgan, se listan. */
  unverifiedNames: string[];
  /** Productos del catálogo autorizado que el texto histórico no menciona (por nombre ni denominación anterior). */
  missingFromKnowledge: string[];
  priceDifferences: Array<{ kind: "knowledge_defers_prices_catalog_has_them" | "price_in_text_differs"; detail: string }>;
  summary: { findings: number; byCategory: Record<TermCategory, number>; needsDecision: number; missingProducts: number };
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function termList(catalog: AuthorizedCatalog): Array<LegacyTerm & { replacementKey: string | null }> {
  const out = new Map<string, LegacyTerm & { replacementKey: string | null }>();
  KNOWN_LEGACY_TERMS.forEach((t) => out.set(t.term.toLowerCase(), { ...t, replacementKey: null }));
  catalog.products.forEach((p) => (p.formerNames ?? []).forEach((n) => {
    const k = n.toLowerCase();
    const known = out.get(k);
    out.set(k, { term: n, category: known?.category ?? "historical_name", note: known?.note ?? `Denominación anterior declarada por el catálogo para «${p.name}».`, replacementKey: p.key });
  }));
  // Orden de prioridad: la más larga primero (así «Elephant Voice IA» gana a «Voice IA»).
  return Array.from(out.values()).sort((a, b) => b.term.length - a.term.length || a.term.localeCompare(b.term));
}

export function analyzeDifferences(historicText: string, catalog: AuthorizedCatalog): DifferenceReport {
  const byKey = new Map(catalog.products.map((p) => [p.key, p]));
  const terms = termList(catalog);
  const lines = historicText.split(/\r?\n/);
  const findings: TermFinding[] = [];
  lines.forEach((line, i) => {
    const taken: Array<[number, number]> = [];
    terms.forEach((t) => {
      const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(t.term)}(?![\\p{L}\\p{N}_])`, "giu");
      let m: RegExpExecArray | null;
      while ((m = re.exec(line))) {
        const [a, b] = [m.index, m.index + m[0].length];
        if (taken.some(([x, y]) => a < y && b > x)) continue;
        taken.push([a, b]);
        const prod = t.replacementKey ? byKey.get(t.replacementKey) : undefined;
        findings.push({
          line: i + 1, term: m[0], category: t.category, note: t.note, replacementKey: prod ? prod.key : null,
          authorizedName: prod ? prod.name : null, excerpt: line.slice(Math.max(0, a - 30), Math.min(line.length, b + 30)).trim(),
        });
      }
    });
  });
  findings.sort((a, b) => a.line - b.line || a.term.localeCompare(b.term));

  const known = new Set<string>([...terms.map((t) => t.term.toLowerCase()), ...catalog.products.map((p) => p.name.toLowerCase())]);
  const unverified = new Set<string>();
  (historicText.match(/\bElephant [A-Z][A-Za-z]+(?: (?:IA|AI))?/g) ?? []).forEach((n) => { if (!known.has(n.toLowerCase())) unverified.add(n); });

  const lower = historicText.toLowerCase();
  const missing = catalog.products
    .filter((p) => ![p.name, ...(p.formerNames ?? [])].some((n) => lower.includes(n.toLowerCase())))
    .map((p) => p.name);

  const priceDifferences: DifferenceReport["priceDifferences"] = [];
  const priced = catalog.products.filter((p) => p.priceNet != null);
  if (priced.length && /(no los das|no los des|no los estimes|los confirma el equipo)/i.test(historicText)) {
    priceDifferences.push({ kind: "knowledge_defers_prices_catalog_has_them", detail: "El texto histórico remite los precios al equipo comercial; el catálogo autorizado ya trae precios. Decidir si Elea debe darlos antes de cambiar nada." });
  }
  const amounts = Array.from(historicText.matchAll(/(\d+(?:[.,]\d+)?)\s?(?:€|euros?)/gi)).map((m) => Number(m[1].replace(",", ".")));
  const catalogAmounts = new Set(priced.map((p) => p.priceNet as number));
  amounts.forEach((a) => { if (!catalogAmounts.has(a)) priceDifferences.push({ kind: "price_in_text_differs", detail: `El texto menciona ${a} € que no coincide con ningún precio del catálogo autorizado.` }); });

  const byCategory: Record<TermCategory, number> = { historical_name: 0, technical_name: 0, obsolete_commercial_reference: 0 };
  findings.forEach((f) => { byCategory[f.category]++; });
  return {
    findings, unverifiedNames: Array.from(unverified).sort(), missingFromKnowledge: missing, priceDifferences,
    summary: { findings: findings.length, byCategory, needsDecision: findings.filter((f) => !f.replacementKey).length, missingProducts: missing.length },
  };
}

// ── Entradas simuladas para recuperar ─────────────────────────────────────────
const NOW_SIM = Date.UTC(2026, 11, 26);
export function historicToEntries(text: string): KnowledgeEntry[] {
  // Cada línea con contenido es una entrada. SUPUESTO de simulación: nivel público y publicada (el piloto real exige clasificarla).
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 3).map((l, i) => base({
    id: `elea:${i + 1}`, kind: "info", title: l.split(/[:.]/)[0].slice(0, 120), content: l, source: "elea_historic",
  }));
}
export function catalogToEntries(c: AuthorizedCatalog): KnowledgeEntry[] {
  return c.products.map((p) => {
    const bits: string[] = [];
    if (p.priceNet != null) bits.push(`${p.priceNet} ${p.currency ?? "EUR"}${p.period === "year" ? " al año" : p.period === "once" ? " único" : " al mes"}, sin IVA`);
    if (p.includes?.length) bits.push(`incluye: ${p.includes.join(", ")}`);
    if (p.availability) bits.push(`disponibilidad: ${p.availability}`);
    return base({ id: `cat:${p.key}`, kind: "product", title: p.name, content: `${p.name}${bits.length ? " — " + bits.join("; ") : ""}`, source: "catalog_authorized", dynamic: p.priceNet != null, tags: [p.key, ...(p.formerNames ?? [])] });
  });
}
function base(o: Partial<KnowledgeEntry> & Pick<KnowledgeEntry, "id" | "kind" | "title" | "source">): KnowledgeEntry {
  return {
    question: null, answer: null, content: null, category: null, lang: "es", tags: [], level: "public", channels: [], status: "published", origin: "imported",
    sourceRef: null, url: null, priority: 0, validFrom: null, validUntil: null, updatedAt: NOW_SIM, hash: contentHash([o.title, o.content]), version: 1,
    conflictKey: null, manualOverride: false, dynamic: false, ...o,
  };
}

// ── Preguntas de aceptación ───────────────────────────────────────────────────
export interface Need { id: string; label: string; satisfied: (ctx: { text: string; catalog: AuthorizedCatalog; facts: Record<string, string> }) => boolean }
export interface AcceptanceQuestion { id: string; question: string; needs: Need[] }

const has = (t: string, re: RegExp) => re.test(t);
const allPriced = (c: AuthorizedCatalog) => c.products.length > 0 && c.products.every((p) => p.priceNet != null);
const NEED = {
  company: { id: "company_description", label: "Descripción de la empresa y la plataforma", satisfied: ({ text }) => has(text, /plataforma/i) },
  families: { id: "product_list", label: "Lista de productos con nombres autorizados", satisfied: ({ catalog }) => catalog.products.length > 0 },
  voiceVsReception: { id: "voice_vs_reception", label: "Diferencia verificada entre Voice y Reception AI (no consta en ninguna fuente aportada)", satisfied: ({ facts }) => !!facts.voice_vs_reception },
  connectIncludes: { id: "connect_composition", label: "Qué incluye Connect (composición confirmada)", satisfied: ({ catalog }) => !!catalog.products.find((p) => p.key === "connect")?.includes?.length },
  prices: { id: "module_prices", label: "Precio de cada módulo (catálogo autorizado)", satisfied: ({ catalog }) => allPriced(catalog) },
  waIndependent: { id: "whatsapp_ai_independent", label: "Confirmación de que WhatsApp AI se contrata por separado", satisfied: ({ facts }) => !!facts.whatsapp_ai_independent },
  ownNumber: { id: "own_number", label: "Política de número propio / portabilidad / numeración", satisfied: ({ facts }) => !!facts.own_number },
  demo: { id: "demo_process", label: "Cómo solicitar una demostración", satisfied: ({ text }) => has(text, /demostraci[oó]n/i) },
  migration: { id: "migration_process", label: "Proceso de migración de datos", satisfied: ({ facts }) => !!facts.migration },
  noAnswer: { id: "no_answer_policy", label: "Qué ocurre si nadie contesta (horarios, buzón, desvío, devolución de llamada)", satisfied: ({ facts }) => !!facts.no_answer_policy },
} satisfies Record<string, Need>;

export const ACCEPTANCE_QUESTIONS: readonly AcceptanceQuestion[] = [
  { id: "q1", question: "¿Qué es Big Elephant?", needs: [NEED.company] },
  { id: "q2", question: "¿Qué productos ofrecéis?", needs: [NEED.families] },
  { id: "q3", question: "¿Cuál es la diferencia entre Voice y Reception AI?", needs: [NEED.voiceVsReception] },
  { id: "q4", question: "¿Qué incluye Connect?", needs: [NEED.connectIncludes] },
  { id: "q5", question: "¿Cuánto cuesta cada módulo?", needs: [NEED.prices] },
  { id: "q6", question: "¿WhatsApp AI se puede contratar de forma independiente?", needs: [NEED.waIndependent] },
  { id: "q7", question: "¿Puedo usar mi propio número de teléfono?", needs: [NEED.ownNumber] },
  { id: "q8", question: "¿Puedo pedir una demostración?", needs: [NEED.demo] },
  { id: "q9", question: "¿Cómo se migran mis datos desde otro proveedor?", needs: [NEED.migration] },
  { id: "q10", question: "¿Qué pasa si nadie contesta la llamada?", needs: [NEED.noAnswer] },
];

export interface AcceptanceRow {
  id: string;
  question: string;
  retrieval: { insufficient: boolean; hits: Array<{ id: string; title: string; source: string; score: number }>; conflicts: number };
  missing: string[];
  /** La información necesaria consta en las fuentes, pero la recuperación léxica no la encuentra con esta pregunta (hueco de vocabulario). */
  retrievalGap: boolean;
  /** reliable: la información necesaria consta; incomplete: falta información aunque haya texto relacionado; not_answerable: sin evidencia ni datos. */
  verdict: "reliable" | "incomplete" | "not_answerable";
}

export function runAcceptance(historicText: string, catalog: AuthorizedCatalog, facts: Record<string, string> = {}): { rows: AcceptanceRow[]; summary: Record<AcceptanceRow["verdict"], number> } {
  const entries = [...historicToEntries(historicText), ...catalogToEntries(catalog)];
  const ctx = { text: historicText, catalog, facts };
  const rows = ACCEPTANCE_QUESTIONS.map((q): AcceptanceRow => {
    const r: RetrieveResult = retrieveKnowledge(entries, q.question, { channel: "whatsapp" }, { now: NOW_SIM + 1000, lang: "es" });
    const missing = q.needs.filter((n) => !n.satisfied(ctx)).map((n) => n.label);
    const retrievalGap = missing.length === 0 && r.insufficient;
    // Fiable solo si la información consta Y la recuperación la encuentra; si no, nunca se da por contestable.
    const verdict: AcceptanceRow["verdict"] = missing.length === 0 && !r.insufficient ? "reliable" : r.insufficient ? "not_answerable" : "incomplete";
    return {
      id: q.id, question: q.question,
      retrieval: { insufficient: r.insufficient, hits: r.hits.map((h) => ({ id: h.entry.id, title: h.entry.title, source: h.entry.source, score: Math.round(h.score * 10) / 10 })), conflicts: r.conflicts.length },
      missing, retrievalGap, verdict,
    };
  });
  const summary = { reliable: 0, incomplete: 0, not_answerable: 0 };
  rows.forEach((r) => { summary[r.verdict]++; });
  return { rows, summary };
}
