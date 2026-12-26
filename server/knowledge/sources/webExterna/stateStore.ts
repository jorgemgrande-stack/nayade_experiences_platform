/**
 * Configuración y trazabilidad de la fuente «web_externa». V1 sin migración nueva: viven en la columna JSON
 * `knowledge_sources.last_summary` de la fila de la fuente (tabla de la migración 0111). La propuesta de tabla propia
 * está en PROPUESTA_ARQUITECTURA.md.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../../../_core/dbRegistry";
import { isMissingTable, KnowledgeNotInstalled } from "../../store";
import { emptyState, WEB_SOURCE, type WebConfig, type WebState } from "./types";

export interface WebStateStore {
  load(): Promise<WebState>;
  save(state: WebState, actor: number | null): Promise<void>;
}

export class MemoryWebStateStore implements WebStateStore {
  state: WebState = emptyState();
  async load() { return structuredClone(this.state); }
  async save(s: WebState) { this.state = structuredClone(s); }
}

/** Defensivo: lo guardado es JSON editable; se valida la forma antes de usarlo. */
export function parseState(raw: unknown): WebState {
  let v: any = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return emptyState(); } }
  const w = v && typeof v === "object" ? (v as any).webExterna : null;
  if (!w || typeof w !== "object") return emptyState();
  const c = w.config;
  const config: WebConfig | null = c && typeof c.domain === "string"
    ? { domain: c.domain, subdomains: Array.isArray(c.subdomains) ? c.subdomains.filter((s: unknown) => typeof s === "string") : [], maxPages: Number(c.maxPages) || 20, maxDepth: Number(c.maxDepth) || 2, confirmedOwnership: c.confirmedOwnership === true, authorizedAt: Number(c.authorizedAt) || 0, authorizedBy: c.authorizedBy == null ? null : Number(c.authorizedBy) }
    : null;
  const pages: WebState["pages"] = {};
  for (const [k, p] of Object.entries(w.pages ?? {})) if (p && typeof (p as any).hash === "string") pages[k] = { hash: (p as any).hash, fetchedAt: Number((p as any).fetchedAt) || 0 };
  return { config, runs: Array.isArray(w.runs) ? w.runs.map(Number).filter(Number.isFinite) : [], pages };
}

type Row = Record<string, any>;
export class TenantDbWebStateStore implements WebStateStore {
  private async db() {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    return db;
  }
  async load(): Promise<WebState> {
    const db = await this.db();
    try {
      const rows = (await db.execute(sql`SELECT last_summary FROM knowledge_sources WHERE source = ${WEB_SOURCE}`) as unknown as [Row[]])[0];
      return rows[0] ? parseState(rows[0].last_summary) : emptyState();
    } catch (e) { if (isMissingTable(e)) throw new KnowledgeNotInstalled(); throw e; }
  }
  async save(state: WebState, actor: number | null) {
    const db = await this.db();
    const json = JSON.stringify({ webExterna: state });
    try {
      // La fuente nace DESACTIVADA (is_enabled = 0); guardar la configuración nunca la activa.
      await db.execute(sql`INSERT INTO knowledge_sources (source, is_enabled, last_summary, updated_by) VALUES (${WEB_SOURCE}, 0, ${json}, ${actor}) ON DUPLICATE KEY UPDATE last_summary = VALUES(last_summary), updated_by = VALUES(updated_by)`);
    } catch (e) { if (isMissingTable(e)) throw new KnowledgeNotInstalled(); throw e; }
  }
}
