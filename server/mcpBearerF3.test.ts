/** ES-049 F3: el endpoint MCP acepta Bearer (además de cookie): apagado, audiencia, revocación, scopes ∩ permisos, aislamiento entre empresas, límites. */
import { afterEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

vi.mock("./mcpAgentAudit", async (orig) => ({ ...(await orig<typeof import("./mcpAgentAudit")>()), recordAgentAudit: vi.fn(() => Promise.resolve()) }));

import { recordAgentAudit } from "./mcpAgentAudit";
import { MCP_PATH, createStudioAgentRouter } from "./studioAgentRoute";
import { MCP_RESOURCE_PATH } from "./mcpOauthUrls";
import { BEARER_PER_COMPANY_LIMIT, BEARER_PER_TOKEN_LIMIT, SlidingWindow, type BearerDeps, type BearerPrincipal } from "./mcpBearerAuth";
import { createMemoryOauthStore, newSecret, sha256Hex, type McpOauthStore } from "./mcpOauthStore";
import { DEFAULT_SETTINGS, type McpCompanySettings, type McpSettingsRepo } from "./mcpAgentConfig";
import { agentContextFor, scopeAllowsLevel } from "./routers/studioAgent";
import { AGENT_TOOLS, AgentHistory, AgentRateLimiter, executeTool, toolCatalog, type AgentToolContext } from "./studioAgentTools";
import { MemStore } from "./studioAgentMemPort";

const T0 = 1_800_000_000_000;
const servers: Server[] = [];
afterEach(async () => { vi.clearAllMocks(); await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); }))); });

