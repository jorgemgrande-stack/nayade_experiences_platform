/**
 * ES-049 F2: almacén de clientes, códigos y tokens OAuth de agentes (tablas de la migración 0120).
 * - Solo se guardan HASH (SHA-256) de códigos y tokens: el valor en claro solo existe en la respuesta al cliente.
 * - Todo está acotado por `companyId` (además de que la base de datos ya es la de la empresa).
 * - Hay una implementación SQL (producción) y una en memoria con la MISMA semántica (pruebas).
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "./db";
import { mcpOauthClients, mcpOauthCodes, mcpOauthTokens } from "../drizzle/mcpOauthSchema";

export const sha256Hex = (v: string): string => createHash("sha256").update(v).digest("hex");
/** Secreto opaco de 256 bits (base64url). */
export const newSecret = (): string => randomBytes(32).toString("base64url");
export const newFamilyId = (): string => randomBytes(16).toString("hex");

export interface ClientRow { companyId: string; clientId: string; clientName: string | null; redirectUris: string[]; registeredVia: string; createdAt: number; lastUsedAt: number | null; disabledAt: number | null }
export interface CodeRow { codeHash: string; companyId: string; userId: string; clientId: string; redirectUri: string; codeChallenge: string; scopes: string[]; resource: string; expiresAt: number; consumedAt: number | null }
export interface TokenRow { id: number; companyId: string; userId: string; clientId: string; familyId: string; tokenHash: string; kind: "access" | "refresh"; scopes: string[]; resource: string; createdAt: number; expiresAt: number; revokedAt: number | null; revokedReason: string | null; lastUsedAt: number | null; replacedBy: number | null }
export type NewToken = Omit<TokenRow, "id" | "revokedAt" | "revokedReason" | "lastUsedAt" | "replacedBy">;

export interface McpOauthStore {
  getClient(companyId: string, clientId: string): Promise<ClientRow | null>;
  countClients(companyId: string): Promise<number>;
  insertClient(row: ClientRow): Promise<void>;
  touchClient(companyId: string, clientId: string, now: number): Promise<void>;
  insertCode(row: CodeRow): Promise<void>;
  peekCode(companyId: string, codeHash: string): Promise<CodeRow | null>;
  /** Consume el código de forma atómica: solo UNA llamada lo obtiene; caducado o ya consumido = null. */
  consumeCode(companyId: string, codeHash: string, now: number): Promise<CodeRow | null>;
  insertToken(row: NewToken): Promise<number>;
  findToken(companyId: string, tokenHash: string): Promise<TokenRow | null>;
  /** Marca el refresh como rotado de forma atómica (solo UNA llamada lo consigue). */
  rotateRefresh(companyId: string, id: number, now: number): Promise<boolean>;
  setReplacedBy(companyId: string, id: number, newId: number): Promise<void>;
  revokeToken(companyId: string, id: number, reason: string, now: number): Promise<void>;
  revokeFamily(companyId: string, familyId: string, reason: string, now: number): Promise<number>;
  /** Fecha de creación del primer token de la familia (tope absoluto del refresh). */
  familyStart(companyId: string, familyId: string): Promise<number | null>;
  touchToken(companyId: string, id: number, now: number): Promise<void>;
  /** Conexiones vivas (sin revocar y sin caducar) de la empresa, opcionalmente de una persona. */
  listActive(companyId: string, now: number, userId?: string): Promise<TokenRow[]>;
  revokeUser(companyId: string, userId: string, reason: string, now: number): Promise<number>;
  /**
   * Borra códigos y tokens caducados hace más de `graceMs`. NUNCA borra filas de una familia con alguna fila viva (sin revocar y sin caducar):
   * el inicio de la familia (`familyStart`, tope absoluto de 90 días y referencia de «cerrar sesiones») es el mínimo de `created_at` de sus filas.
   */
  purge(now: number, graceMs: number): Promise<number>;
  /** Borra los clientes registrados sin uso: creados antes de `before`, sin uso reciente y SIN ninguna conexión viva. Libera cupo de registro. */
  purgeIdleClients(companyId: string, before: number, now: number): Promise<number>;
  /** Revoca los tokens de (persona, cliente) emitidos desde `since` (reutilización de un código ya canjeado: RFC 6749 §4.1.2). */
  revokeIssuedSince(companyId: string, userId: string, clientId: string, since: number, reason: string, now: number): Promise<number>;
}

