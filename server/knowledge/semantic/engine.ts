/**
 * Búsqueda por significado de Elephant Knowledge: complementa (no sustituye) a la recuperación léxica.
 *
 * Garantías:
 *  - APAGADA por defecto: exige interruptor de plataforma, proveedor aprobado y ajuste de la empresa. Apagada, `similarities`
 *    devuelve `null` de forma síncrona: ni BD, ni proveedor, ni coste.
 *  - Permisos ANTES de todo: solo se calculan vectores y parecidos de lo que ese consumidor puede recibir. Entrenamiento,
 *    confidencial, restringido y lo no publicado NUNCA se envían al proveedor.
 *  - Cualquier fallo o demora: `null` y el llamante sigue con la recuperación léxica.
 *  - Aislamiento: la caché de vectores va por empresa y modelo. Vive en memoria (sin migración): se pierde al reiniciar.
 *  - Memoria: tope por empresa y tope global. Al llenarse el global cede la empresa que más ocupa, nunca se comparte nada.
 *  - CPU: la consulta no redacta ni resume textos; se preparan en segundo plano, cediendo el hilo, una vez por versión.
 *
 * No conoce proveedores concretos: `EmbeddingProvider` es la única puerta de salida.
 */
import { createHash } from "node:crypto";
import { accessDecision, entryText, usageOf, type KnowledgeConsumer, type KnowledgeEntry } from "../../../shared/knowledge";
import { redactPersonalData } from "../learning/redactor";

export interface EmbeddingProvider {
  /** Identifica modelo y dimensión: un cambio invalida los vectores guardados. */
  readonly model: string;
  /** Un vector por texto, en el mismo orden, y los tokens realmente consumidos. */
  embed(texts: readonly string[], signal: AbortSignal): Promise<{ vectors: number[][]; tokens: number }>;
}

/** Medición obligatoria de toda llamada. `reserve` lanza si la empresa no puede gastar (⇒ recuperación léxica). */
export interface SemanticMeter {
  reserve(tenant: string, estimatedTokens: number): Promise<{ settle(tokens: number): void | Promise<void> }>;
}

export const SEMANTIC_LIMITS = {
  /** Plazo total que una consulta puede esperar (la voz dispone de 1,5 s en total). */
  queryTimeoutMs: 500,
  indexTimeoutMs: 10_000,
  /** Tras un fallo al indexar no se reintenta hasta pasado este tiempo. */
  indexRetryMs: 60_000,
  batch: 64,
  textMax: 8000,
  queryMax: 500,
  /** Parecido mínimo (coseno). SIN CALIBRAR: depende del modelo; hay que ajustarlo con el proveedor real antes de activar. */
  minSimilarity: 0.35,
  topK: 12,
  /** Con 1536 dimensiones, unos 30 MB por empresa como máximo. */
  maxVectorsPerTenant: 5000,
  /** Suma de todas las empresas en el proceso: con 1536 dimensiones, unos 120 MB. */
  maxVectorsTotal: 20_000,
  /** Tiempo seguido de cálculo (textos o parecidos) antes de ceder el hilo. */
  sliceMs: 10,
  /** Fallos seguidos de consulta que abren el corte, y lo que dura: mientras tanto no se llama ni se espera. */
  breakerFailures: 3,
  breakerMs: 60_000,
} as const;

export interface SemanticDeps {
  /** Interruptor de plataforma; se mira antes que nada. */
  platformOn: () => boolean;
  /** null = sin proveedor aprobado. */
  provider: () => { provider: EmbeddingProvider; meter: SemanticMeter } | null;
  currentTenant: () => string | null;
  /** Ajuste de la empresa EN CURSO. */
  companyOn: () => Promise<boolean>;
  limits?: Partial<Record<keyof typeof SEMANTIC_LIMITS, number>>;
  now?: () => number;
}

export interface SemanticSearch {
  /** `null` síncrono = apagada. La promesa nunca se rechaza: `null` = usar solo la recuperación léxica. */
  similarities(entries: readonly KnowledgeEntry[], query: string, consumer: KnowledgeConsumer, now: number): Promise<ReadonlyMap<string, number> | null> | null;
}

/** ¿Puede salir el texto de esta entrada hacia el proveedor en nombre de este consumidor? Más estricto que la lectura. */
export function embeddable(e: KnowledgeEntry, c: KnowledgeConsumer, now: number): boolean {
  return usageOf(e) === "information" && e.status === "published" && e.level !== "restricted" && accessDecision(e, c, now).allowed;
}

/** Lo que se envía al proveedor (con datos personales redactados; lo que se entrega al asistente no cambia). */
export function semanticText(e: KnowledgeEntry, max: number = SEMANTIC_LIMITS.textMax): string {
  return redactPersonalData([entryText(e), e.tags.join(" ")].filter(Boolean).join("\n")).slice(0, max);
}

