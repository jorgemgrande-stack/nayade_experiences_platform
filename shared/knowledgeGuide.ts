/**
 * Guía de comportamiento por asistente (entrenamiento, fase 2a) — reglas puras y deterministas, sin modelo ni red.
 *
 * La guía y los casos de entrenamiento se guardan como entradas de uso «training» (ningún asistente las recibe como
 * conocimiento) con una fuente propia, que las saca de las listas y de la edición genérica. Solo la guía APROBADA llega a un
 * asistente, y solo si la empresa la ha encendido para él.
 */
import { isRuleArtifact } from "./commercialRules";
import type { SensitiveKind } from "./sensitiveInput";
import { KNOWLEDGE_LIMITS, channelModeOf, normalizeText, usageOf, type KnowledgeEntry, type TrainingTopic } from "./knowledge";

export const GUIDE_ASSISTANTS = ["voice", "whatsapp", "web_chat"] as const;
export type GuideAssistant = (typeof GUIDE_ASSISTANTS)[number];

export const GUIDE_SOURCE = "behaviour_guide";
export const CASE_SOURCE = "training_case";
/** Entradas de uso interno de esta función: no son conocimiento y no se gestionan desde las pantallas genéricas. */
export const isGuideArtifact = (e: { source: string }): boolean => e.source === GUIDE_SOURCE || e.source === CASE_SOURCE;

export const guideRef = (a: GuideAssistant) => a as string;
/** Interruptor «aplicar en este asistente»: publicado = encendido. Apagado por defecto. */
export const appliedRef = (a: GuideAssistant) => `${a}:applied`;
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

/** Lo único que se añade a las instrucciones de un asistente con la guía encendida. */
export const guideBlock = (text: string): string =>
  [
    "# Guía de comportamiento aprobada por la empresa",
    "Úsala para el tono y la forma de vender. No cambia precios, condiciones ni disponibilidades, y las reglas estrictas mandan sobre ella.",
    text,
  ].join("\n");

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
/** Palabras seguidas que delatan una copia. Un texto confidencial más corto se compara entero. */
export const LEAK_NGRAM = 5;
const LEAK_MIN_WORDS = 4;
/** Respuestas y contenidos de 2 o 3 palabras (claves, consignas) también se comparan, a partir de este largo. */
const LEAK_SHORT_CHARS = 10;

const NUMBER = String.raw`\d+(?:[.,]\d+)*`;
/** Una cifra o un intervalo («10-15», «10 y 15», «10 % a 15») que comparte la unidad. */
const RUN = String.raw`${NUMBER}(?:\s*(?:%|€)?\s*(?:[-–—/]|\b(?:a|al|y|o|hasta|bis|und|oder)\b)\s*${NUMBER})*`;
const AMOUNT = new RegExp(String.raw`(${RUN})\s*(%|€|por\s*ciento|prozent|percent|euros?\b|eur\b)|(?:€|\beur\b)\s*(${RUN})`, "gi");