let lastPurge = 0;
/** Purga oportunista de códigos y tokens caducados (como mucho una vez por hora y proceso). Nunca lanza. */
export async function maybePurgeOauth(store: McpOauthStore, now: number, graceMs = 30 * 24 * 3_600_000): Promise<void> {
  if (now - lastPurge < 3_600_000) return;
  lastPurge = now;
  try { await store.purge(now, graceMs); } catch { /* tabla ausente o base no disponible: no pasa nada */ }
}
/** Solo para pruebas. */
export function resetOauthPurgeClock(): void { lastPurge = 0; }

const parseList = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string") { try { const a = JSON.parse(v); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } }
  return [];
};
const scopesOf = (s: string): string[] => (s ? s.split(" ").filter(Boolean) : []);
const affected = (res: unknown): number => Number((res as [{ affectedRows?: number }])?.[0]?.affectedRows ?? 0);

const toToken = (r: typeof mcpOauthTokens.$inferSelect): TokenRow => ({ ...r, kind: r.kind as "access" | "refresh", scopes: scopesOf(r.scopes), createdAt: Number(r.createdAt), expiresAt: Number(r.expiresAt), revokedAt: r.revokedAt == null ? null : Number(r.revokedAt), lastUsedAt: r.lastUsedAt == null ? null : Number(r.lastUsedAt), revokedReason: r.revokedReason ?? null, replacedBy: r.replacedBy ?? null });

async function exec() {
  const d = await getDb();
  if (!d) throw new Error("Database not available");
  return d;
}