/** Vector de longitud 1: el parecido queda en un producto, sin raíces en cada consulta. */
function unit(v: ArrayLike<number>): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  const out = Float32Array.from(v);
  const d = Math.sqrt(n);
  if (d > 0 && Number.isFinite(d)) for (let i = 0; i < out.length; i++) out[i] /= d;
  return out;
}

function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let n = 0;
  for (let i = 0; i < a.length; i++) n += a[i] * b[i];
  return Number.isFinite(n) ? n : 0;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d > 0 && Number.isFinite(dot / d) ? dot / d : 0;
}

const estimateTokens = (texts: readonly string[]) => Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 4);
const textKey = (text: string) => createHash("sha256").update(text).digest("base64");
const yieldThread = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Versión de una entrada, sin leer su texto: toda escritura sube `version`. El conocimiento histórico no tiene versión ni
 * resumen, así que para él se resume el texto.
 */
const signature = (e: KnowledgeEntry) => `${e.version}|${e.updatedAt}|${e.hash || textKey(`${entryText(e)}\n${e.tags.join(" ")}`)}`;

/** `vector` null: la entrada no tiene texto que enviar. */
interface Cached { signature: string; textKey: string; vector: Float32Array | null }
interface Pending { entry: KnowledgeEntry; signature: string }

export class SemanticEngine implements SemanticSearch {
  private readonly limits: Record<keyof typeof SEMANTIC_LIMITS, number>;
  private readonly cache = new Map<string, Map<string, Cached>>();
  private size = 0;
  private readonly indexing = new Map<string, Promise<void>>();
  private readonly failedAt = new Map<string, number>();
  /** Fallos seguidos de consulta por empresa y modelo. */
  private readonly breaker = new Map<string, { failures: number; at: number }>();

  constructor(private readonly deps: SemanticDeps) {
    this.limits = { ...SEMANTIC_LIMITS, ...deps.limits };
  }

  similarities(entries: readonly KnowledgeEntry[], query: string, consumer: KnowledgeConsumer, now: number) {
    let wired: ReturnType<SemanticDeps["provider"]>;
    let tenant: string | null;
    try {
      if (!this.deps.platformOn()) return null;
      wired = this.deps.provider();
      tenant = this.deps.currentTenant();
    } catch {
      return null;
    }
    if (!wired || !tenant || !query.trim()) return null;
    const space = `${tenant}\u0000${wired.provider.model}`;
    const clock = this.deps.now ?? Date.now;
    const open = this.breaker.get(space);
    if (open && open.failures >= this.limits.breakerFailures && clock() - open.at < this.limits.breakerMs) return null;
    return this.bounded(this.limits.queryTimeoutMs, (signal) => this.run(wired!, tenant!, entries, query, consumer, now, signal)).catch(() => {
      this.breaker.set(space, { failures: (this.breaker.get(space)?.failures ?? 0) + 1, at: clock() });
      return null;
    });
  }

  /** Espera a las indexaciones en curso (pruebas y apagado ordenado). */
  async settled(): Promise<void> {
    await Promise.all(Array.from(this.indexing.values()));
  }

  /** Vectores guardados por empresa y modelo (diagnóstico y pruebas). */
  usage(): { total: number; spaces: number[] } {
    return { total: this.size, spaces: Array.from(this.cache.values(), (s) => s.size) };
  }

  private async run(wired: NonNullable<ReturnType<SemanticDeps["provider"]>>, tenant: string, entries: readonly KnowledgeEntry[], query: string, consumer: KnowledgeConsumer, now: number, signal: AbortSignal) {
    if (!(await this.deps.companyOn()) || signal.aborted) return null;
    const allowed = entries.filter((e) => embeddable(e, consumer, now));
    if (allowed.length === 0) return null;
    const space = `${tenant}\u0000${wired.provider.model}`;
    const cached = this.cache.get(space);
    const known: Array<{ id: string; vector: Float32Array }> = [];
    const pending: Pending[] = [];
    for (const e of allowed) {
      const sig = signature(e);
      const hit = cached?.get(e.id);
      if (!hit || hit.signature !== sig) pending.push({ entry: e, signature: sig });
      else if (hit.vector) {
        cached!.delete(e.id);
        cached!.set(e.id, hit);
        known.push({ id: e.id, vector: hit.vector });
      }
    }
    // Indexar no hace esperar a la consulta: lo que aún no tiene vector se resuelve por palabras.
    // Solo hasta llenar el hueco que deja lo que esta consulta usa: una base mayor que el tope no se reindexa sin fin.
    const room = this.allowance(space) - known.length;
    if (pending.length && room > 0) this.index(wired, tenant, space, pending.slice(0, room));
    if (known.length === 0) return null;
    const [q] = await this.call(wired, tenant, [redactPersonalData(query).slice(0, this.limits.queryMax)], signal);
    this.breaker.delete(space);
    const probe = unit(q);
    const scored: Array<{ id: string; sim: number }> = [];
    let since = performance.now();
    for (const k of known) {
      if (performance.now() - since >= this.limits.sliceMs) {
        await yieldThread();
        if (signal.aborted) return null;
        since = performance.now();
      }
      const sim = dot(probe, k.vector);
      if (sim >= this.limits.minSimilarity) scored.push({ id: k.id, sim });
    }
    scored.sort((a, b) => b.sim - a.sim).splice(this.limits.topK);
    return new Map(scored.map((k) => [k.id, k.sim] as const));
  }

