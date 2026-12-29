/** ES-049 fase 1: interruptores (apagado por defecto), auditoría persistente (resumen sin secretos, 13 meses, aislada por empresa) y migración 0120. */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_SETTINGS, isMcpGloballyDisabled, isMcpOauthEnabled, type McpCompanySettings, type McpSettingsRepo } from "./mcpAgentConfig";
import { AUDIT_RETENTION_MS, clampWindow, maybePurge, recordAgentAudit, resetPurgeClock, summarizeArgs, toAuditRow, type AuditRepo, type AuditRow } from "./mcpAgentAudit";
import { buildMcpConnections } from "./routers/mcpConnections";
import { studioLevelFor } from "./internalTenants/studioPermissions";
import type { AgentAuditEvent } from "./studioAgentTools";

function memSettings(): McpSettingsRepo & { rows: Map<string, McpCompanySettings> } {
  const rows = new Map<string, McpCompanySettings>();
  return {
    rows,
    async get(c) { return rows.get(c) ?? null; },
    async upsert(c, p, by, now) {
      const cur = rows.get(c) ?? DEFAULT_SETTINGS(c);
      const n = { ...cur, ...(p.oauthEnabled !== undefined ? { oauthEnabled: p.oauthEnabled } : {}), ...(p.adminToolsEnabled !== undefined ? { adminToolsEnabled: p.adminToolsEnabled } : {}), updatedBy: by, updatedAt: now };
      rows.set(c, n);
      return n;
    },
  };
}
function memAudit(): AuditRepo & { rows: Array<AuditRow & { id: number }> } {
  const rows: Array<AuditRow & { id: number }> = [];
  return {
    rows,
    async insert(r) { rows.push({ ...r, id: rows.length + 1 }); },
    async list(c, f) { const w = clampWindow(f, Date.now()); return rows.filter((r) => r.companyId === c && r.createdAt >= w.from && r.createdAt <= w.to && (!f.tool || r.tool === f.tool)).reverse(); },
    async purgeExpired(now) { const n = rows.length; for (let i = rows.length - 1; i >= 0; i--) if (rows[i].expiresAt < now) rows.splice(i, 1); return n - rows.length; },
  };
}
const ev = (over: Partial<AgentAuditEvent> = {}): AgentAuditEvent => ({ at: new Date().toISOString(), tenantId: "emp-a", actorId: "7", tool: "leer_pagina", ok: true, ...over });

describe("interruptores", () => {
  it("MCP_OAUTH_DISABLED: ausente o falso = no corta; cualquier otro valor corta", () => {
    for (const v of [undefined, "", "0", "false", "FALSE", "no", "off"]) expect(isMcpGloballyDisabled({ MCP_OAUTH_DISABLED: v })).toBe(false);
    for (const v of ["1", "true", "TRUE", "yes", "on", "x"]) expect(isMcpGloballyDisabled({ MCP_OAUTH_DISABLED: v })).toBe(true);
  });
  it("apagado por defecto: sin fila, sin tabla (fallo de lectura) y con el corte global aunque la empresa esté encendida", async () => {
    const repo = memSettings();
    expect(await isMcpOauthEnabled("emp-a", repo, {})).toBe(false);
    await repo.upsert("emp-a", { oauthEnabled: true }, "1", 1);
    expect(await isMcpOauthEnabled("emp-a", repo, {})).toBe(true);
    expect(await isMcpOauthEnabled("emp-b", repo, {})).toBe(false);
    expect(await isMcpOauthEnabled("emp-a", repo, { MCP_OAUTH_DISABLED: "1" })).toBe(false);
    const roto: McpSettingsRepo = { get: async () => { throw new Error("boom"); }, upsert: async () => { throw new Error("x"); } };
    expect(await isMcpOauthEnabled("emp-a", roto, {})).toBe(false);
  });
  it("herramientas admin desactivadas por defecto y cada empresa tiene el suyo", async () => {
    const svc = buildMcpConnections({ settings: memSettings(), audit: memAudit(), now: () => 5 });
    expect(await svc.settings("emp-a")).toMatchObject({ oauthEnabled: false, adminToolsEnabled: false, retentionMonths: 13 });
    await svc.update("emp-a", { adminToolsEnabled: true }, "9");
    expect((await svc.settings("emp-a")).adminToolsEnabled).toBe(true);
    expect((await svc.settings("emp-b")).adminToolsEnabled).toBe(false);
  });
  it("gestionar la conexión es nivel admin de Studio", () => {
    for (const p of ["settings", "setEnabled", "setAdminTools", "auditList"]) expect(studioLevelFor(`mcpConnections.${p}`)).toBe("admin");
  });
});

