/**
 * Recuperación con preíndice invertido y contrato `Ranker` (extensible a búsqueda híbrida/semántica futura).
 *
 * El índice es OPCIONAL y equivalente a `retrieveKnowledge`: una entrada solo puede puntuar si comparte al menos una raíz
 * (título, pregunta, etiquetas o cuerpo) con la consulta, así que el índice solo reduce el conjunto de CANDIDATAS y delega
 * la puntuación, duplicados, conflictos y límites en la misma función base. Lo único que cambia es `considered` y la lista
 * `dropped` de entradas que ni siquiera se evaluaron (se rellena `considered` con el total para mantener el contrato).
 * No se implementan embeddings ni se llama a ningún servicio.
 */
import {
  accessDecision, analyzeQuery, buildCorpus, retrieveKnowledge, stem, synonymsOf, tokenize, type Corpus, type KnowledgeConsumer, type KnowledgeEntry, type RetrieveOptions, type RetrieveResult,
} from "../../../shared/knowledge";

/** Contrato de un recuperador. Un ranker híbrido futuro (léxico + semántico) implementaría esta misma interfaz (puede ser asíncrono). */
export interface Ranker {
  readonly name: string;
  retrieve(query: string, consumer: KnowledgeConsumer, opts?: RetrieveOptions): RetrieveResult | Promise<RetrieveResult>;
}

/** Recuperación actual (léxica determinista sobre todas las entradas). */
export class BaselineRanker implements Ranker {
  readonly name = "base";
  constructor(private readonly entries: readonly KnowledgeEntry[]) {}
  retrieve(query: string, consumer: KnowledgeConsumer, opts: RetrieveOptions = {}) { return retrieveKnowledge(this.entries, query, consumer, opts); }
}

/** Raíces indexables de una entrada: exactamente las que usa `scoreEntry` (título, pregunta, etiquetas, respuesta/contenido). */
export function entryStems(e: KnowledgeEntry): string[] {
  const out = new Set<string>();
  const add = (s: string | null | undefined) => tokenize(s ?? "").forEach((t) => out.add(stem(t)));
  add(e.title);
  add(e.question);
  e.tags.forEach((t) => add(t));
  add([e.answer, e.content].filter(Boolean).join(" "));
  return Array.from(out);
}

export class InvertedIndexRanker implements Ranker {
  readonly name = "indice-invertido";
  private readonly postings = new Map<string, number[]>();
  readonly buildMs: number;
  readonly postingsCount: number;
  constructor(private readonly entries: readonly KnowledgeEntry[]) {
    const t0 = performance.now();
    let n = 0;
    entries.forEach((e, i) => entryStems(e).forEach((s) => {
      const l = this.postings.get(s);
      if (l) l.push(i); else this.postings.set(s, [i]);
      n++;
    }));
    this.postingsCount = n;
    this.buildMs = performance.now() - t0;
  }

  private corpus(consumer: KnowledgeConsumer, now: number): Corpus {
    return buildCorpus(this.entries.filter((e) => accessDecision(e, consumer, now).allowed));
  }

  candidates(query: string, corpus: Corpus): KnowledgeEntry[] {
    const seen = new Set<number>();
    const q = analyzeQuery(query, corpus);
    Array.from(q.all).concat(q.core.flatMap(synonymsOf)).forEach((s) => (this.postings.get(s) ?? []).forEach((i) => seen.add(i)));
    // Orden original de la base: el desempate final de la recuperación no depende del orden, pero así el resultado es idéntico.
    return Array.from(seen).sort((a, b) => a - b).map((i) => this.entries[i]);
  }

  retrieve(query: string, consumer: KnowledgeConsumer, opts: RetrieveOptions = {}): RetrieveResult {
    const now = opts.now ?? Date.now();
    const corpus = this.corpus(consumer, now);
    const r = retrieveKnowledge(this.candidates(query, corpus), query, consumer, { ...opts, now, corpus });
    return { ...r, considered: this.entries.length };
  }
}
