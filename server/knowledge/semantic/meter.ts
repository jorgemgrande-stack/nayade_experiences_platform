/**
 * Contador de consumo de la búsqueda por significado: tope mensual de tokens POR EMPRESA, guardado en su propia base de datos
 * (fila `consumer:semantic_usage` de `knowledge_sources`, sin migración). Al llegar al tope, o si no se puede leer el consumo,
 * no se llama al proveedor y la búsqueda sigue por palabras.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../../_core/dbRegistry";
import type { SemanticMeter } from "./engine";

const ROW = "consumer:semantic_usage";
export const DEFAULT_MONTHLY_TOKENS = 2_000_000;

export interface SemanticUsage { month: string; tokens: number }
export interface UsageStore {
  read(): Promise<SemanticUsage | null>;
  /** Suma a lo guardado (atómico entre instancias); un mes nuevo empieza de cero. */
  add(month: string, tokens: number): Promise<void>;
}

const rowsOf = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : Array.isArray(r) ? r : []);
const database = async () => {
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  return db;
};

export const dbUsageStore: UsageStore = {
  async read() {
    const r = rowsOf(await (await database()).execute(sql`SELECT last_summary FROM knowledge_sources WHERE source = ${ROW}`))[0];
    if (!r) return null;
    const j = typeof r.last_summary === "string" ? JSON.parse(r.last_summary) : r.last_summary;
    return typeof j?.month === "string" && Number.isFinite(Number(j.tokens)) ? { month: j.month, tokens: Number(j.tokens) } : null;
  },
  async add(month, tokens) {
    const first = JSON.stringify({ month, tokens });
    await (await database()).execute(sql`INSERT INTO knowledge_sources (source, is_enabled, last_summary) VALUES (${ROW}, 0, ${first})
      ON DUPLICATE KEY UPDATE last_summary = IF(JSON_UNQUOTE(JSON_EXTRACT(last_summary, '$.month')) = ${month},
        JSON_OBJECT('month', ${month}, 'tokens', JSON_EXTRACT(last_summary, '$.tokens') + ${tokens}), ${first})`);
  },
};

export function monthlyCap(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.ES_KNOWLEDGE_SEMANTIC_MONTHLY_TOKENS);
  return Number.isInteger(n) && n >= 0 && (env.ES_KNOWLEDGE_SEMANTIC_MONTHLY_TOKENS ?? "").trim() !== "" ? n : DEFAULT_MONTHLY_TOKENS;
}

export function tenantMeter(store: UsageStore = dbUsageStore, cap: () => number = monthlyCap, now: () => Date = () => new Date()): SemanticMeter {
  /** Reservado y aún sin anotar, por empresa: dos llamadas a la vez no gastan el mismo hueco. */
  const held = new Map<string, number>();
  return {
    async reserve(tenant, estimatedTokens) {
      const month = now().toISOString().slice(0, 7);
      const saved = await store.read();
      const used = saved?.month === month ? saved.tokens : 0;
      const pending = held.get(tenant) ?? 0;
      if (used + pending + estimatedTokens > cap()) throw new Error("tope mensual de la búsqueda por significado alcanzado");
      held.set(tenant, (held.get(tenant) ?? 0) + estimatedTokens);
      return {
        async settle(tokens) {
          try {
            if (tokens > 0) await store.add(month, tokens);
          } finally {
            held.set(tenant, Math.max(0, (held.get(tenant) ?? 0) - estimatedTokens));
          }
        },
      };
    },
  };
}
