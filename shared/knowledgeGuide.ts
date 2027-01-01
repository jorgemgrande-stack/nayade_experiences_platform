/**
 * Guía de comportamiento por asistente (entrenamiento, fase 2a) — reglas puras y deterministas, sin modelo ni red.
 *
 * La guía y los casos de entrenamiento se guardan como entradas de uso «training» (ningún asistente las recibe como
 * conocimiento) con una fuente propia, que las saca de las listas y de la edición genérica. Todavía NO se aplican a ningún asistente.
 */
import { KNOWLEDGE_LIMITS, channelModeOf, normalizeText, usageOf, type KnowledgeEntry, type TrainingTopic } from "./knowledge";

export const GUIDE_ASSISTANTS = ["voice", "whatsapp", "web_chat"] as const;
export type GuideAssistant = (typeof GUIDE_ASSISTANTS)[number];

export const GUIDE_SOURCE = "behaviour_guide";
export const CASE_SOURCE = "training_case";
/** Entradas de uso interno de esta función: no son conocimiento y no se gestionan desde las pantallas genéricas. */
export const isGuideArtifact = (e: { source: string }): boolean => e.source === GUIDE_SOURCE || e.source === CASE_SOURCE;

export const guideRef = (a: GuideAssistant) => a as string;
export const draftRef = (a: GuideAssistant) => `${a}:draft`;

/** Tope de caracteres de la guía por asistente (la voz dispone de menos contexto y de menos tiempo). */
export const GUIDE_BUDGET: Record<GuideAssistant, number> = { voice: 3000, whatsapp: 6000, web_chat: 6000 };

export const GUIDE_SECTIONS = ["personality", "behaviour", "selling", "sectors", "objections", "cross_sell", "closing", "refusals", "examples"] as const;
export type GuideSection = (typeof GUIDE_SECTIONS)[number];
const SECTION_OF: Record<TrainingTopic, GuideSection> = {
  personality: "personality", behaviour: "behaviour", arguments: "selling", sectors: "sectors", objections: "objections",
  negotiation: "objections", cross_sell: "cross_sell", closing: "closing", refusals: "refusals", examples: "examples",
};

export type GuideLang = "es" | "de";
const HEADINGS: Record<GuideLang, Record<GuideSection, string>> = {
  es: { personality: "Identidad y personalidad", behaviour: "Comportamiento", selling: "Venta consultiva y argumentos", sectors: "Sectores", objections: "Objeciones y negociación", cross_sell: "Venta cruzada", closing: "Cierre", refusals: "Cuando el cliente dice que no", examples: "Ejemplos" },
  de: { personality: "Identität und Persönlichkeit", behaviour: "Verhalten", selling: "Beratender Verkauf und Argumente", sectors: "Branchen", objections: "Einwände und Verhandlung", cross_sell: "Zusatzverkauf", closing: "Abschluss", refusals: "Wenn der Kunde Nein sagt", examples: "Beispiele" },
};

export interface GuideItem { id: string; title: string }
export interface CompiledGuide {
  text: string;
  included: GuideItem[];
  /** budget: no cabe · no_channel: entrenamiento publicado sin ningún asistente marcado. */
  omitted: Array<GuideItem & { reason: "budget" | "no_channel" }>;
}

const clean = (s: string | null | undefined) => (s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\s*\n\s*/g, " ").trim();

function line(e: KnowledgeEntry): string {
  const q = clean(e.question);
  const body = [clean(e.answer), clean(e.content)].filter(Boolean).join(" ");
  return `- ${clean(e.title)}: ${q ? `«${q}» → ` : ""}${body}`;
}

const sectionOf = (e: KnowledgeEntry): GuideSection => SECTION_OF[e.category as TrainingTopic] ?? "behaviour";

