/** ES-049 F4 (cierre): herramientas con nivel correcto, consultar_capacidades, mis conexiones, fail-closed, contraseña, tablas ausentes, contrato de la pantalla. */
import { describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Base de datos SIN las tablas de la migración 0120: cualquier consulta falla como «tabla inexistente»
const noTable = Object.assign(new Error("Table 'x.mcp_company_settings' doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 });
vi.mock("./db", () => {
  const chain: unknown = new Proxy(function () { /* proxy */ }, { get: (_t, p) => (p === "then" ? (_res: unknown, rej: (e: unknown) => void) => rej(noTable) : chain), apply: () => chain });
  const db = { select: () => chain, insert: () => chain, update: () => chain, delete: () => chain, execute: () => chain };
  return { getDb: async () => db };
});

import { MemStore } from "./studioAgentMemPort";
import { AgentHistory, AgentRateLimiter, executeTool, type AgentToolContext, type ToolLevel } from "./studioAgentTools";
import { buildMcpConnections } from "./routers/mcpConnections";
import { createMemoryOauthStore } from "./mcpOauthStore";
import { DEFAULT_SETTINGS, isMcpOauthEnabled, sqlSettingsRepo, type McpCompanySettings, type McpSettingsRepo } from "./mcpAgentConfig";
import { recordAgentAudit, sqlAuditRepo } from "./mcpAgentAudit";
import { revokeMcpConnectionsOfUser } from "./mcpAgentRevoke";
import { sqlOauthStore } from "./mcpOauthStore";
import { studioLevelFor } from "./internalTenants/studioPermissions";
import { supportProcedureKind } from "./_core/support/policy";
import { controlPlaneConfigured, effectiveSessionCaps, resetCurrentCapsCache } from "./_core/corporate/currentCaps";
import { CORPORATE_CAPABILITIES } from "./internalTenants/capabilities";
import { createStudioAgentRouter } from "./studioAgentRoute";
import { isOauthAuthorizeReturn } from "../shared/oauthReturnTo";

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const text = (id: string) => ({ id, type: "text", data: { title: "Hola", html: "<p>x</p>", align: "left" } });

function mk(store: MemStore, o: { human?: ToolLevel[]; scopes?: ToolLevel[] | null } = {}): AgentToolContext {
  const human = o.human ?? ["read", "edit", "publish", "admin"];
  return {
    tenantId: "t1", actor: { id: "7", name: "Ana" },
    allow: (l) => human.includes(l),
    ...(o.scopes === null ? {} : { scopeAllows: (l: ToolLevel) => (o.scopes ?? ["read", "edit"]).includes(l) }),
    port: store.port(), audit: () => undefined, now: () => 1_000_000, limiter: new AgentRateLimiter(), history: new AgentHistory(),
  };
}
const seed = () => { const s = new MemStore(); s.add("inicio", [text("a")]); s.add("pub", [text("b")]); s.add("borr", [text("c")]); s.pages.get("pub")!.published = [text("b")] as never; s.pages.get("borr")!.published = undefined as never; return s; };
const run = (ctx: AgentToolContext, name: string, args: unknown = {}) => executeTool(ctx, name, args);

describe("6. herramientas que alteran la web viva exigen publicar (token solo-edit denegado)", () => {
  it("configurar_pagina sobre una página YA publicada y sobre la portada: denegado con scopes read+edit; permitido con publish", async () => {
    const s = seed();
    const editOnly = mk(s);
    for (const slug of ["pub", "inicio"]) {
      const r = await run(editOnly, "configurar_pagina", { slug, titulo: "Cambiado" });
      expect(r.ok, slug).toBe(false);
      if (!r.ok) expect(r.error.codigo).toBe("PERMISO_DENEGADO");
    }
    expect(s.pages.get("pub")!.title).not.toBe("Cambiado");
    // un borrador sin publicar se puede reajustar con solo edición
    expect((await run(editOnly, "configurar_pagina", { slug: "borr", titulo: "Borrador nuevo" })).ok).toBe(true);
    // con el permiso humano pero SIN scope de publicar: sigue denegado (intersección)
    const noScope = mk(s, { scopes: ["read", "edit"] });
    expect((await run(noScope, "configurar_pagina", { slug: "pub", titulo: "X" })).ok).toBe(false);
    // con scope pero SIN permiso humano vigente: denegado
    const noHuman = mk(s, { human: ["read", "edit"], scopes: ["read", "edit", "publish"] });
    expect((await run(noHuman, "configurar_pagina", { slug: "pub", titulo: "X" })).ok).toBe(false);
    const full = mk(s, { scopes: ["read", "edit", "publish"] });
    expect((await run(full, "configurar_pagina", { slug: "pub", titulo: "Cambiado" })).ok).toBe(true);
  });
  it("N2: renombrar un borrador padre con subpáginas publicadas o con menú exige publicar; todo borrador sin menú, solo edición", async () => {
    const s = seed();
    s.add("padre", []); s.pages.get("padre")!.published = null as never; s.pages.get("padre")!.draft = [text("p")] as never;
    s.add("padre/hijo", [text("h")]); // subpágina PUBLICADA de un padre en borrador
    const editOnly = mk(s);
    const r = await run(editOnly, "configurar_pagina", { slug: "padre", nuevaDireccion: "otro" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.codigo).toBe("PERMISO_DENEGADO");
    expect(s.pages.has("padre")).toBe(true);
    expect(s.pages.has("otro")).toBe(false);
    // borrador con entrada de menú
    s.add("solo-menu", []); s.pages.get("solo-menu")!.published = null as never; s.pages.get("solo-menu")!.draft = [text("m")] as never;
    await s.port().setPageInMenu("solo-menu", "header", true);
    expect((await run(editOnly, "configurar_pagina", { slug: "solo-menu", nuevaDireccion: "solo-menu-2" })).ok).toBe(false);
    expect(s.pages.has("solo-menu")).toBe(true);
    // todo borradores y sin menú: edición basta
    s.add("b1", []); s.pages.get("b1")!.published = null as never; s.pages.get("b1")!.draft = [text("x")] as never;
    s.add("b1/b2", []); s.pages.get("b1/b2")!.published = null as never; s.pages.get("b1/b2")!.draft = [text("y")] as never;
    expect((await run(editOnly, "configurar_pagina", { slug: "b1", nuevaDireccion: "b1-nuevo" })).ok).toBe(true);
    // con publicar: permitido en el caso peligroso
    expect((await run(mk(s, { scopes: ["read", "edit", "publish"] }), "configurar_pagina", { slug: "padre", nuevaDireccion: "otro" })).ok).toBe(true);
    expect(s.pages.has("otro")).toBe(true);
  });
  it("crear_pagina con enMenuCabecera exige publicar; sin menú, edición basta", async () => {
    const s = seed();
    const editOnly = mk(s);
    const a = await run(editOnly, "crear_pagina", { slug: "nueva-1", titulo: "Nueva", enMenuCabecera: true });
    expect(a.ok).toBe(false);
    expect(s.pages.has("nueva-1")).toBe(false);
    expect((await run(editOnly, "crear_pagina", { slug: "nueva-2", titulo: "Nueva" })).ok).toBe(true);
    expect((await run(mk(s, { scopes: ["read", "edit", "publish"] }), "crear_pagina", { slug: "nueva-3", titulo: "Nueva", enMenuCabecera: true })).ok).toBe(true);
  });
  it("tabla herramienta → nivel: todo lo que publica, cambia el menú, la portada, versiones o la cabecera NO es de edición", async () => {
    const { AGENT_TOOLS } = await import("./studioAgentTools");
    const lvl = (n: string) => AGENT_TOOLS.find((t) => t.name === n)?.level;
    for (const n of ["publicar", "publicar_global", "retirar_global", "establecer_menu", "establecer_portada", "restaurar_version"]) expect(lvl(n), n).toBe("publish");
    for (const n of ["leer_cabecera_pie", "guardar_cabecera_pie"]) expect(lvl(n), n).toBe("admin");
    // el resto de escrituras de edición operan sobre borradores (el código de las dos excepciones está arriba)
    const src = read("server/studioAgentTools.ts");
    expect(src).toContain("needPublishFor(ctx, \"Cambiar los ajustes de una página publicada\")");
    expect(src).toContain("subpáginas publicadas");
    expect(src).toContain("needPublishFor(ctx, \"Añadir la página al menú de la cabecera\")");
  });
});

describe("consultar_capacidades", () => {
  it("con read+edit: sin publicar ni administrar; sin secretos; no amplía permisos", async () => {
    const r = await run(mk(seed()), "consultar_capacidades");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const out = r.resultado as { niveles: Record<string, boolean>; herramientas: Array<{ nombre: string; nivel: string }>; via: string };
    expect(out.via).toBe("conexion_oauth");
    expect(out.niveles).toEqual({ leer: true, editar: true, publicar: false, administrar: false });
    const names = out.herramientas.map((t) => t.nombre);
    expect(names).toContain("consultar_capacidades");
    expect(names).toContain("modificar_bloque");
    for (const n of ["publicar", "establecer_menu", "restaurar_version", "guardar_cabecera_pie", "leer_cabecera_pie"]) expect(names).not.toContain(n);
    expect(JSON.stringify(r.resultado)).not.toMatch(/token|secret|hash|password|authorization/i);
  });
  it("con scope publish pero sin permiso humano de publicar: no aparece (intersección)", async () => {
    const r = await run(mk(seed(), { human: ["read", "edit"], scopes: ["read", "edit", "publish", "admin"] }), "consultar_capacidades");
    expect(r.ok && (r.resultado as { niveles: Record<string, boolean> }).niveles.publicar).toBe(false);
  });
  it("la sesión de cookie (sin scopes) ve lo que permiten sus permisos", async () => {
    const r = await run(mk(seed(), { scopes: null, human: ["read", "edit"] }), "consultar_capacidades");
    expect(r.ok && (r.resultado as { via: string }).via).toBe("sesion");
  });
});

describe("8. mis conexiones (cada persona ve y revoca SOLO las suyas)", () => {
  const T = 1_800_000_000_000;
  const settings: McpSettingsRepo = { get: async () => null, upsert: async () => ({ ...DEFAULT_SETTINGS("c1") } as McpCompanySettings) };
  async function setup() {
    const oauth = createMemoryOauthStore();
    await oauth.insertClient({ companyId: "c1", clientId: "cli", clientName: "ChatGPT", redirectUris: [], registeredVia: "dcr", createdAt: T, lastUsedAt: null, disabledAt: null });
    for (const [i, u] of [["a", "7"], ["b", "8"]] as const) await oauth.insertToken({ companyId: "c1", userId: u, clientId: "cli", familyId: i.repeat(32), tokenHash: `h${i}`, kind: "refresh", scopes: ["studio:read"], resource: "r", createdAt: T, expiresAt: T + 1e9 });
    const svc = buildMcpConnections({ settings, audit: sqlAuditRepo, oauth, now: () => T + 1 });
    return { oauth, svc };
  }
  it("myConnections acota a la persona; revokeMine solo revoca la suya y no revela las ajenas", async () => {
    const { svc, oauth } = await setup();
    const mine = await svc.connections("c1", "7");
    expect(mine).toHaveLength(1);
    expect(mine[0].userId).toBe("7");
    const theirs = (await svc.connections("c1")).find((c) => c.userId === "8")!;
    await expect(svc.revokeMine("c1", theirs.id, "7")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await svc.connections("c1")).toHaveLength(2);
    await svc.revokeMine("c1", mine[0].id, "7");
    expect((await svc.connections("c1")).map((c) => c.userId)).toEqual(["8"]);
    expect(oauth.tokens.find((t) => t.userId === "7")!.revokedReason).toBe("revoked_by_user");
  });
  it("N3: el id de la conexión es el de la familia: no cambia al rotar el refresh y revocar por él revoca toda la familia", async () => {
    const { svc, oauth } = await setup();
    const antes = (await svc.connections("c1", "7"))[0];
    expect(antes.id).toBe("a".repeat(32));
    // rotación: el refresh viejo se marca rotado y se emite uno nuevo en la misma familia
    const old = oauth.tokens.find((t) => t.userId === "7")!;
    expect(await oauth.rotateRefresh("c1", old.id, T + 2)).toBe(true);
    const nuevoId = await oauth.insertToken({ companyId: "c1", userId: "7", clientId: "cli", familyId: old.familyId, tokenHash: "hnuevo", kind: "refresh", scopes: ["studio:read"], resource: "r", createdAt: T + 2, expiresAt: T + 1e9 });
    await oauth.insertToken({ companyId: "c1", userId: "7", clientId: "cli", familyId: old.familyId, tokenHash: "hacc", kind: "access", scopes: ["studio:read"], resource: "r", createdAt: T + 2, expiresAt: T + 1e9 });
    expect(nuevoId).not.toBe(old.id);
    const despues = (await svc.connections("c1", "7"))[0];
    expect(despues.id).toBe(antes.id); // estable aunque la fila de refresh sea otra
    await svc.revokeMine("c1", antes.id, "7"); // el id mostrado ANTES de rotar sigue sirviendo para revocar
    expect(oauth.tokens.filter((t) => t.familyId === old.familyId).every((t) => t.revokedAt != null)).toBe(true);
    expect(oauth.tokens.filter((t) => t.userId === "8").every((t) => t.revokedAt == null)).toBe(true);
  });
  it("ninguna respuesta de conexiones lleva tokens ni hashes", async () => {
    const { svc } = await setup();
    expect(JSON.stringify(await svc.connections("c1"))).not.toMatch(/hash|token/i);
  });
  it("nivel de Studio: mis conexiones = edición; el resto de mcpConnections = administración", () => {
    expect(studioLevelFor("mcpConnections.myConnections")).toBe("edit");
    expect(studioLevelFor("mcpConnections.revokeMine")).toBe("edit");
    for (const p of ["settings", "setEnabled", "setAdminTools", "connections", "revoke", "revokeAll", "auditList"]) expect(studioLevelFor(`mcpConnections.${p}`), p).toBe("admin");
  });
  it("la licencia cms-editor se exige a todo mcpConnections", () => {
    expect(read("server/_core/capabilities/routeGuard.ts")).toMatch(/mcpConnections:\s*"cms-editor"/);
  });
});

describe("9. el soporte delegado no puede tocar mcpConnections", () => {
  it("todos los procedimientos están vetados para el rol de soporte", () => {
    for (const p of ["setEnabled", "setAdminTools", "revoke", "revokeAll", "connections", "settings", "auditList", "revokeMine", "myConnections"]) expect(supportProcedureKind(`mcpConnections.${p}`), p).toBe("forbidden");
  });
});

describe("settings informa del corte global y de los datos del conector (derivados del Host)", () => {
  it("globalDisabled y URLs/redirect URIs", async () => {
    const svc = buildMcpConnections({ settings: { get: async () => null, upsert: async () => { throw new Error("x"); } }, audit: sqlAuditRepo, now: () => 1 });
    const prev = process.env.MCP_OAUTH_DISABLED;
    process.env.MCP_OAUTH_DISABLED = "1";
    const on = await svc.settings("c1", "https://big-elephant.live.bigelephant.es");
    if (prev === undefined) delete process.env.MCP_OAUTH_DISABLED; else process.env.MCP_OAUTH_DISABLED = prev;
    expect(on.globalDisabled).toBe(true);
    expect(on.oauthEnabled).toBe(false);
    expect(on.adminToolsEnabled).toBe(false);
    expect(on.connector).toMatchObject({
      issuer: "https://big-elephant.live.bigelephant.es",
      mcpUrl: "https://big-elephant.live.bigelephant.es/api/studio/agent/mcp",
      resourceMetadataUrl: "https://big-elephant.live.bigelephant.es/.well-known/oauth-protected-resource/api/studio/agent/mcp",
      redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com/connector/oauth/{callback_id}"],
    });
    expect(on.scopes.defaults).toEqual(["studio:read", "studio:edit"]);
  });
});

describe("4. la vía de agentes es fail-closed con el plano de control caído", () => {
  const all = new Set(CORPORATE_CAPABILITIES);
  const down = async () => { throw new Error("caído"); };
  it("sin respuesta conocida y plano caído: conjunto VACÍO (issuedAtMs=0, nunca «ahora»)", async () => {
    resetCurrentCapsCache();
    const env = { CP_COMMERCE_URL: "https://cp.example", CP_COMMERCE_TOKEN: "x" } as NodeJS.ProcessEnv;
    const r = await effectiveSessionCaps({ tenant: "t", email: "a@b.example", cookieCaps: all, issuedAtMs: 0, env, now: () => 1_800_000_000_000, fetchImpl: down as never });
    expect(r.caps.size).toBe(0);
    expect(r.verified).toBe(false);
  });
  it("con «issuedAtMs = ahora» (el fallo antiguo) concedería todo durante la gracia: por eso el código ya no lo usa", () => {
    const src = read("server/mcpBearerAuth.ts");
    expect(src).toMatch(/effectiveSessionCaps\(\{[^}]*issuedAtMs: 0/);
    expect(src).not.toMatch(/issuedAtMs: Date\.now\(\)/);
    expect(src).toContain("controlPlaneConfigured()");
  });
  it("URL no válida o sin token = no configurado (no se devuelve la cookie entera)", () => {
    expect(controlPlaneConfigured({ CP_COMMERCE_URL: "http://inseguro.example", CP_COMMERCE_TOKEN: "x" } as NodeJS.ProcessEnv)).toBe(false);
    expect(controlPlaneConfigured({ CP_COMMERCE_URL: "https://cp.example" } as NodeJS.ProcessEnv)).toBe(false);
    expect(controlPlaneConfigured({ CP_COMMERCE_URL: "https://cp.example", CP_COMMERCE_TOKEN: "x" } as NodeJS.ProcessEnv)).toBe(true);
  });
});

describe("5. cambiar la contraseña revoca las conexiones de IA de la persona", () => {
  it("revokeMcpConnectionsOfUser revoca todas las de esa persona y de esa empresa, no las de otras", async () => {
    const st = createMemoryOauthStore();
    await st.insertClient({ companyId: "c1", clientId: "cli", clientName: null, redirectUris: [], registeredVia: "dcr", createdAt: 1, lastUsedAt: null, disabledAt: null });
    for (const [c, u] of [["c1", "7"], ["c1", "7"], ["c1", "8"], ["c2", "7"]] as const) await st.insertToken({ companyId: c, userId: u, clientId: "cli", familyId: `${c}${u}`, tokenHash: `${Math.random()}`, kind: "access", scopes: [], resource: "r", createdAt: 1, expiresAt: 9e12 });
    expect(await revokeMcpConnectionsOfUser(7, "password_changed", st, "c1")).toBe(2);
    expect(st.tokens.filter((t) => t.revokedAt == null).map((t) => `${t.companyId}:${t.userId}`).sort()).toEqual(["c1:8", "c2:7"]);
  });
  it("el restablecer por correo (passwordReset.ts) también revoca las conexiones", () => {
    const src = read("server/passwordReset.ts");
    expect(src).toMatch(/revokeMcpConnectionsOfUser\(resetToken\.userId\)/);
    expect(src.indexOf("revokeMcpConnectionsOfUser")).toBeGreaterThan(src.indexOf("passwordHash, inviteToken"));
  });
  it("está enganchado en los puntos donde se escribe la contraseña (db.ts)", () => {
    const src = read("server/db.ts");
    expect(src.match(/revokeMcpConnectionsOfUser/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe("tablas de la migración 0120 AUSENTES: todo degrada a «apagado» sin romper nada", () => {
  it("ajustes, auditoría, purga y revocación no lanzan", async () => {
    for (const [n, f] of [["settings", () => sqlSettingsRepo.get("c1")], ["enabled", () => isMcpOauthEnabled("c1")], ["list", () => sqlAuditRepo.list("c1", {})], ["purge", () => sqlAuditRepo.purgeExpired(Date.now())], ["revoke", () => revokeMcpConnectionsOfUser(7, "password_changed", sqlOauthStore, "c1")]] as const) { try { await f(); } catch (e) { throw new Error(`falla ${n}: ${String(e)}`); } }
    expect(await sqlSettingsRepo.get("c1")).toBeNull();
    expect(await isMcpOauthEnabled("c1")).toBe(false);
    await expect(recordAgentAudit({ at: new Date().toISOString(), tenantId: "c1", actorId: "7", tool: "listar_paginas", ok: true }, { via: "cookie", userId: "7" }, () => "read")).resolves.toBeUndefined();
    expect(await sqlAuditRepo.list("c1", {})).toEqual([]);
    expect(await sqlAuditRepo.purgeExpired(Date.now())).toBe(0);
    expect(await revokeMcpConnectionsOfUser(7, "password_changed", sqlOauthStore, "c1")).toBe(0);
  });
  it("la vía cookie del endpoint MCP sigue sirviendo tools/list y tools/call (sin Bearer)", async () => {
    const app = express();
    app.use(express.json());
    app.use(createStudioAgentRouter({
      ipLimit: 10_000,
      context: async () => ({ user: { id: 7, name: "Ana" } }),
      caller: async () => ({ studioAgent: {
        tools: async () => ({ herramientas: [{ name: "listar_paginas", description: "x", kind: "read", available: true, inputSchema: { type: "object" } }] }),
        read: async () => ({ ok: true, resultado: { paginas: [] } }),
        write: async () => ({ ok: true, resultado: {} }),
      } }),
      guards: async () => [],
    }));
    const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const post = (body: unknown) => fetch(`${base}/api/studio/agent/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const list = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      expect(list.status).toBe(200);
      expect(((await list.json()) as { result: { tools: unknown[] } }).result.tools).toHaveLength(1);
      const call = await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "listar_paginas", arguments: {} } });
      expect(call.status).toBe(200);
    } finally { server.closeAllConnections(); server.close(); }
  });
  it("sin sesión y con las tablas ausentes: 401 normal, sin WWW-Authenticate (apagado), sin 500", async () => {
    const app = express();
    app.use(express.json());
    app.use(createStudioAgentRouter({ ipLimit: 10_000, context: async () => ({ user: null }), guards: async () => [] }));
    const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const r = await fetch(`${base}/api/studio/agent/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toBeNull();
    } finally { server.closeAllConnections(); server.close(); }
  });
});

describe("3. el login vuelve a la autorización OAuth (lista blanca estricta)", () => {
  const ok = "/oauth/authorize?response_type=code&client_id=abc&redirect_uri=https%3A%2F%2Fchatgpt.com%2Fconnector_platform_oauth_redirect&code_challenge=xyz&code_challenge_method=S256&state=s1&resource=https%3A%2F%2Fh.example%2Fapi%2Fstudio%2Fagent%2Fmcp&scope=studio%3Aread";
  it("acepta la URL real y rechaza el resto", () => {
    expect(isOauthAuthorizeReturn(ok)).toBe(true);
    for (const bad of [null, undefined, "", "//evil.example/oauth/authorize?client_id=a&redirect_uri=b&code_challenge=c", "https://evil.example/oauth/authorize?client_id=a", "/oauth/authorize", "/oauth/authorize?client_id=a", "/oauth/authorizeX?client_id=a&redirect_uri=b&code_challenge=c", "/oauth/authorize?client_id=a&redirect_uri=b&code_challenge=c&evil=1", "/oauth/authorize?client_id=a&client_id=b&redirect_uri=b&code_challenge=c", "/oauth/authorize?client_id=a&redirect_uri=b&code_challenge=c#x", "/oauth/authorize?client_id=a&redirect_uri=b&code_challenge=c\\evil", "/oauth/../admin?client_id=a", "/oauth/authorize/decision?client_id=a&redirect_uri=b&code_challenge=c"]) expect(isOauthAuthorizeReturn(bad as never), String(bad)).toBe(false);
  });
  it("Login.tsx usa navegación completa solo para esa lista blanca", () => {
    const src = read("client/src/pages/Login.tsx");
    expect(src).toContain("isOauthAuthorizeReturn(to)");
    expect(src).toMatch(/window\.location\.assign\(to\)/);
  });
});

describe("2. autenticación de las rutas de agentes", () => {
  it("la vía cookie y el consentimiento usan el contexto compartido (LOCAL_AUTH / sin soporte), no createContext a pelo", () => {
    expect(read("server/studioAgentRoute.ts")).toContain("createAgentAuthContext");
    expect(read("server/studioAgentRoute.ts")).not.toMatch(/m\.createContext\(/);
    expect(read("server/mcpOauthSession.ts")).toContain("createAgentAuthContext");
    expect(read("server/mcpOauthSession.ts")).not.toMatch(/\bcreateContext\b/);
  });
});

describe("pantalla «Conexiones de IA»: contrato de código", () => {
  const page = read("client/src/pages/admin/studio/McpConnectionsPage.tsx");
  it("usa los procedimientos reales y textos con tx() con alemán", async () => {
    for (const p of ["settings", "setEnabled", "setAdminTools", "myConnections", "connections", "revoke", "revokeMine", "revokeAll", "auditList"]) expect(page, p).toContain(`mcpConnections.${p}`);
    const { STUDIO_DE } = await import("../shared/i18n/studioLabels");
    expect(STUDIO_DE["Conexiones de IA"]).toBe("KI-Verbindungen");
    expect(page).toContain("tx(");
  });
  it("encender y revocar piden confirmación; apagar es inmediato; todo APAGADO por defecto (el estado viene del servidor)", () => {
    expect(page).toContain("AlertDialog");
    // ninguna mutación de revocar o de encender se lanza fuera del diálogo de confirmación
    expect(page).not.toMatch(/revoke\.mutate\((?![^)]*c\.id)/);
    const outside = page.split("const runConfirmed")[0] + page.split("const runConfirmed")[1].split("\n  };\n")[1];
    expect(outside).not.toMatch(/revoke(Mine|All)?\.mutate\(/);
    expect(outside).not.toMatch(/setEnabled\.mutate\(\{ enabled: true \}\)/);
    expect(outside).not.toMatch(/setAdminTools\.mutate\(\{ enabled: true \}\)/);
    expect(page).toContain("setEnabled.mutate({ enabled: false })");
    expect(page).toContain("s.globalDisabled");
    expect(page).toContain("MCP_OAUTH_DISABLED");
  });
  it("no muestra ni pide tokens, hashes ni secretos; sin colores fijos", () => {
    expect(page).not.toMatch(/tokenHash|codeHash|accessToken|refreshToken|client_secret|authorization:/i);
    expect(page).not.toMatch(/\b(?:bg|text|border)-(?:red|amber|yellow|green|blue|orange)-\d{2,3}\b/);
  });
  it("entrega: ruta en App.tsx, enlace desde Studio y SIN entrada en adminNav (protegido)", () => {
    expect(read("client/src/App.tsx")).toContain('path="/admin/studio-conexiones-ia"');
    expect(read("client/src/pages/admin/studio/StudioPage.tsx")).toContain('href="/admin/studio-conexiones-ia"');
    expect(read("shared/adminNav.ts")).not.toContain("studio-conexiones-ia");
    expect(page).toContain("cms-editor");
    expect(page).toContain("studioRouteAccess");
  });
});