const USER = { id: 7, name: "Ana", email: "ana@prueba.example", role: "admin" } as never;
interface H { base: string; store: ReturnType<typeof createMemoryOauthStore>; seen: Array<Record<string, unknown>>; env: Record<string, string | undefined>; settings: Map<string, McpCompanySettings>; setCompany: (c: string) => void; setPrincipal: (p: BearerPrincipal | null) => void; issue: (o?: { scopes?: string[]; company?: string; resource?: string; expiresAt?: number; kind?: "access" | "refresh"; user?: string }) => Promise<string>; post: (headers: Record<string, string>, body?: unknown) => Promise<{ status: number; headers: Headers; json: any }>; tool: (token: string, name: string, args?: object) => Promise<{ status: number; json: any }> }
async function start(opts: { enabled?: boolean; limits?: BearerDeps["limits"]; store?: McpOauthStore } = {}): Promise<H> {
  const store = createMemoryOauthStore();
  const settings = new Map<string, McpCompanySettings>();
  if (opts.enabled !== false) settings.set("emp-a", { ...DEFAULT_SETTINGS("emp-a"), oauthEnabled: true });
  const repo: McpSettingsRepo = { get: async (c) => settings.get(c) ?? null, upsert: async () => { throw new Error("no"); } };
  let company = "emp-a";
  let principal: BearerPrincipal | null = { user: USER, corporate: null };
  const env: Record<string, string | undefined> = { NODE_ENV: "test" };
  const seen: Array<Record<string, unknown>> = [];
  let base = "";
  const app = express();
  app.use(express.json());
  app.use(createStudioAgentRouter({
    ipLimit: 10_000,
    context: async () => ({ user: null }),
    caller: async (ctx) => ({ studioAgent: {
      tools: async () => { seen.push(ctx); return { herramientas: [{ name: "listar_paginas", description: "x", kind: "read", available: true, inputSchema: { type: "object" } }] }; },
      read: async (i) => { seen.push(ctx); return { ok: true, resultado: { n: i.name } }; },
      write: async (i) => { seen.push(ctx); return { ok: true, resultado: { n: i.name } }; },
    } }),
    guards: async () => [],
    bearer: { store: opts.store ?? store, settings: repo, companyId: () => company, env, now: () => T0, principal: async () => principal, window: new SlidingWindow(), limits: opts.limits },
  }));
  const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  servers.push(server);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const issue: H["issue"] = async (o = {}) => {
    const secret = newSecret();
    const comp = o.company ?? "emp-a";
    if (!store.clients.some((c) => c.companyId === comp && c.clientId === "cli1")) await store.insertClient({ companyId: comp, clientId: "cli1", clientName: "ChatGPT", redirectUris: [], registeredVia: "dcr", createdAt: T0, lastUsedAt: null, disabledAt: null });
    await store.insertToken({ companyId: comp, userId: o.user ?? "7", clientId: "cli1", familyId: "f".repeat(32), tokenHash: sha256Hex(secret), kind: o.kind ?? "access", scopes: o.scopes ?? ["studio:read", "studio:edit"], resource: o.resource ?? `${base}${MCP_PATH}`, createdAt: T0 - 1000, expiresAt: o.expiresAt ?? T0 + 3_600_000 });
    return secret;
  };
  const post: H["post"] = async (headers, body = { jsonrpc: "2.0", id: 1, method: "tools/list" }) => {
    const r = await fetch(`${base}${MCP_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    return { status: r.status, headers: r.headers, json: await r.json().catch(() => null) };
  };
  const tool: H["tool"] = (token, name, args = {}) => post({ authorization: `Bearer ${token}` }, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
  return { base, store, seen, env, settings, setCompany: (c) => { company = c; }, setPrincipal: (p) => { principal = p; }, issue, post, tool };
}

describe("rutas y transporte", () => {
  it("la ruta del recurso de OAuth coincide con la del endpoint MCP", () => expect(MCP_RESOURCE_PATH).toBe(MCP_PATH));
  it("GET y DELETE siguen en 405 (Streamable HTTP sin flujo SSE)", async () => {
    const h = await start();
    const t = await h.issue();
    for (const method of ["GET", "DELETE"]) {
      const r = await fetch(`${h.base}${MCP_PATH}`, { method, headers: { authorization: `Bearer ${t}` } });
      expect(r.status).toBe(405);
      expect(r.headers.get("allow")).toBe("POST");
    }
  });
});

describe("401 con metadata solo si está encendido", () => {
  it("encendido: sin credenciales, 401 con WWW-Authenticate → metadata del recurso de la empresa", async () => {
    const h = await start();
    const r = await h.post({});
    expect(r.status).toBe(401);
    const www = r.headers.get("www-authenticate") ?? "";
    expect(www).toContain(`resource_metadata="${h.base}/.well-known/oauth-protected-resource${MCP_PATH}"`);
    expect(www).toContain('scope="studio:read studio:edit"');
  });
  it("apagado (sin interruptor): 401 SIN WWW-Authenticate, y el bearer también", async () => {
    const h = await start({ enabled: false });
    const a = await h.post({});
    expect(a.status).toBe(401);
    expect(a.headers.get("www-authenticate")).toBeNull();
    const t = await h.issue();
    const b = await h.post({ authorization: `Bearer ${t}` });
    expect(b.status).toBe(401);
    expect(b.headers.get("www-authenticate")).toBeNull();
  });
  it("corte global MCP_OAUTH_DISABLED: bearer válido rechazado y sin anunciar", async () => {
    const h = await start();
    const t = await h.issue();
    expect((await h.post({ authorization: `Bearer ${t}` })).status).toBe(200);
    h.env.MCP_OAUTH_DISABLED = "true";
    const r = await h.post({ authorization: `Bearer ${t}` });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toBeNull();
    expect((await h.post({})).headers.get("www-authenticate")).toBeNull();
  });
});

describe("bearer válido", () => {
  it("la persona sale del token (no de la cookie), con scopes y cliente en el contexto; tools/list y tools/call responden", async () => {
    const h = await start();
    const t = await h.issue({ scopes: ["studio:read", "studio:edit"] });
    const list = await h.post({ authorization: `Bearer ${t}`, cookie: "app_session_id=de-otra-persona" });
    expect(list.status).toBe(200);
    expect(list.json.result.tools.map((x: any) => x.name)).toContain("listar_paginas");
    const call = await h.tool(t, "listar_paginas");
    expect(call.status).toBe(200);
    expect(JSON.parse(call.json.result.content[0].text)).toMatchObject({ ok: true });
    const ctx = h.seen.at(-1)!;
    expect(ctx.user).toMatchObject({ id: 7 });
    expect(ctx.mcpAuth).toMatchObject({ clientId: "cli1", userId: "7", companyId: "emp-a", scopes: ["studio:read", "studio:edit"], adminToolsEnabled: false });
  });
  it("initialize y ping responden; el contenido debe ser JSON", async () => {
    const h = await start();
    const t = await h.issue();
    expect((await h.post({ authorization: `Bearer ${t}` }, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "x", version: "1" } } })).json.result.serverInfo).toBeTruthy();
    const r = await fetch(`${h.base}${MCP_PATH}`, { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "text/plain" }, body: "{}" });
    expect(r.status).toBe(415);
  });
  it("un Origin ajeno con bearer se rechaza (DNS rebinding); sin Origin o el propio, pasa", async () => {
    const h = await start();
    const t = await h.issue();
    expect((await h.post({ authorization: `Bearer ${t}`, origin: "https://evil.example" })).status).toBe(403);
    expect((await h.post({ authorization: `Bearer ${t}`, origin: h.base })).status).toBe(200);
    expect((await h.post({ authorization: `Bearer ${t}` })).status).toBe(200);
  });
});

describe("rechazos (401 invalid_token) y efecto inmediato de los cambios", () => {
  it("basura, vacío, caducado, refresh usado como access, otro recurso", async () => {
    const h = await start();
    const casos: Array<[string, string]> = [["basura", "xxxx"], ["vacío", ""], ["caducado", await h.issue({ expiresAt: T0 - 1 })], ["refresh", await h.issue({ kind: "refresh" })], ["otro recurso", await h.issue({ resource: "https://otra-empresa.example/api/studio/agent/mcp" })]];
    for (const [nombre, tok] of casos) {
      const r = await h.post({ authorization: `Bearer ${tok}` });
      expect(r.status, nombre).toBe(401);
      expect(r.headers.get("www-authenticate"), nombre).toContain('error="invalid_token"');
    }
  });
  it("revocar la conexión surte efecto en la SIGUIENTE llamada", async () => {
    const h = await start();
    const t = await h.issue();
    expect((await h.tool(t, "listar_paginas")).status).toBe(200);
    await h.store.revokeFamily("emp-a", "f".repeat(32), "revoked_by_user", T0);
    expect((await h.tool(t, "listar_paginas")).status).toBe(401);
  });
  it("si la persona deja de tener acceso (desactivada, sesiones revocadas, sin capacidades) también al instante", async () => {
    const h = await start();
    const t = await h.issue();
    expect((await h.tool(t, "listar_paginas")).status).toBe(200);
    h.setPrincipal(null);
    expect((await h.tool(t, "listar_paginas")).status).toBe(401);
  });
  it("apagar el interruptor de empresa corta los bearer existentes sin borrarlos", async () => {
    const h = await start();
    const t = await h.issue();
    h.settings.set("emp-a", { ...DEFAULT_SETTINGS("emp-a"), oauthEnabled: false });
    expect((await h.tool(t, "listar_paginas")).status).toBe(401);
    h.settings.set("emp-a", { ...DEFAULT_SETTINGS("emp-a"), oauthEnabled: true });
    expect((await h.tool(t, "listar_paginas")).status).toBe(200);
  });
  it("cliente deshabilitado = conexión muerta", async () => {
    const h = await start();
    const t = await h.issue();
    h.store.clients[0].disabledAt = T0;
    expect((await h.tool(t, "listar_paginas")).status).toBe(401);
  });
});

describe("aislamiento entre empresas (pruebas cruzadas)", () => {
  it("el token de A contra la empresa B: 401 y no llega a ejecutar nada", async () => {
    const h = await start();
    const tA = await h.issue({ company: "emp-a" });
    h.settings.set("emp-b", { ...DEFAULT_SETTINGS("emp-b"), oauthEnabled: true });
    h.setCompany("emp-b");
    const r = await h.tool(tA, "listar_paginas");
    expect(r.status).toBe(401);
    expect(h.seen).toHaveLength(0);
    // y el token de B solo funciona en B
    const tB = await h.issue({ company: "emp-b" });
    expect((await h.tool(tB, "listar_paginas")).status).toBe(200);
    h.setCompany("emp-a");
    expect((await h.tool(tB, "listar_paginas")).status).toBe(401);
  });
  it("defensa en profundidad: si un almacén devolviera un token de otra empresa, 403 y rastro de auditoría", async () => {
    const mem = createMemoryOauthStore();
    const leaky: McpOauthStore = { ...mem, findToken: async (_c, hash) => mem.tokens.find((x) => x.tokenHash === hash) ?? null };
    const h = await start({ store: leaky });
    const secret = newSecret();
    await mem.insertClient({ companyId: "emp-a", clientId: "cli1", clientName: null, redirectUris: [], registeredVia: "dcr", createdAt: T0, lastUsedAt: null, disabledAt: null });
    await mem.insertToken({ companyId: "emp-b", userId: "9", clientId: "cli1", familyId: "g".repeat(32), tokenHash: sha256Hex(secret), kind: "access", scopes: ["studio:read"], resource: `${h.base}${MCP_PATH}`, createdAt: T0, expiresAt: T0 + 1000 });
    const r = await h.post({ authorization: `Bearer ${secret}` });
    expect(r.status).toBe(403);
    expect(h.seen).toHaveLength(0);
    expect(vi.mocked(recordAgentAudit)).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "emp-a", actorId: "9", code: "EMPRESA_CRUZADA" }), expect.objectContaining({ via: "bearer" }), expect.anything());
  });
});

describe("límites de tasa", () => {
  it("por token: al pasar el tope, 429 con Retry-After; por empresa: tope compartido entre tokens", async () => {
    const h = await start({ limits: { perToken: 3, perCompany: 5 } });
    const t1 = await h.issue();
    const t2 = await h.issue();
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) codes.push((await h.post({ authorization: `Bearer ${t1}` })).status);
    expect(codes).toEqual([200, 200, 200, 429]);
    const lim = await h.post({ authorization: `Bearer ${t1}` });
    expect(lim.headers.get("retry-after")).toBeTruthy();
    expect((await h.post({ authorization: `Bearer ${t2}` })).status).toBe(200);
    expect((await h.post({ authorization: `Bearer ${t2}` })).status).toBe(200);
    expect((await h.post({ authorization: `Bearer ${t2}` })).status).toBe(429); // empresa: 3 + 2 = 5
  });
  it("valores por defecto razonables", () => { expect(BEARER_PER_TOKEN_LIMIT).toBe(120); expect(BEARER_PER_COMPANY_LIMIT).toBe(600); });
});

describe("permiso efectivo = scopes ∩ permisos humanos ∩ interruptores, en cada llamada", () => {
  const auth = (scopes: string[], adminToolsEnabled = false) => ({ tokenId: 1, clientId: "c", userId: "7", companyId: "emp-a", scopes, adminToolsEnabled });
  it("scope → nivel", () => {
    expect(scopeAllowsLevel(auth(["studio:read"]), "read")).toBe(true);
    expect(scopeAllowsLevel(auth(["studio:read"]), "edit")).toBe(false);
    expect(scopeAllowsLevel(auth(["studio:read", "studio:edit"]), "edit")).toBe(true);
    expect(scopeAllowsLevel(auth(["studio:read", "studio:edit"]), "publish")).toBe(false);
    expect(scopeAllowsLevel(auth(["studio:publish"]), "publish")).toBe(true);
    expect(scopeAllowsLevel(auth(["studio:admin"]), "admin")).toBe(false); // el ajuste de empresa está apagado
    expect(scopeAllowsLevel(auth(["studio:admin"], true), "admin")).toBe(true);
  });
  it("tools/list filtra por scope: solo lectura no ve escritura; edición no ve publicar ni administrar", () => {
    const names = (scopes: string[], admin = false) => toolCatalog().filter((t) => scopeAllowsLevel(auth(scopes, admin), t.level)).map((t) => t.name);
    const soloLectura = names(["studio:read"]);
    expect(soloLectura).toContain("listar_paginas");
    expect(soloLectura).not.toContain("modificar_bloque");
    expect(soloLectura).not.toContain("leer_cabecera_pie"); // nivel admin
    const edicion = names(["studio:read", "studio:edit"]);
    expect(edicion).toContain("modificar_bloque");
    for (const x of ["publicar", "publicar_global", "establecer_menu", "restaurar_version", "guardar_cabecera_pie"]) expect(edicion, x).not.toContain(x);
    expect(names(["studio:read", "studio:edit", "studio:publish"])).toContain("publicar");
    expect(names(["studio:read", "studio:edit", "studio:publish", "studio:admin"], true)).toContain("guardar_cabecera_pie");
    expect(names(["studio:read", "studio:edit", "studio:publish", "studio:admin"], false)).not.toContain("guardar_cabecera_pie");
  });
  function ctxWith(scopes: string[], humanLevel: "none" | "edit" | "publish" | "admin", adminTools = false): AgentToolContext {
    const RANK = { none: 0, edit: 1, publish: 2, admin: 3 } as const;
    const store = new MemStore();
    store.add("inicio", [{ id: "a", type: "text", data: { title: "Hola", html: "<p>x</p>", align: "left" } } as never]);
    const a = auth(scopes, adminTools);
    return { tenantId: "emp-a", actor: { id: "7", name: "Ana" }, allow: (l) => RANK[humanLevel] > 0 && RANK[l] <= RANK[humanLevel], scopeAllows: (l) => scopeAllowsLevel(a, l), port: store.port(), audit: () => {}, now: () => T0, limiter: new AgentRateLimiter(), history: new AgentHistory() };
  }
  it("el token nunca amplía: scope de publicar sin permiso humano de publicar se deniega; permiso humano sin scope también", async () => {
    const r1 = await executeTool(ctxWith(["studio:read", "studio:edit", "studio:publish"], "edit"), "publicar", { slug: "inicio", rev: "x" });
    expect(r1.ok === false && r1.error.codigo).toBe("PERMISO_DENEGADO");
    const r2 = await executeTool(ctxWith(["studio:read", "studio:edit"], "admin"), "publicar", { slug: "inicio", rev: "x" });
    expect(r2.ok === false && r2.error.codigo).toBe("PERMISO_DENEGADO");
    const r3 = await executeTool(ctxWith(["studio:read"], "admin"), "modificar_bloque", { slug: "inicio", rev: "x", id: "a", cambios: {} });
    expect(r3.ok === false && r3.error.codigo).toBe("PERMISO_DENEGADO");
  });
  it("solo lectura puede leer; si la persona pierde el permiso (humano 'none') ni siquiera lee, aunque el token siga vigente", async () => {
    const ok = await executeTool(ctxWith(["studio:read"], "edit"), "leer_pagina", { slug: "inicio" });
    expect(ok.ok).toBe(true);
    const sin = await executeTool(ctxWith(["studio:read", "studio:edit"], "none"), "leer_pagina", { slug: "inicio" });
    expect(sin.ok === false && sin.error.codigo).toBe("PERMISO_DENEGADO");
  });
  it("sin scopeAllows (cookie) nada cambia", async () => {
    const c = ctxWith(["studio:read"], "edit");
    delete c.scopeAllows;
    const r = await executeTool(c, "modificar_bloque", { slug: "inicio", rev: "x", id: "a", cambios: {} });
    expect(r.ok === false && r.error.codigo).not.toBe("PERMISO_DENEGADO");
  });
  it("el contexto del agente por bearer lleva scopeAllows y audita con el token/cliente; el de cookie no", async () => {
    const base = { req: {}, res: {}, user: USER, corporate: null } as never;
    const c1 = await agentContextFor({ ...(base as object), mcpAuth: auth(["studio:read"]) } as never);
    expect(c1.scopeAllows?.("edit")).toBe(false);
    c1.audit({ at: new Date(T0).toISOString(), tenantId: "emp-a", actorId: "7", tool: "listar_paginas", ok: true });
    expect(vi.mocked(recordAgentAudit)).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ via: "bearer", tokenId: 1, clientId: "c", userId: "7" }), expect.any(Function));
    const c2 = await agentContextFor(base);
    expect(c2.scopeAllows).toBeUndefined();
    c2.audit({ at: new Date(T0).toISOString(), tenantId: "emp-a", actorId: "7", tool: "listar_paginas", ok: true });
    expect(vi.mocked(recordAgentAudit)).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ via: "cookie" }), expect.any(Function));
    expect(AGENT_TOOLS.length).toBeGreaterThan(20);
  });
});

describe("no regresión: la vía de cookie", () => {
  it("sin Authorization sigue usando el contexto de sesión; con sesión responde 200 y sin mcpAuth", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const app = express();
    app.use(express.json());
    app.use(createStudioAgentRouter({ ipLimit: 1000, context: async () => ({ user: { id: 1 } }), guards: async () => [], caller: async (ctx) => ({ studioAgent: { tools: async () => { seen.push(ctx); return { herramientas: [] }; }, read: async () => ({ ok: true }), write: async () => ({ ok: true }) } }) }));
    const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    servers.push(server);
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${MCP_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    expect(r.status).toBe(200);
    expect(seen[0].mcpAuth).toBeUndefined();
  });
});