export const sqlOauthStore: McpOauthStore = {
  async getClient(companyId, clientId) {
    const db = await exec();
    const r = (await db.select().from(mcpOauthClients).where(and(eq(mcpOauthClients.companyId, companyId), eq(mcpOauthClients.clientId, clientId))).limit(1))[0];
    return r ? { companyId: r.companyId, clientId: r.clientId, clientName: r.clientName ?? null, redirectUris: parseList(r.redirectUris), registeredVia: r.registeredVia, createdAt: Number(r.createdAt), lastUsedAt: r.lastUsedAt == null ? null : Number(r.lastUsedAt), disabledAt: r.disabledAt == null ? null : Number(r.disabledAt) } : null;
  },
  async countClients(companyId) {
    const db = await exec();
    const r = await db.select({ n: sql<number>`count(*)` }).from(mcpOauthClients).where(and(eq(mcpOauthClients.companyId, companyId), isNull(mcpOauthClients.disabledAt)));
    return Number(r[0]?.n ?? 0);
  },
  async insertClient(row) {
    const db = await exec();
    await db.insert(mcpOauthClients).values({ companyId: row.companyId, clientId: row.clientId, clientName: row.clientName, redirectUris: row.redirectUris, tokenEndpointAuthMethod: "none", registeredVia: row.registeredVia, createdAt: row.createdAt });
  },
  async touchClient(companyId, clientId, now) {
    const db = await exec();
    await db.update(mcpOauthClients).set({ lastUsedAt: now }).where(and(eq(mcpOauthClients.companyId, companyId), eq(mcpOauthClients.clientId, clientId)));
  },
  async insertCode(row) {
    const db = await exec();
    await db.insert(mcpOauthCodes).values({ ...row, scopes: row.scopes.join(" ") });
  },
  async peekCode(companyId, codeHash) {
    const db = await exec();
    const r = (await db.select().from(mcpOauthCodes).where(and(eq(mcpOauthCodes.companyId, companyId), eq(mcpOauthCodes.codeHash, codeHash))).limit(1))[0];
    return r ? { ...r, scopes: scopesOf(r.scopes), expiresAt: Number(r.expiresAt), consumedAt: r.consumedAt == null ? null : Number(r.consumedAt) } : null;
  },
  async consumeCode(companyId, codeHash, now) {
    const db = await exec();
    const res = await db.update(mcpOauthCodes).set({ consumedAt: now }).where(and(eq(mcpOauthCodes.companyId, companyId), eq(mcpOauthCodes.codeHash, codeHash), isNull(mcpOauthCodes.consumedAt), gt(mcpOauthCodes.expiresAt, now)));
    if (affected(res) !== 1) return null;
    return this.peekCode(companyId, codeHash);
  },
  async insertToken(row) {
    const db = await exec();
    const res = (await db.insert(mcpOauthTokens).values({ ...row, scopes: row.scopes.join(" ") })) as unknown as [{ insertId: number }];
    return Number(res[0].insertId);
  },
  async findToken(companyId, tokenHash) {
    const db = await exec();
    const r = (await db.select().from(mcpOauthTokens).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.tokenHash, tokenHash))).limit(1))[0];
    return r ? toToken(r) : null;
  },
  async rotateRefresh(companyId, id, now) {
    const db = await exec();
    const res = await db.update(mcpOauthTokens).set({ revokedAt: now, revokedReason: "rotated" }).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.id, id), isNull(mcpOauthTokens.revokedAt)));
    return affected(res) === 1;
  },
  async setReplacedBy(companyId, id, newId) {
    const db = await exec();
    await db.update(mcpOauthTokens).set({ replacedBy: newId }).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.id, id)));
  },
  async revokeToken(companyId, id, reason, now) {
    const db = await exec();
    await db.update(mcpOauthTokens).set({ revokedAt: now, revokedReason: reason }).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.id, id), isNull(mcpOauthTokens.revokedAt)));
  },
  async revokeFamily(companyId, familyId, reason, now) {
    const db = await exec();
    return affected(await db.update(mcpOauthTokens).set({ revokedAt: now, revokedReason: reason }).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.familyId, familyId), isNull(mcpOauthTokens.revokedAt))));
  },
  async familyStart(companyId, familyId) {
    const db = await exec();
    const r = await db.select({ m: sql<number>`min(${mcpOauthTokens.createdAt})` }).from(mcpOauthTokens).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.familyId, familyId)));
    return r[0]?.m == null ? null : Number(r[0].m);
  },
  async touchToken(companyId, id, now) {
    const db = await exec();
    await db.update(mcpOauthTokens).set({ lastUsedAt: now }).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.id, id)));
  },
  async listActive(companyId, now, userId) {
    const db = await exec();
    const w = [eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.kind, "refresh"), isNull(mcpOauthTokens.revokedAt), gt(mcpOauthTokens.expiresAt, now)];
    if (userId) w.push(eq(mcpOauthTokens.userId, userId));
    return (await db.select().from(mcpOauthTokens).where(and(...w))).map(toToken);
  },
  async revokeUser(companyId, userId, reason, now) {
    const db = await exec();
    return affected(await db.update(mcpOauthTokens).set({ revokedAt: now, revokedReason: reason }).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.userId, userId), isNull(mcpOauthTokens.revokedAt))));
  },
  async purgeIdleClients(companyId, before, now) {
    const db = await exec();
    const live = sql`SELECT 1 FROM ${mcpOauthTokens} t WHERE t.company_id = ${mcpOauthClients.companyId} AND t.client_id = ${mcpOauthClients.clientId} AND t.revoked_at IS NULL AND t.expires_at > ${now}`;
    return affected(await db.delete(mcpOauthClients).where(and(eq(mcpOauthClients.companyId, companyId), lt(mcpOauthClients.createdAt, before), or(isNull(mcpOauthClients.lastUsedAt), lt(mcpOauthClients.lastUsedAt, before)), sql`NOT EXISTS (${live})`)));
  },
  async revokeIssuedSince(companyId, userId, clientId, since, reason, now) {
    const db = await exec();
    return affected(await db.update(mcpOauthTokens).set({ revokedAt: now, revokedReason: reason }).where(and(eq(mcpOauthTokens.companyId, companyId), eq(mcpOauthTokens.userId, userId), eq(mcpOauthTokens.clientId, clientId), gt(mcpOauthTokens.createdAt, since - 1), isNull(mcpOauthTokens.revokedAt))));
  },
  async purge(now, graceMs) {
    const db = await exec();
    const cut = now - graceMs;
    const a = affected(await db.delete(mcpOauthCodes).where(lt(mcpOauthCodes.expiresAt, cut)));
    // MySQL no admite subconsulta sobre la tabla que se borra (1093): la tabla derivada con DISTINCT se materializa y lo evita.
    const liveFam = sql`SELECT 1 FROM (SELECT DISTINCT company_id, family_id FROM ${mcpOauthTokens} WHERE revoked_at IS NULL AND expires_at >= ${now}) live WHERE live.company_id = ${mcpOauthTokens.companyId} AND live.family_id = ${mcpOauthTokens.familyId}`;
    const b = affected(await db.delete(mcpOauthTokens).where(and(lt(mcpOauthTokens.expiresAt, cut), or(isNull(mcpOauthTokens.revokedAt), lt(mcpOauthTokens.revokedAt, cut)), sql`NOT EXISTS (${liveFam})`)));
    return a + b;
  },
};

