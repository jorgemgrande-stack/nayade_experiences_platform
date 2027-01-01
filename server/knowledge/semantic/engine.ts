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

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d > 0 && Number.isFinite(dot / d) ? dot / d : 0;
}

const estimateTokens = (texts: readonly string[]) => Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 4);
const textKey = (text: string) => createHash("sha256").update(text).digest("base64");

export class SemanticEngine implements SemanticSearch {
  private readonly limits: Record<keyof typeof SEMANTIC_LIMITS, number>;
  private readonly cache = new Map<string, Map<string, Float32Array>>();
  private readonly indexing = new Map<string, Promise<void>>();
  private readonly failedAt = new Map<string, number>();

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
    return this.bounded(this.limits.queryTimeoutMs, (signal) => this.run(wired!, tenant!, entries, query, consumer, now, signal)).catch(() => null);
  }

  /** Espera a las indexaciones en curso (pruebas y apagado ordenado). */
  async settled(): Promise<void> {
    await Promise.all(Array.from(this.indexing.values()));
  }

  private async run(wired: NonNullable<ReturnType<SemanticDeps["provider"]>>, tenant: string, entries: readonly KnowledgeEntry[], query: string, consumer: KnowledgeConsumer, now: number, signal: AbortSignal) {
    if (!(await this.deps.companyOn()) || signal.aborted) return null;
    const allowed = entries.filter((e) => embeddable(e, consumer, now));
    if (allowed.length === 0) return null;
    const space = `${tenant}\u0000${wired.provider.model}`;
    let vectors = this.cache.get(space);
    if (!vectors) this.cache.set(space, (vectors = new Map()));
    const known: Array<{ id: string; vector: Float32Array }> = [];
    const missing = new Map<string, string>();
    for (const e of allowed) {
      const text = semanticText(e, this.limits.textMax);
      if (!text) continue;
      const key = textKey(text);
      const v = vectors.get(key);
      if (v) { vectors.delete(key); vectors.set(key, v); known.push({ id: e.id, vector: v }); }
      else missing.set(key, text);
    }
    // Indexar no hace esperar a la consulta: lo que aún no tiene vector se resuelve por palabras.
    // Solo hasta llenar el hueco que deja lo que esta consulta usa: una base mayor que el tope no se reindexa sin fin.
    const room = this.limits.maxVectorsPerTenant - known.length;
    if (missing.size && room > 0) this.index(wired, tenant, space, vectors, Array.from(missing).slice(0, room));
    if (known.length === 0) return null;
    const [q] = await this.call(wired, tenant, [redactPersonalData(query).slice(0, this.limits.queryMax)], signal);
    const scored = known
      .map((k) => ({ id: k.id, sim: cosine(q, k.vector) }))
      .filter((k) => k.sim >= this.limits.minSimilarity)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, this.limits.topK);
    return new Map(scored.map((k) => [k.id, k.sim] as const));
  }

  private index(wired: NonNullable<ReturnType<SemanticDeps["provider"]>>, tenant: string, space: string, vectors: Map<string, Float32Array>, pending: Array<[string, string]>) {
    const clock = this.deps.now ?? Date.now;
    const failed = this.failedAt.get(space);
    if (this.indexing.has(space) || (failed !== undefined && clock() - failed < this.limits.indexRetryMs)) return;
    const work = (async () => {
      for (let i = 0; i < pending.length; i += this.limits.batch) {
        const part = pending.slice(i, i + this.limits.batch);
        const out = await this.bounded(this.limits.indexTimeoutMs, (signal) => this.call(wired, tenant, part.map((p) => p[1]), signal));
        part.forEach(([key], j) => vectors.set(key, Float32Array.from(out[j])));
        // Tope de memoria: salen primero los vectores que llevan más tiempo sin usarse
        for (const key of Array.from(vectors.keys()).slice(0, Math.max(0, vectors.size - this.limits.maxVectorsPerTenant))) vectors.delete(key);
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