describe("auditoría", () => {
  it("resume argumentos sin secretos ni contenido y recorta", () => {
    const s = summarizeArgs({ slug: "inicio", token: "abc", contenidoHtml: "<p>x</p>", ops: [1, 2, 3], nota: "x".repeat(300), anidado: { a: 1 }, n: 4 })!;
    const o = JSON.parse(s);
    expect(o.token).toBe("[omitido]");
    expect(o.contenidoHtml).toBe("[omitido]");
    expect(o.ops).toBe("[3]");
    expect(o.anidado).toBe("{…}");
    expect(o.nota.length).toBeLessThanOrEqual(80);
    expect(s.length).toBeLessThanOrEqual(500);
    expect(summarizeArgs({})).toBeNull();
    expect(summarizeArgs(undefined)).toBeNull();
  });
  it("la fila lleva persona, canal, empresa, resultado y caducidad a 13 meses; nunca el token", () => {
    const row = toAuditRow(ev({ ok: false, code: "PERMISO_DENEGADO", tool: "publicar", slug: "inicio", revBefore: "r1", detail: { n: 1 } }), { via: "bearer", userId: "7", tokenId: 55, clientId: "cli1" }, "write", "req-1");
    expect(row).toMatchObject({ companyId: "emp-a", userId: "7", tokenId: 55, clientId: "cli1", authVia: "bearer", kind: "write", result: "PERMISO_DENEGADO", slug: "inicio", requestId: "req-1" });
    expect(row.expiresAt - row.createdAt).toBe(AUDIT_RETENTION_MS);
    expect(AUDIT_RETENTION_MS).toBeGreaterThanOrEqual(13 * 30 * 86_400_000);
    expect(Object.keys(row).some((k) => /token(hash|value)|secret|password/i.test(k))).toBe(false);
  });
  it("registra por la vía de cookie sin romper nada y no lanza si el repositorio falla", async () => {
    const repo = memAudit();
    await recordAgentAudit(ev(), { via: "cookie", userId: "7" }, () => "read", repo);
    expect(repo.rows).toHaveLength(1);
    expect(repo.rows[0]).toMatchObject({ authVia: "cookie", tokenId: null, tool: "leer_pagina", result: "ok" });
    const roto: AuditRepo = { insert: async () => { throw new Error("db caída"); }, list: async () => [], purgeExpired: async () => 0 };
    await expect(recordAgentAudit(ev(), { via: "cookie" }, () => "read", roto)).resolves.toBeUndefined();
  });
  it("aislamiento: el listado de una empresa no ve el de otra; la ventana nunca supera la retención", async () => {
    const audit = memAudit();
    await recordAgentAudit(ev({ tenantId: "emp-a" }), { via: "cookie" }, () => "read", audit);
    await recordAgentAudit(ev({ tenantId: "emp-b", tool: "publicar" }), { via: "cookie" }, () => "write", audit);
    const svc = buildMcpConnections({ settings: memSettings(), audit, now: () => Date.now() });
    expect((await svc.auditList("emp-a", {})).rows.map((r) => r.tool)).toEqual(["leer_pagina"]);
    expect((await svc.auditList("emp-b", {})).rows.map((r) => r.tool)).toEqual(["publicar"]);
    const now = 10 * AUDIT_RETENTION_MS;
    expect(clampWindow({ from: 0 }, now).from).toBe(now - AUDIT_RETENTION_MS);
    expect(clampWindow({ to: now + 999 }, now).to).toBe(now);
  });
  it("la purga retira solo lo caducado y se hace como mucho una vez por hora", async () => {
    resetPurgeClock();
    const repo = memAudit();
    const spy = vi.spyOn(repo, "purgeExpired");
    await repo.insert({ ...toAuditRow(ev(), { via: "cookie" }, "read"), createdAt: 1, expiresAt: 2 });
    await repo.insert(toAuditRow(ev(), { via: "cookie" }, "read"));
    await maybePurge(repo, Date.now());
    await maybePurge(repo, Date.now());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(repo.rows).toHaveLength(1);
  });
});

