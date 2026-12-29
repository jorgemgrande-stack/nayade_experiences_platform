/**
 * Elephant Studio ES-049: tablas de la conexión de agentes de IA (migración db/migrations/0120_mcp_oauth_agent.sql).
 * Viven en la base de datos de cada empresa. Este archivo NO está en `drizzle/schema.ts` (carril nuevo de migraciones, como
 * `studioGlobalBlocksSchema.ts`): solo da tipos a los helpers `server/mcpAgent*.ts`.
 */
import { bigint, index, int, json, mysqlTable, tinyint, uniqueIndex, varchar, char } from "drizzle-orm/mysql-core";

export const mcpCompanySettings = mysqlTable("mcp_company_settings", {
  companyId: varchar("company_id", { length: 64 }).primaryKey(),
  oauthEnabled: tinyint("oauth_enabled").notNull().default(0),
  adminToolsEnabled: tinyint("admin_tools_enabled").notNull().default(0),
  updatedBy: varchar("updated_by", { length: 64 }),
  updatedAt: bigint("updated_at", { mode: "number" }).notNull(),
});

export const mcpOauthClients = mysqlTable(
  "mcp_oauth_clients",
  {
    id: int("id").autoincrement().primaryKey(),
    companyId: varchar("company_id", { length: 64 }).notNull(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    clientName: varchar("client_name", { length: 120 }),
    redirectUris: json("redirect_uris").notNull(),
    tokenEndpointAuthMethod: varchar("token_endpoint_auth_method", { length: 16 }).notNull().default("none"),
    registeredVia: varchar("registered_via", { length: 12 }).notNull().default("dcr"),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    lastUsedAt: bigint("last_used_at", { mode: "number" }),
    disabledAt: bigint("disabled_at", { mode: "number" }),
  },
  (t) => [uniqueIndex("uq_mcp_client").on(t.companyId, t.clientId)],
);

export const mcpOauthCodes = mysqlTable(
  "mcp_oauth_codes",
  {
    codeHash: char("code_hash", { length: 64 }).primaryKey(),
    companyId: varchar("company_id", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 64 }).notNull(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    redirectUri: varchar("redirect_uri", { length: 500 }).notNull(),
    codeChallenge: varchar("code_challenge", { length: 128 }).notNull(),
    scopes: varchar("scopes", { length: 200 }).notNull(),
    resource: varchar("resource", { length: 300 }).notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    consumedAt: bigint("consumed_at", { mode: "number" }),
  },
  (t) => [index("idx_mcp_code_company").on(t.companyId, t.expiresAt)],
);

export const mcpOauthTokens = mysqlTable(
  "mcp_oauth_tokens",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    companyId: varchar("company_id", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 64 }).notNull(),
    clientId: varchar("client_id", { length: 64 }).notNull(),
    familyId: char("family_id", { length: 32 }).notNull(),
    tokenHash: char("token_hash", { length: 64 }).notNull(),
    kind: varchar("kind", { length: 8 }).notNull(),
    scopes: varchar("scopes", { length: 200 }).notNull(),
    resource: varchar("resource", { length: 300 }).notNull(),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
    revokedAt: bigint("revoked_at", { mode: "number" }),
    revokedReason: varchar("revoked_reason", { length: 40 }),
    lastUsedAt: bigint("last_used_at", { mode: "number" }),
    replacedBy: bigint("replaced_by", { mode: "number", unsigned: true }),
  },
  (t) => [
    uniqueIndex("uq_mcp_token_hash").on(t.tokenHash),
    index("idx_mcp_token_user").on(t.companyId, t.userId, t.revokedAt),
    index("idx_mcp_token_family").on(t.familyId),
    index("idx_mcp_token_expiry").on(t.expiresAt),
  ],
);

export const mcpAgentAudit = mysqlTable(
  "mcp_agent_audit",
  {
    id: bigint("id", { mode: "number", unsigned: true }).autoincrement().primaryKey(),
    companyId: varchar("company_id", { length: 64 }).notNull(),
    userId: varchar("user_id", { length: 64 }),
    tokenId: bigint("token_id", { mode: "number", unsigned: true }),
    clientId: varchar("client_id", { length: 64 }),
    authVia: varchar("auth_via", { length: 8 }).notNull().default("cookie"),
    tool: varchar("tool", { length: 60 }).notNull(),
    kind: varchar("kind", { length: 8 }).notNull().default("read"),
    slug: varchar("slug", { length: 200 }),
    argsSummary: varchar("args_summary", { length: 500 }),
    result: varchar("result", { length: 40 }).notNull(),
    revBefore: varchar("rev_before", { length: 64 }),
    revAfter: varchar("rev_after", { length: 64 }),
    requestId: varchar("request_id", { length: 64 }),
    createdAt: bigint("created_at", { mode: "number" }).notNull(),
    expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
  },
  (t) => [index("idx_mcp_audit_company").on(t.companyId, t.createdAt), index("idx_mcp_audit_expiry").on(t.expiresAt)],
);
