/**
 * Generador sintético y determinista de bases de conocimiento para medir rendimiento y calidad de recuperación.
 * Mismos parámetros ⇒ mismas entradas (PRNG con semilla). NO contiene datos reales de ninguna empresa.
 *
 * Cada «tema» tiene una palabra distintiva única (p. ej. «zorvanel») y un aspecto común («horario», «precio»…); la respuesta
 * esperada de una pregunta es siempre conocida. Se mezclan: duplicados, caducadas, borradores/desactivadas, niveles de
 * visibilidad, dos idiomas (es/de) y conflictos (resolubles e irresolubles).
 */
import { contentHash, type KnowledgeEntry, type KnowledgeLevel } from "../../../shared/knowledge";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SYL = ["ba", "ke", "di", "fo", "gu", "ha", "ji", "ko", "lu", "ma", "ne", "pi", "qo", "ra", "su", "ti", "vo", "wa", "xe", "yu", "zo", "cha"];
/** Palabra distintiva única por índice (tres sílabas en base 22 ⇒ hasta 10.648 temas distintos) con prefijo para evitar palabras vacías. */
export function topicWord(i: number): string {
  const n = SYL.length;
  return `q${SYL[i % n]}${SYL[Math.floor(i / n) % n]}${SYL[Math.floor(i / (n * n)) % n]}x`;
}

const ASPECTS_ES = ["horario", "precio", "ubicación", "duración", "requisitos", "cancelación", "contacto", "capacidad", "material", "garantía"];
const ASPECTS_DE = ["Öffnungszeiten", "Preis", "Standort", "Dauer", "Voraussetzungen", "Stornierung", "Kontakt", "Kapazität", "Material", "Garantie"];
const FILLER_ES = ["servicio", "cliente", "disponible", "incluye", "consulta", "equipo", "acuerdo", "según", "normal", "habitual", "proceso", "información", "empresa", "atención"];
const FILLER_DE = ["Service", "Kunde", "verfügbar", "enthält", "Anfrage", "Team", "Vereinbarung", "normal", "üblich", "Prozess", "Information", "Firma", "Betreuung"];

export interface SynthEntry extends KnowledgeEntry {}
export interface SynthTruth {
  /** id → tema. */
  topicOf: Map<string, number>;
  /** tema → ids que son respuestas VÁLIDAS para un asistente de WhatsApp (visibles, vigentes, ganadoras en conflicto). */
  validIds: Map<number, string[]>;
  /** tema → ids de todas las entradas del tema (válidas o no). */
  allIds: Map<number, string[]>;
  /** tema → motivo por el que NO debe haber respuesta (o null si sí debe haberla). */
  blocked: Map<number, "unclassified" | "level" | "channel_not_authorized" | "status" | "expired" | "conflict_unresolved" | null>;
  aspectOf: Map<number, number>;
  langOf: Map<number, "es" | "de">;
  keyOf: Map<number, string>;
}
export interface SynthBase { entries: SynthEntry[]; truth: SynthTruth; now: number; topics: number }

export const SYNTH_NOW = Date.UTC(2026, 11, 26, 9, 0, 0);