describe("migración 0120", () => {
  const up = readFileSync("db/migrations/0120_mcp_oauth_agent.sql", "utf8");
  const down = readFileSync("db/migrations/0120_mcp_oauth_agent.down.sql", "utf8");
  const tables = ["mcp_company_settings", "mcp_oauth_clients", "mcp_oauth_codes", "mcp_oauth_tokens", "mcp_agent_audit"];
  it("aditiva: solo CREATE TABLE IF NOT EXISTS de las cinco tablas, sin tocar nada existente", () => {
    const sql = up.replace(/--.*$/gm, "");
    for (const t of tables) expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${t} (`);
    expect(sql).not.toMatch(/\b(ALTER|DROP|TRUNCATE|DELETE|UPDATE|INSERT)\b/i);
    expect((sql.match(/CREATE TABLE/g) ?? []).length).toBe(tables.length);
  });
  it("apagado por defecto y solo hashes (sin columnas de secreto en claro)", () => {
    expect(up).toMatch(/oauth_enabled\s+TINYINT\(1\)\s+NOT NULL DEFAULT 0/);
    expect(up).toMatch(/admin_tools_enabled\s+TINYINT\(1\)\s+NOT NULL DEFAULT 0/);
    expect(up).toMatch(/token_hash\s+CHAR\(64\)/);
    expect(up).toMatch(/code_hash\s+CHAR\(64\)/);
    expect(up).not.toMatch(/\b(access_token|refresh_token|client_secret|secret|password)\b\s+(VARCHAR|TEXT|CHAR)/i);
  });
  it("la reversión borra exactamente esas tablas", () => {
    for (const t of tables) expect(down).toContain(`DROP TABLE IF EXISTS ${t};`);
    expect((down.match(/DROP TABLE/g) ?? []).length).toBe(tables.length);
  });
});

describe("F4 (servidor): conexiones visibles y revocables por una persona (P0)", () => {
  it("lista, revoca una y todas; sin tokens ni hashes; solo de la empresa; la revocación corta el token", async () => {
    const { createMemoryOauthStore, sha256Hex } = await import("./mcpOauthStore");
    const oauth = createMemoryOauthStore();
    const mk = async (company: string, user: string, fam: string) => {
      await oauth.insertClient({ companyId: company, clientId: "c1", clientName: "ChatGPT", redirectUris: [], registeredVia: "dcr", createdAt: 1, lastUsedAt: null, disabledAt: null }).catch(() => undefined);
      await oauth.insertToken({ companyId: company, userId: user, clientId: "c1", familyId: fam, tokenHash: sha256Hex("a" + fam), kind: "access", scopes: ["studio:read"], resource: "r", createdAt: 1, expiresAt: 9e15 });
      return oauth.insertToken({ companyId: company, userId: user, clientId: "c1", familyId: fam, tokenHash: sha256Hex("r" + fam), kind: "refresh", scopes: ["studio:read"], resource: "r", createdAt: 1, expiresAt: 9e15 });
    };
    const a1 = await mk("emp-a", "7", "f".repeat(32));
    await mk("emp-a", "8", "e".repeat(32));
    await mk("emp-b", "9", "h".repeat(32));
    const svc = buildMcpConnections({ settings: memSettings(), audit: memAudit(), oauth, now: () => 5 });
    const list = await svc.connections("emp-a");
    expect(list.map((c) => c.userId).sort()).toEqual(["7", "8"]);
    expect(JSON.stringify(list)).not.toMatch(/hash|token_hash|tokenHash/);
    await expect(svc.revoke("emp-a", "0".repeat(32), "1")).rejects.toThrow();
    // no se puede revocar la conexión de otra empresa
    const b = (await svc.connections("emp-b"))[0];
    await expect(svc.revoke("emp-a", b.id, "1")).rejects.toThrow();
    expect(a1).toBeGreaterThan(0);
    await svc.revoke("emp-a", "f".repeat(32), "1");
    expect((await svc.connections("emp-a")).map((c) => c.userId)).toEqual(["8"]);
    expect(oauth.tokens.filter((t) => t.familyId === "f".repeat(32)).every((t) => t.revokedReason === "revoked_by_admin")).toBe(true);
    expect((await svc.revokeAll("emp-a", "1")).revoked).toBe(1);
    expect(await svc.connections("emp-a")).toEqual([]);
    expect(await svc.connections("emp-b")).toHaveLength(1);
  });
  it("los procedimientos nuevos también son nivel admin", () => {
    for (const p of ["connections", "revoke", "revokeAll"]) expect(studioLevelFor(`mcpConnections.${p}`)).toBe("admin");
  });
});
