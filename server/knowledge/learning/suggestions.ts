/**
 * Generación de «Mejoras sugeridas»: lógica pura, determinista, sin IA ni red.
 * Agrupa preguntas similares (normalización + raíz ligera de shared/knowledge, similitud de Jaccard), exige recurrencia y
 * variedad de interlocutores, elimina datos personales y devuelve propuestas `ai_proposed` / `pending_review` SIN respuesta.
 * Nada de esto entra en el conocimiento oficial sin una acción humana (ver service.ts).
 */
import { contentHash, fingerprintStem, normalizeText, tokenize } from "../../../shared/knowledge";
import { placeholderCount, redactPersonalData } from "./redactor";
import { isGapSignal, type QuestionSignal } from "./signals";

export interface SuggestionOptions {
  /** Repeticiones mínimas (por defecto 3). */
  minOccurrences?: number;
  /** Interlocutores distintos mínimos (por defecto 3: anonimato k=3 y evita proponer por una sola persona insistente). */
  minActors?: number;
  /** Umbral de similitud de Jaccard para fusionar variantes (por defecto 0.6). */
  similarity?: number;
  maxQuestionChars?: number;
  /** Huellas ya descartadas o con «no volver a sugerir». */
  suppressed?: ReadonlySet<string>;
}

export interface Suggestion {
  /** Huella estable de la pregunta (identifica el tema aunque cambie la redacción exacta del representante). */
  fingerprint: string;
  question: string;
  occurrences: number;
  distinctActors: number;
  byOutcome: Record<string, number>;
  firstSeen: number;
  lastSeen: number;
  lang: string | null;
  origin: "ai_proposed";
  status: "pending_review";
}

export interface SuggestionReport {
  suggestions: Suggestion[];
  /** Cuántas señales entraron, cuáles eran hueco, cuáles se descartaron y por qué: sin contenido de clientes. */
  stats: { signals: number; gap: number; noText: number; tooPersonal: number; belowThreshold: number; suppressed: number; groups: number };
}

const DEFAULTS = { minOccurrences: 3, minActors: 3, similarity: 0.6, maxQuestionChars: 200 } as const;

/** Conjunto de raíces de la pregunta, sin marcadores de redacción. */
export function questionTokens(redacted: string): string[] {
  const withoutMarks = redacted.replace(/\[[a-z]+\]/g, " ");
  return Array.from(new Set(tokenize(withoutMarks).map(fingerprintStem))).sort();
}

export function fingerprintOf(tokens: readonly string[]): string {
  return contentHash([tokens.join(" ")]);
}

function jaccard(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  let inter = 0;
  a.forEach((t) => { if (sb.has(t)) inter++; });
  return inter / (a.length + b.length - inter);
}

interface Item { text: string; tokens: string[]; s: QuestionSignal }
interface Group { tokens: string[]; items: Item[] }

export function buildSuggestions(signals: readonly QuestionSignal[], opts: SuggestionOptions = {}): SuggestionReport {
  const o = { ...DEFAULTS, ...opts };
  const stats = { signals: signals.length, gap: 0, noText: 0, tooPersonal: 0, belowThreshold: 0, suppressed: 0, groups: 0 };
  const items: Item[] = [];
  for (const s of signals) {
    if (!isGapSignal(s)) continue;
    stats.gap++;
    if (!s.text || !s.text.trim()) { stats.noText++; continue; }
    const text = redactPersonalData(s.text).slice(0, o.maxQuestionChars);
    const tokens = questionTokens(text);
    // Casi todo era dato personal o no queda contenido temático: no es una pregunta genérica reutilizable.
    if (tokens.length < 2 || placeholderCount(text) > 2) { stats.tooPersonal++; continue; }
    items.push({ text, tokens, s });
  }
  // Orden determinista: el resultado no depende del orden de llegada.
  items.sort((a, b) => a.tokens.join(" ").localeCompare(b.tokens.join(" ")) || a.text.localeCompare(b.text) || a.s.at - b.s.at || a.s.actorKey.localeCompare(b.s.actorKey));

  const groups: Group[] = [];
  for (const it of items) {
    let best: Group | null = null;
    let bestSim = 0;
    for (const g of groups) {
      const sim = jaccard(it.tokens, g.tokens);
      if (sim >= o.similarity && sim > bestSim) { best = g; bestSim = sim; }
    }
    if (best) {
      best.items.push(it);
      // El tema del grupo es la intersección estable: mantiene la huella aunque lleguen variantes más largas.
      const inter = best.tokens.filter((t) => it.tokens.includes(t));
      if (inter.length >= 2) best.tokens = inter;
    } else groups.push({ tokens: it.tokens, items: [it] });
  }
  stats.groups = groups.length;

  const suggestions: Suggestion[] = [];
  for (const g of groups) {
    const actors = new Set(g.items.map((i) => i.s.actorKey));
    if (g.items.length < o.minOccurrences || actors.size < o.minActors) { stats.belowThreshold++; continue; }
    const fingerprint = fingerprintOf(g.tokens);
    if (o.suppressed?.has(fingerprint)) { stats.suppressed++; continue; }
    // Representante: el texto redactado más frecuente; a igualdad, el más corto y luego el alfabético.
    const freq = new Map<string, number>();
    g.items.forEach((i) => freq.set(i.text, (freq.get(i.text) ?? 0) + 1));
    const rep = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0]))[0][0];
    const byOutcome: Record<string, number> = {};
    g.items.forEach((i) => { const k = i.s.kind === "insufficient_query" ? "insufficient" : (i.s.outcome ?? "unknown"); byOutcome[k] = (byOutcome[k] ?? 0) + 1; });
    const langs = new Map<string, number>();
    g.items.forEach((i) => { if (i.s.lang) langs.set(i.s.lang, (langs.get(i.s.lang) ?? 0) + 1); });
    const lang = Array.from(langs.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
    suggestions.push({
      fingerprint, question: rep, occurrences: g.items.length, distinctActors: actors.size, byOutcome,
      firstSeen: Math.min(...g.items.map((i) => i.s.at)), lastSeen: Math.max(...g.items.map((i) => i.s.at)), lang,
      origin: "ai_proposed", status: "pending_review",
    });
  }
  suggestions.sort((a, b) => b.occurrences - a.occurrences || b.distinctActors - a.distinctActors || a.fingerprint.localeCompare(b.fingerprint));
  return { suggestions, stats };
}

/** Huella de una pregunta escrita por una persona (para «no volver a sugerir» aunque no venga de una propuesta). */
export function fingerprintOfQuestion(question: string): string {
  return fingerprintOf(questionTokens(redactPersonalData(normalizeText(question) ? question : "")));
}