  /** Lo que puede ocupar una empresa: su tope, o menos si el global está repartido con otras. */
  private allowance(space: string): number {
    const own = this.cache.get(space)?.size ?? 0;
    const spaces = this.cache.size + (this.cache.has(space) ? 0 : 1);
    const free = this.limits.maxVectorsTotal - (this.size - own);
    return Math.min(this.limits.maxVectorsPerTenant, Math.max(Math.floor(this.limits.maxVectorsTotal / spaces), free));
  }

  private store(space: string, id: string, value: Cached): void {
    let own = this.cache.get(space);
    if (!own) this.cache.set(space, (own = new Map()));
    if (!own.delete(id)) this.size++;
    own.set(id, value);
    // Topes de memoria: salen primero los vectores que llevan más tiempo sin usarse
    if (own.size > this.limits.maxVectorsPerTenant) this.evictOldest(space, own);
    while (this.size > this.limits.maxVectorsTotal) {
      // Cede la empresa que más ocupa (a igualdad, la que está escribiendo): una grande no desaloja a las pequeñas
      let victim: [string, Map<string, Cached>] = [space, own];
      this.cache.forEach((entries, key) => { if (entries.size > victim[1].size) victim = [key, entries]; });
      this.evictOldest(victim[0], victim[1]);
    }
  }

  private evictOldest(space: string, entries: Map<string, Cached>): void {
    const oldest = entries.keys().next();
    if (oldest.done) return;
    entries.delete(oldest.value);
    this.size--;
    if (entries.size === 0) this.cache.delete(space);
  }

  private index(wired: NonNullable<ReturnType<SemanticDeps["provider"]>>, tenant: string, space: string, pending: Pending[]) {
    const clock = this.deps.now ?? Date.now;
    const failed = this.failedAt.get(space);
    if (this.indexing.has(space) || (failed !== undefined && clock() - failed < this.limits.indexRetryMs)) return;
    const work = (async () => {
      // Primero se cede el hilo: la consulta que lanza la indexación no paga la preparación
      await yieldThread();
      let since = performance.now();
      for (let i = 0; i < pending.length; i += this.limits.batch) {
        const part: Array<{ id: string; signature: string; textKey: string; text: string }> = [];
        for (const p of pending.slice(i, i + this.limits.batch)) {
          if (performance.now() - since >= this.limits.sliceMs) { await yieldThread(); since = performance.now(); }
          const text = semanticText(p.entry, this.limits.textMax);
          const key = textKey(text);
          const old = this.cache.get(space)?.get(p.entry.id);
          // Nueva versión con el mismo texto (p. ej. una reclasificación): el vector sirve y no se paga otra vez
          if (!text || old?.textKey === key) this.store(space, p.entry.id, { signature: p.signature, textKey: key, vector: text ? old!.vector : null });
          else part.push({ id: p.entry.id, signature: p.signature, textKey: key, text });
        }
        if (part.length === 0) continue;
        const out = await this.bounded(this.limits.indexTimeoutMs, (signal) => this.call(wired, tenant, part.map((p) => p.text), signal));
        part.forEach((p, j) => this.store(space, p.id, { signature: p.signature, textKey: p.textKey, vector: unit(out[j]) }));
        since = performance.now();
      }
      this.failedAt.delete(space);
    })()
      .catch(() => { this.failedAt.set(space, clock()); })
      .finally(() => { this.indexing.delete(space); });
    this.indexing.set(space, work);
  }

  private async call(wired: NonNullable<ReturnType<SemanticDeps["provider"]>>, tenant: string, texts: string[], signal: AbortSignal): Promise<number[][]> {
    const estimated = estimateTokens(texts);
    const hold = await wired.meter.reserve(tenant, estimated);
    let spent = 0;
    try {
      if (signal.aborted) throw new Error("plazo agotado");
      // Si la llamada sale y falla, el proveedor puede haberla cobrado: se anota lo estimado
      spent = estimated;
      const r = await wired.provider.embed(texts, signal);
      spent = r.tokens;
      if (r.vectors.length !== texts.length) throw new Error("respuesta incompleta del proveedor");
      return r.vectors;
    } finally {
      await hold.settle(spent);
    }
  }

  /** Aplica un plazo aunque el proveedor ignore la señal de cancelación. */
  private async bounded<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new Error("plazo agotado")); }, ms); });
    try {
      return await Promise.race([work(abort.signal), late]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