export function generateBase(size: number, seed = 20261226): SynthBase {
  const rnd = mulberry32(seed + size);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const now = SYNTH_NOW;
  const truth: SynthTruth = { topicOf: new Map(), validIds: new Map(), allIds: new Map(), blocked: new Map(), aspectOf: new Map(), langOf: new Map(), keyOf: new Map() };
  const entries: SynthEntry[] = [];
  let seq = 0;
  const mk = (topic: number, over: Partial<SynthEntry>, answerValue: string): SynthEntry => {
    const lang = truth.langOf.get(topic)!;
    const a = truth.aspectOf.get(topic)!;
    const key = truth.keyOf.get(topic)!;
    const aspect = lang === "es" ? ASPECTS_ES[a] : ASPECTS_DE[a];
    const fill = Array.from({ length: 6 + Math.floor(rnd() * 30) }, () => pick(lang === "es" ? FILLER_ES : FILLER_DE)).join(" ");
    const question = lang === "es" ? `¿Cuál es el ${aspect} de ${key}?` : `Wie ist der ${aspect} von ${key}?`;
    const answer = lang === "es" ? `El ${aspect} de ${key} es ${answerValue}. ${fill}.` : `Der ${aspect} von ${key} ist ${answerValue}. ${fill}.`;
    const e: SynthEntry = {
      id: `s:${++seq}`, kind: "faq", title: question, question, answer, content: null, category: null, lang, tags: [aspect.toLowerCase(), key],
      level: "public", channels: [], status: "published", origin: "manual", source: "synthetic", sourceRef: null, url: null, priority: 0,
      validFrom: null, validUntil: null, updatedAt: now - 1000 * seq, hash: contentHash([question, answer]), version: 1, conflictKey: null,
      manualOverride: false, dynamic: false, ...over,
    };
    truth.topicOf.set(e.id, topic);
    (truth.allIds.get(topic) ?? truth.allIds.set(topic, []).get(topic)!).push(e.id);
    entries.push(e);
    return e;
  };

  let topic = 0;
  while (entries.length < size) {
    const t = topic++;
    truth.aspectOf.set(t, Math.floor(rnd() * ASPECTS_ES.length));
    truth.langOf.set(t, rnd() < 0.5 ? "es" : "de");
    truth.keyOf.set(t, topicWord(t));
    const r = rnd();
    // Reparto de situación del tema (suma 1): válido 76 %, caducado 4 %, borrador/desactivado 5 %, sin clasificar 2 %,
    // interno/restringido 9 %, comercial sin autorizar a WhatsApp 4 %.
    let blocked: SynthTruth["blocked"] extends Map<number, infer V> ? V : never = null;
    let over: Partial<SynthEntry> = {};
    if (r < 0.04) { blocked = "expired"; over = { validUntil: now - 86_400_000 }; }
    else if (r < 0.09) { blocked = "status"; over = { status: rnd() < 0.5 ? "draft" : "disabled" }; }
    else if (r < 0.11) { blocked = "unclassified"; over = { level: null }; }
    else if (r < 0.20) { blocked = "level"; over = { level: (rnd() < 0.7 ? "internal" : "restricted") as KnowledgeLevel }; }
    else if (r < 0.24) { blocked = "channel_not_authorized"; over = { level: "commercial", channels: ["voice"] }; }
    else if (r < 0.40) over = rnd() < 0.5 ? { level: "commercial", channels: ["whatsapp", "voice"] } : {};
    const conflict = blocked === null && rnd() < 0.04;
    const e1 = mk(t, over, `${pick(["lunes a viernes", "10 euros", "dos horas", "bajo petición", "siempre", "treinta días"])} (${t})`);
    const valid: string[] = blocked === null ? [e1.id] : [];
    if (conflict) {
      const resolvable = rnd() < 0.5;
      const ck = `conf:${t}`;
      e1.conflictKey = ck;
      const e2 = mk(t, { conflictKey: ck, manualOverride: resolvable, updatedAt: e1.updatedAt }, `otro valor distinto (${t})`);
      if (resolvable) { valid.length = 0; valid.push(e2.id); } else { blocked = "conflict_unresolved"; valid.length = 0; valid.push(e1.id, e2.id); }
    } else if (blocked === null && rnd() < 0.03 && entries.length < size) {
      // Duplicado exacto con otro id (mismo hash): cuenta como válido y la recuperación debe deduplicar.
      const dup = { ...e1, id: `s:${++seq}` };
      truth.topicOf.set(dup.id, t);
      truth.allIds.get(t)!.push(dup.id);
      entries.push(dup);
      valid.push(dup.id);
    }
    truth.blocked.set(t, blocked);
    truth.validIds.set(t, valid);
  }
  return { entries: entries.slice(0, size), truth, now, topics: topic };
}

export function queryFor(base: SynthBase, topic: number): { text: string; lang: "es" | "de" } {
  const t = base.truth;
  const lang = t.langOf.get(topic)!;
  const aspect = lang === "es" ? ASPECTS_ES[t.aspectOf.get(topic)!] : ASPECTS_DE[t.aspectOf.get(topic)!];
  const key = t.keyOf.get(topic)!;
  return { text: lang === "es" ? `¿Cuál es el ${aspect} de ${key}?` : `Wie ist der ${aspect} von ${key}?`, lang };
}

/** Consulta sobre un tema que no existe. `generic`: añade una palabra común («horario») que sí aparece en muchas entradas. */
export function unknownQuery(i: number, generic = true): { text: string; lang: "es" } {
  // «zz…» no aparece en ninguna base generada (los temas usan el prefijo «q…x»).
  return { text: generic ? `¿Cuál es el horario de zzmeteoro${i}zz?` : `zzmeteoro${i}zz zzcometa${i}zz`, lang: "es" };
}