/** Solo entrenamiento PUBLICADO, vigente y dirigido a ese asistente. Nunca información ni confidencial. */
export function compileGuide(entries: readonly KnowledgeEntry[], assistant: GuideAssistant, opts: { lang?: GuideLang; budget?: number; now?: number } = {}): CompiledGuide {
  const now = opts.now ?? Date.now();
  const budget = opts.budget ?? GUIDE_BUDGET[assistant];
  const headings = HEADINGS[opts.lang ?? "es"];
  const training = entries.filter((e) =>
    usageOf(e) === "training" && e.status === "published" && !isGuideArtifact(e) &&
    (e.validFrom == null || e.validFrom <= now) && (e.validUntil == null || e.validUntil >= now));
  const omitted: CompiledGuide["omitted"] = training.filter((e) => channelModeOf(e) !== "selected").map((e) => ({ id: e.id, title: e.title, reason: "no_channel" }));
  const mine = training.filter((e) => channelModeOf(e) === "selected" && e.channels.includes(assistant));
  const included: GuideItem[] = [];
  const blocks: string[] = [];
  let used = 0;
  for (const section of GUIDE_SECTIONS) {
    const inSection = mine.filter((e) => sectionOf(e) === section).sort((a, b) => b.priority - a.priority || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
    const lines: string[] = [];
    for (const e of inSection) {
      const text = line(e);
      const heading = lines.length ? 0 : (blocks.length ? 2 : 0) + `## ${headings[section]}`.length;
      const cost = heading + 1 + text.length;
      if (used + cost > budget) { omitted.push({ id: e.id, title: e.title, reason: "budget" }); continue; }
      used += cost;
      lines.push(text);
      included.push({ id: e.id, title: e.title });
    }
    if (lines.length) blocks.push([`## ${headings[section]}`, ...lines].join("\n"));
  }
  return { text: blocks.join("\n\n"), included, omitted };
}

// ── Barrera frente a lo confidencial ──────────────────────────────────────────
/** Palabras seguidas que delatan una copia. Un texto confidencial más corto se compara entero (desde 4 palabras). */
export const LEAK_NGRAM = 6;
const LEAK_MIN_WORDS = 4;

const NUMBER = String.raw`\d+(?:[.,]\d+)*`;
const AMOUNT = new RegExp(String.raw`(${NUMBER})\s*(%|€|por\s*ciento|prozent|percent|euros?\b|eur\b)|€\s*(${NUMBER})`, "gi");

/** Importes y porcentajes en forma canónica: «37,5 %», «37.5 por ciento» → «37.5%»; «1.500 euros», «€1500» → «1500€». */
export function amounts(s: string): string[] {
  const out = new Set<string>();
  const re = new RegExp(AMOUNT.source, AMOUNT.flags);
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const raw = (m[1] ?? m[3]).replace(/[.,](?=\d{3}(\D|$))/g, "").replace(",", ".");
    const unit = m[3] != null || /^(€|eur)/i.test(m[2]) ? "€" : "%";
    out.add(`${Number(raw)}${unit}`);
  }
  return Array.from(out);
}

export interface ConfidentialLeak { entryId: string; title: string; kind: "text" | "amount"; fragment: string }

/**
 * ¿Lleva la guía texto o cifras de algo confidencial? Determinista: copia literal (salvo mayúsculas, acentos y signos) e importes o
 * porcentajes. LÍMITES: no detecta paráfrasis, traducciones, cifras escritas con letras, cifras sin «%» o «€» ni claves de menos de
 * cuatro palabras. Es una red de seguridad: no sustituye la lectura humana antes de aprobar.
 */
export function confidentialLeaks(guide: string, entries: readonly KnowledgeEntry[]): ConfidentialLeak[] {
  const haystack = ` ${normalizeText(guide)} `;
  const guideAmounts = new Set(amounts(guide));
  const out: ConfidentialLeak[] = [];
  for (const e of entries) {
    if (usageOf(e) !== "confidential") continue;
    const fields = [e.title, e.question, e.answer, e.content].filter((f): f is string => !!f);
    let text: string | null = null;
    for (const f of fields) {
      const words = normalizeText(f).split(" ").filter(Boolean);
      if (words.length < LEAK_MIN_WORDS) continue;
      const n = Math.min(LEAK_NGRAM, words.length);
      for (let i = 0; i + n <= words.length && !text; i++) {
        const gram = words.slice(i, i + n).join(" ");
        if (haystack.includes(` ${gram} `)) text = gram;
      }
      if (text) break;
    }
    if (text) out.push({ entryId: e.id, title: e.title, kind: "text", fragment: text });
    const amount = amounts(fields.join("\n")).find((a) => guideAmounts.has(a));
    if (amount) out.push({ entryId: e.id, title: e.title, kind: "amount", fragment: amount });
  }
  return out;
}

// ── Casos de entrenamiento y evaluación ───────────────────────────────────────
export const CASE_LIMITS = { titleMax: KNOWLEDGE_LIMITS.titleMax, customerMax: KNOWLEDGE_LIMITS.questionMax, expectedMax: KNOWLEDGE_LIMITS.answerMax, phrasesMax: 20, phraseMax: 120 } as const;

export interface TrainingCase {
  id: number;
  title: string;
  customerSays: string;
  expected: string;
  mustNotSay: string[];
  /** Vacío: vale para todos los asistentes. */
  assistants: GuideAssistant[];
}

export interface ForbiddenHit { caseId: number; title: string; phrase: string }

/** Frases prohibidas de los casos que aparecen tal cual en la guía (aunque sea dentro de «no digas…»: revisarlo a mano). */
export function forbiddenPhrases(guide: string, cases: readonly TrainingCase[], assistant: GuideAssistant): ForbiddenHit[] {
  const haystack = ` ${normalizeText(guide)} `;
  const out: ForbiddenHit[] = [];
  for (const c of cases) {
    if (c.assistants.length && !c.assistants.includes(assistant)) continue;
    for (const phrase of c.mustNotSay) {
      const p = normalizeText(phrase);
      if (p && haystack.includes(` ${p} `)) out.push({ caseId: c.id, title: c.title, phrase });
    }
  }
  return out;
}
