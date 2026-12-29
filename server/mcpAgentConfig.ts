/**
 * ES-049: interruptores de la conexión OAuth de agentes de IA (APAGADA por defecto).
 *
 * - Corte GLOBAL: variable de entorno `MCP_OAUTH_DISABLED`. Si existe y es «verdadera», todo apagado (metadata, OAuth y bearer).
 *   Solo sirve para APAGAR: encender no depende de crear ninguna variable.
 * - Interruptor POR EMPRESA: fila de `mcp_company_settings` (migración 0120). Sin fila o sin tabla = apagado.
 *   Lo enciende quien tenga `studio.admin` (procedimientos de `server/routers/mcpConnections.ts`).
 * - Los ajustes de empresa nunca amplían lo que una persona puede hacer; solo restringen la conexión de agentes.
 */
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { isMissingTable } from "./knowledge/store";
import { mcpCompanySettings } from "../drizzle/mcpOauthSchema";

export interface McpCompanySettings {
  companyId: string;
  oauthEnabled: boolean;
  /** Herramientas de nivel «admin» para agentes: desactivadas salvo ajuste de empresa. */
  adminToolsEnabled: boolean;
  updatedBy: string | null;
  updatedAt: number | null;
}

export interface McpSettingsRepo {
  get(companyId: string): Promise<McpCompanySettings | null>;
  upsert(companyId: string, patch: { oauthEnabled?: boolean; adminToolsEnabled?: boolean }, by: string, now: number): Promise<McpCompanySettings>;
}

export const DEFAULT_SETTINGS = (companyId: string): McpCompanySettings => ({ companyId, oauthEnabled: false, adminToolsEnabled: false, updatedBy: null, updatedAt: null });

const FALSY = new Set(["", "0", "false", "no", "off", "n"]);
/** ¿Está activo el corte global? Cualquier valor no vacío distinto de 0/false/no/off lo activa. */
export function isMcpGloballyDisabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = env.MCP_OAUTH_DISABLED;
  if (v === undefined) return false;
  return !FALSY.has(v.trim().toLowerCase());
}

/** ¿Está encendida la conexión OAuth para la empresa? Corte global primero; ante cualquier fallo de lectura, apagado. */
export async function isMcpOauthEnabled(companyId: string, repo: McpSettingsRepo = sqlSettingsRepo, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  if (isMcpGloballyDisabled(env)) return false;
  try {
    return (await repo.get(companyId))?.oauthEnabled === true;
  } catch {
    return false;
  }
}

const toSettings = (r: typeof mcpCompanySettings.$inferSelect): McpCompanySettings => ({
  companyId: r.companyId, oauthEnabled: r.oauthEnabled === 1, adminToolsEnabled: r.adminToolsEnabled === 1, updatedBy: r.updatedBy ?? null, updatedAt: r.updatedAt == null ? null : Number(r.updatedAt),
});

export class McpNotInstalled extends Error {
  constructor() {
    super("La conexión de agentes de IA aún no está preparada: falta aplicar la actualización 0120_mcp_oauth_agent en la base de datos de la empresa.");
    this.name = "McpNotInstalled";
  }
}

/** Repositorio SQL sobre la base de datos de la empresa en curso (`getDb()` resuelve la suya). Tabla ausente = apagado. */
export const sqlSettingsRepo: McpSettingsRepo = {
  async get(companyId) {
    const db = await getDb();
    if (!db) return null;
    try {
      const rows = await db.select().from(mcpCompanySettings).where(eq(mcpCompanySettings.companyId, companyId)).limit(1);
      return rows[0] ? toSettings(rows[0]) : null;
    } catch (e) {
      if (isMissingTable(e)) return null;
      throw e;
    }
  },
  async upsert(companyId, patch, by, now) {
    const db = await getDb();
    if (!db) throw new Error("Database not available");
    const cur = (await this.get(companyId)) ?? DEFAULT_SETTINGS(companyId);
    const next = { oauthEnabled: patch.oauthEnabled ?? cur.oauthEnabled, adminToolsEnabled: patch.adminToolsEnabled ?? cur.adminToolsEnabled };
    try {
      await db.insert(mcpCompanySettings).values({ companyId, oauthEnabled: next.oauthEnabled ? 1 : 0, adminToolsEnabled: next.adminToolsEnabled ? 1 : 0, updatedBy: by.slice(0, 64), updatedAt: now })
        .onDuplicateKeyUpdate({ set: { oauthEnabled: next.oauthEnabled ? 1 : 0, adminToolsEnabled: next.adminToolsEnabled ? 1 : 0, updatedBy: by.slice(0, 64), updatedAt: now } });
    } catch (e) {
      if (isMissingTable(e)) throw new McpNotInstalled();
      throw e;
    }
    return { companyId, ...next, updatedBy: by.slice(0, 64), updatedAt: now };
  },
};