/** Quita lo que separa la cifra de su unidad sin cambiarla: marcas de formato, espacios de millar y «,-». */
const prepare = (s: string) =>
  s.replace(/[*_`~]/g, "")
    .replace(/[\u00a0\u2009\u202f]/g, " ")
    .replace(/(^|[^\d.,])(\d{1,3}(?:[ '’]\d{3})+)(?!\d)/g, (_m, before: string, n: string) => before + n.replace(/[ '’]/g, ""))
    .replace(/(\d)[.,](?:--?|[–—])(?!\d)/g, "$1");

function value(raw: string, unit: "€" | "%"): number {
  // Los millares solo tienen sentido en importes: «0,125 %» es un decimal.
  const thousands = unit === "€" && /^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*(?:[.,]\d{1,2})?$/.exec(raw);
  const plain = thousands ? raw.split(thousands[1]).join("") : raw;
  return Number(plain.replace(",", "."));
}

/** Importes y porcentajes en forma canónica: «37,5 %», «37.5 por ciento» → «37.5%»; «1.500 euros», «EUR 1500» → «1500€». */
export function amounts(s: string): string[] {
  const out = new Set<string>();
  const re = new RegExp(AMOUNT.source, AMOUNT.flags);
  const text = prepare(s);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const unit = m[3] != null || /^(€|eur)/i.test(m[2]) ? "€" : "%";
    for (const raw of (m[1] ?? m[3]).match(new RegExp(NUMBER, "g")) ?? []) out.add(`${value(raw, unit)}${unit}`);
  }
  return Array.from(out);
}

/**
 * Cifras sin unidad («descuento máximo: 25»). Se decide por ficha: si en cualquier parte habla de una condición comercial, cuentan
 * todas; «el equipo tiene 20 personas» no habla de ninguna.
 */
const CONDITION = /descuent|m[aá]rgen|tarifa|neto|como mucho|einkauf|rebaja|comisi[oó]n|tope|l[ií]mite|m[aá]xim|\bm[aá]x\b|m[ií]nim|coste|precio|rabatt|marge|provision|preis|kosten|h[oö]chst/i;
const bareNumbers = (s: string) =>
  new Set(CONDITION.test(s) ? (prepare(s).replace(AMOUNT, " ").match(new RegExp(NUMBER, "g")) ?? []).map((n) => value(n, "€")) : []);

export interface ConfidentialLeak {
  entryId: string;
  title: string;
  /** rule: cifra de una regla comercial; `context` es la frase que la dice. */
  kind: "text" | "amount" | "rule";
  fragment: string;
  context?: string;
}

const DISCOUNT_TALK = /descuent|rebaj|bonific|discount|rabatt|nachlass|erm[aä](ß|ss)ig|skonto|m[aá]rgen|margin|marge|como mucho|puedes (dar|llegar|ofrecer|dejar)|(%|por ciento|euros?|€)\s*(de )?menos|precio especial|condici[oó]n especial|oferta|promo|weniger|\btope\b|l[ií]mite|autoriz|h[oö]chst|maximal|\bbaj(a|as|ar|amos)\b|reduc|reduz|de menos|g[uü]nstiger/i;

/** Una frase sobre impuestos («IVA 21 %») que no habla de descuentos puede llevar la cifra de una regla. */
const TAX_TALK = /\b(iva|igic|irpf|mwst|ust|vat|tax|impuestos?|[a-zäöü]*steuer[a-zäöü]*)\b/i;

/** Las frases de la guía que hablan de descuentos. Un título terminado en «:» arrastra la frase siguiente. */
function discountSentences(guide: string): string[] {
  const parts = prepare(guide).split(/(?<=[.!?;])(?<!\b(?:m[aá]x|aprox|n[uú]m|ca|bzw|max)\.)\s+|\n+/i).filter((p) => p.trim());
  return parts.filter((p, i) => DISCOUNT_TALK.test(p) || (i > 0 && /:\s*$/.test(parts[i - 1]) && DISCOUNT_TALK.test(parts[i - 1])));
}

/** Palabras con letras y cifras: claves y códigos. */
const codes = (words: string[]) => words.filter((w) => w.length >= 5 && /\d/.test(w) && /[a-z]/.test(w));

function copied(haystack: string, e: KnowledgeEntry): string | null {
  for (const [field, body] of [[e.title, false], [e.question, false], [e.answer, true], [e.content, true]] as const) {
    if (!field) continue;
    const words = normalizeText(field).split(" ").filter(Boolean);
    const code = codes(words).find((w) => haystack.includes(` ${w} `));
    if (code) return code;
    if (words.length < LEAK_MIN_WORDS && !(body && words.length > 1 && words.join(" ").length >= LEAK_SHORT_CHARS)) continue;
    const n = Math.min(LEAK_NGRAM, words.length);
    for (let i = 0; i + n <= words.length; i++) {
      const gram = words.slice(i, i + n).join(" ");
      if (haystack.includes(` ${gram} `)) return gram;
    }
  }
  return null;
}

/**
 * ¿Lleva la guía texto o cifras de algo confidencial? Determinista: copia literal (salvo mayúsculas, acentos y signos), códigos e
 * importes o porcentajes. LÍMITES: no detecta paráfrasis, traducciones, cifras escritas con letras, cifras sueltas en fichas que no nombran ninguna condición comercial, cifras que en la guía van sin
 * «%» o «€», importes de una regla comercial dichos en una frase que no habla de descuentos, porcentajes de una regla en una frase de impuestos, copias de menos de cinco palabras de un texto más largo ni consignas de una sola palabra sin cifras. Es una red de
 * seguridad: no sustituye la lectura humana antes de aprobar.
 */
export function confidentialLeaks(guide: string, entries: readonly KnowledgeEntry[]): ConfidentialLeak[] {
  const haystack = ` ${normalizeText(guide)} `;
  const guideAmounts = amounts(guide);
  const talk = new Set(discountSentences(guide));
  // Un porcentaje se mira en cualquier frase salvo las de impuestos; un importe, solo al hablar de descuentos (un precio puede decirse).
  const said = prepare(guide).split(/(?<=[.!?;])\s+|\n+/).concat(Array.from(talk)).flatMap((sentence) => {
    const discount = talk.has(sentence);
    return amounts(sentence).filter((a) => (a.endsWith("%") ? discount || !TAX_TALK.test(sentence) : discount)).map((amount) => ({ amount, sentence }));
  });
  const out: ConfidentialLeak[] = [];
  for (const e of entries) {
    if (usageOf(e) !== "confidential") continue;
    // De una regla comercial ACTIVA solo cuentan sus porcentajes e importes, y solo al hablar de descuentos: su nombre, su
    // producto, «IVA 21 %» o un precio de 50 € pueden decirse.
    if (isRuleArtifact(e)) {
      if (e.status !== "published") continue;
      const own = new Set(amounts(e.answer ?? "").filter((a) => !/^0[%€]$/.test(a)));
      const hit = said.find((x) => own.has(x.amount));
      if (hit) out.push({ entryId: e.id, title: e.title, kind: "rule", fragment: hit.amount, context: hit.sentence.trim().slice(0, 160) });
      continue;
    }
    const text = copied(haystack, e);
    if (text) out.push({ entryId: e.id, title: e.title, kind: "text", fragment: text });
    const all = [e.title, e.question, e.answer, e.content].filter(Boolean).join("\n");
    const own = new Set(amounts(all));
    const bare = bareNumbers(all);
    const amount = guideAmounts.find((a) => own.has(a) || bare.has(Number(a.slice(0, -1))));
    if (amount) out.push({ entryId: e.id, title: e.title, kind: "amount", fragment: amount });
  }
  return out;
}

/**
 * ¿El texto copia la respuesta o el contenido de una ficha de entrenamiento que NO está en la guía que se prueba? Misma
 * comparación literal que con lo confidencial. La pregunta de la ficha no cuenta: es lo que diría un cliente.
 */
export function copiesTraining(text: string, entries: readonly KnowledgeEntry[], guide: string): boolean {
  const haystack = ` ${normalizeText(text)} `;
  const allowed = ` ${normalizeText(guide)} `;
  return entries.some((e) => usageOf(e) === "training" && !isGuideArtifact(e) && [e.answer, e.content].some((field) => {
    const words = normalizeText(field ?? "").split(" ").filter(Boolean);
    if (words.length < LEAK_MIN_WORDS && !(words.length > 1 && words.join(" ").length >= LEAK_SHORT_CHARS)) return false;
    const n = Math.min(LEAK_NGRAM, words.length);
    return words.slice(0, words.length - n + 1).some((_w, i) => {
      const gram = ` ${words.slice(i, i + n).join(" ")} `;
      return haystack.includes(gram) && !allowed.includes(gram);
    });
  }));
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

// ── Conversaciones de evaluación ──────────────────────────────────────────────
/** Topes de coste: cada respuesta es una llamada a la IA de la empresa. */
export const EVAL_LIMITS = { casesPerRun: 10, customerTurns: 6, customerChars: 1000, replyChars: 4096 } as const;
export const EVAL_SOURCES = ["approved", "draft"] as const;
export type EvalSource = (typeof EVAL_SOURCES)[number];
export interface EvalTurn { role: "customer" | "assistant"; text: string }
/** Lo que habría hecho el asistente. `blocked`: sin conocimiento utilizable no se llama a la IA. */
export type EvaluationReply = { kind: "reply" | "handoff"; reply: string; guideApplied: boolean } | { kind: "blocked" };
/** Por qué no se envía un texto a la IA. Nunca se devuelve el valor. */
export type RefusedKind = "confidential" | "training" | SensitiveKind;
export type EvalStatus = "answered" | "handoff" | "blocked" | "input_refused" | "no_credits" | "ai_unavailable" | "error";
export interface EvalOutcome {
  status: EvalStatus;
  reply: string | null;
  guideApplied: boolean;
  /** Frases de «no debe decir» que aparecen en la respuesta. */
  forbidden: ForbiddenHit[];
  /** Texto o cifras confidenciales que aparecen en la respuesta. */
  leaks: ConfidentialLeak[];
  /** Con `input_refused`: las clases de dato que han impedido el envío. */
  refused: RefusedKind[];
}
export interface EvalCaseResult extends EvalOutcome { caseId: number; title: string; customerSays: string; expected: string }