/** Misma semántica en memoria (solo para pruebas). */
export function createMemoryOauthStore(): McpOauthStore & { clients: ClientRow[]; codes: CodeRow[]; tokens: TokenRow[] } {
  const clients: ClientRow[] = [];
  const codes: CodeRow[] = [];
  const tokens: TokenRow[] = [];
  let seq = 0;
  return {
    clients, codes, tokens,
    async getClient(c, id) { return clients.find((x) => x.companyId === c && x.clientId === id) ?? null; },
    async countClients(c) { return clients.filter((x) => x.companyId === c && !x.disabledAt).length; },
    async insertClient(r) { clients.push({ ...r }); },
    async touchClient(c, id, now) { const x = clients.find((y) => y.companyId === c && y.clientId === id); if (x) x.lastUsedAt = now; },
    async insertCode(r) { codes.push({ ...r }); },
    async peekCode(c, h) { return codes.find((x) => x.companyId === c && x.codeHash === h) ?? null; },
    async consumeCode(c, h, now) { const x = codes.find((y) => y.companyId === c && y.codeHash === h); if (!x || x.consumedAt != null || x.expiresAt <= now) return null; x.consumedAt = now; return { ...x }; },
    async insertToken(r) { const id = ++seq; tokens.push({ ...r, id, revokedAt: null, revokedReason: null, lastUsedAt: null, replacedBy: null }); return id; },
    async findToken(c, h) { return tokens.find((x) => x.companyId === c && x.tokenHash === h) ?? null; },
    async rotateRefresh(c, id, now) { const x = tokens.find((y) => y.companyId === c && y.id === id); if (!x || x.revokedAt != null) return false; x.revokedAt = now; x.revokedReason = "rotated"; return true; },
    async setReplacedBy(c, id, n) { const x = tokens.find((y) => y.companyId === c && y.id === id); if (x) x.replacedBy = n; },
    async revokeToken(c, id, reason, now) { const x = tokens.find((y) => y.companyId === c && y.id === id); if (x && x.revokedAt == null) { x.revokedAt = now; x.revokedReason = reason; } },
    async revokeFamily(c, f, reason, now) { let n = 0; for (const x of tokens) if (x.companyId === c && x.familyId === f && x.revokedAt == null) { x.revokedAt = now; x.revokedReason = reason; n++; } return n; },
    async familyStart(c, f) { const l = tokens.filter((x) => x.companyId === c && x.familyId === f).map((x) => x.createdAt); return l.length ? Math.min(...l) : null; },
    async touchToken(c, id, now) { const x = tokens.find((y) => y.companyId === c && y.id === id); if (x) x.lastUsedAt = now; },
    async listActive(c, now, u) { return tokens.filter((x) => x.companyId === c && x.kind === "refresh" && x.revokedAt == null && x.expiresAt > now && (!u || x.userId === u)); },
    async revokeUser(c, u, reason, now) { let n = 0; for (const x of tokens) if (x.companyId === c && x.userId === u && x.revokedAt == null) { x.revokedAt = now; x.revokedReason = reason; n++; } return n; },
    async purge(now, graceMs) {
      const cut = now - graceMs;
      const nCodes = codes.length;
      const keepCodes = codes.filter((x) => !(x.expiresAt < cut));
      codes.length = 0; codes.push(...keepCodes);
      const liveFam: Record<string, true> = {};
      for (const t of tokens) if (t.revokedAt == null && t.expiresAt >= now) liveFam[t.companyId + "|" + t.familyId] = true;
      const nTokens = tokens.length;
      const keep = tokens.filter((x) => !(x.expiresAt < cut && (x.revokedAt == null || x.revokedAt < cut) && !liveFam[x.companyId + "|" + x.familyId]));
      tokens.length = 0; tokens.push(...keep);
      return nCodes - keepCodes.length + nTokens - keep.length;
    },
    async purgeIdleClients(c, before, now) {
      const keep = (x: ClientRow) => x.companyId !== c || !(x.createdAt < before && (x.lastUsedAt == null || x.lastUsedAt < before)) || tokens.some((t) => t.companyId === c && t.clientId === x.clientId && t.revokedAt == null && t.expiresAt > now);
      const before_ = clients.length;
      const kept = clients.filter(keep);
      clients.length = 0; clients.push(...kept);
      return before_ - kept.length;
    },
    async revokeIssuedSince(c, u, cl, since, reason, now) { let n = 0; for (const x of tokens) if (x.companyId === c && x.userId === u && x.clientId === cl && x.createdAt >= since && x.revokedAt == null) { x.revokedAt = now; x.revokedReason = reason; n++; } return n; },
  };
}
