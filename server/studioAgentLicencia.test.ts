/** ES-049: la licencia (cms-editor) y el modo solo lectura se aplican igual por tRPC y por el endpoint MCP; la ruta MCP lleva tope por IP. */
import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { CapabilityAccess } from "./_core/capabilities/access";
import { capabilityForProcedure, capabilityRouteGuard } from "./_core/capabilities/routeGuard";
import { ModuleRegistry } from "./_core/modules/registry";
import { ModuleAccess, MemoryEntitlementStore } from "./_core/modules/entitlements";
import { moduleRouteGuard } from "./_core/modules/routeGuard";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { runWithTenant } from "./_core/tenant";
import { MCP_PATH, createStudioAgentRouter, licenseGate } from "./studioAgentRoute";

const NOW = Date.UTC(2026, 9, 16, 10);
type Status = "active" | "read_only" | "none";

async function accessWith(status: Status) {
  const store = new MemoryCapabilityStore();
  if (status !== "none") await store.apply("default", [{ capabilityId: "cms-editor", siteId: "", status, validUntil: null, source: "trial:1" }], { actor: "t", reason: null, now: NOW });
  return new CapabilityAccess(store, { enforce: true, now: () => NOW });
}

const servers: http.Server[] = [];
async function listen(app: express.Express) {
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as AddressInfo).port;
}
afterEach(async () => {
  delete process.env.TENANT_MODE;
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => { s.closeAllConnections(); s.close(() => r()); })));
});

describe("tRPC: studioAgent.* lleva la misma licencia que cms.*", () => {
  it("el mapa lo asigna a cms-editor", () => {
    for (const p of ["studioAgent.tools", "studioAgent.read", "studioAgent.write"]) expect(capabilityForProcedure(p)).toBe(capabilityForProcedure("cms.pageEditor"));
    expect(capabilityForProcedure("studioAgent.write")).toBe("cms-editor");
  });
  async function trpc(status: Status) {
    const app = express();
    const access = await accessWith(status);
    app.use("/api/trpc", capabilityRouteGuard(() => access));
    app.use("/api/trpc", (_q, r) => void r.json({ ok: true }));
    const port = await listen(app);
    return (method: string, path: string) => new Promise<number>((resolve) => {
      const q = http.request({ host: "127.0.0.1", port, path, method }, (r) => { r.resume(); r.on("end", () => resolve(r.statusCode ?? 0)); });
      q.end();
    });
  }
  it("activa: lee y escribe", async () => {
    const c = await trpc("active");
    expect([await c("GET", "/api/trpc/studioAgent.read"), await c("POST", "/api/trpc/studioAgent.write"), await c("GET", "/api/trpc/studioAgent.tools")]).toEqual([200, 200, 200]);
  });
  it("solo lectura: consultas sí, escritura 403", async () => {
    const c = await trpc("read_only");
    expect([await c("GET", "/api/trpc/studioAgent.read"), await c("GET", "/api/trpc/studioAgent.tools"), await c("POST", "/api/trpc/studioAgent.write")]).toEqual([200, 200, 403]);
  });
  it("sin licencia: todo 403", async () => {
    const c = await trpc("none");
    expect([await c("GET", "/api/trpc/studioAgent.read"), await c("POST", "/api/trpc/studioAgent.write")]).toEqual([403, 403]);
  });
});

/** Servidor MCP con los guardianes REALES y un cliente tRPC falso que registra lo que llega a ejecutarse. */
async function mcp(opts: { status?: Status; moduleDenied?: boolean; ipLimit?: number; user?: boolean } = {}) {
  const calls: string[] = [];
  const access = await accessWith(opts.status ?? "active");
  const reg = new ModuleRegistry("1.0.0");
  BUILTIN_MODULES.forEach((m) => reg.register(m));
  const modules = new ModuleAccess(reg, new MemoryEntitlementStore());
  const app = express();
  app.use(express.json());
  app.use((_q, _r, next) => runWithTenant("default", () => next()));
  app.use(createStudioAgentRouter({
    ipLimit: opts.ipLimit ?? 1000,
    context: async () => ({ user: opts.user === false ? null : { id: 1 } }),
    caller: async () => ({ studioAgent: {
      tools: async () => { calls.push("tools"); return { herramientas: [{ name: "listar_paginas", description: "x", kind: "read", available: true, inputSchema: { type: "object" } }] }; },
      read: async (i) => { calls.push(`read:${i.name}`); return { ok: true, resultado: { paginas: [] } }; },
      write: async (i) => { calls.push(`write:${i.name}`); return { ok: true, resultado: { rev: "r2" } }; },
    } }),
    guards: async () => [
      // Con `moduleDenied` el espacio de nombres se licencia con un módulo que la empresa no tiene (mismo guardián que /api/trpc)
      moduleRouteGuard(() => modules, opts.moduleDenied ? { studioAgent: "hotel" } : {}),
      capabilityRouteGuard(() => access),
    ],
  }));
  const port = await listen(app);
  const post = async (body: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${MCP_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: r.status === 202 ? null : await r.json().catch(() => null) as any };
  };
  const callTool = async (name: string, args: object = {}) => {
    const r = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return { status: r.status, res: r.json?.result ? JSON.parse(r.json.result.content[0].text) : r.json, isError: r.json?.result?.isError };
  };
  return { calls, post, callTool, port };
}

describe("MCP: la licencia se aplica como en /api/trpc", () => {
  it("con licencia activa lee y escribe", async () => {
    const m = await mcp();
    expect((await m.callTool("listar_paginas")).res.ok).toBe(true);
    expect((await m.callTool("modificar_bloque", { slug: "inicio", rev: "r", id: "a", cambios: {} })).res.ok).toBe(true);
    expect(m.calls).toEqual(["read:listar_paginas", "write:modificar_bloque"]);
  });
  it("solo lectura: se puede leer; editar y publicar se deniegan sin llegar a ejecutarse", async () => {
    const m = await mcp({ status: "read_only" });
    expect((await m.callTool("listar_paginas")).res.ok).toBe(true);
    for (const t of ["modificar_bloque", "aplicar_lote", "publicar", "restaurar_version", "deshacer"]) {
      const r = await m.callTool(t, { slug: "inicio", rev: "r" });
      expect(r.isError).toBe(true);
      expect(r.res.error.codigo).toBe("SOLO_LECTURA");
    }
    expect(m.calls).toEqual(["read:listar_paginas"]);
    expect((await m.post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).status).toBe(200);
  });
  it("sin licencia (CMS Editor no contratado): ni lista ni lee ni escribe", async () => {
    const m = await mcp({ status: "none" });
    const list = await m.post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(list.status).toBe(403);
    expect(list.json.error.code).toBe(-32003);
    expect((await m.callTool("listar_paginas")).res.error.codigo).toBe("SIN_LICENCIA");
    expect((await m.callTool("publicar", { slug: "inicio", rev: "r" })).res.error.codigo).toBe("SIN_LICENCIA");
    expect(m.calls).toEqual([]);
  });
  it("módulo desactivado: se deniega con el guardián de módulos", async () => {
    process.env.TENANT_MODE = "multi";
    const m = await mcp({ moduleDenied: true });
    const r = await m.callTool("listar_paginas");
    expect(r.res.error.codigo).toBe("SIN_LICENCIA");
    expect(r.res.error.mensaje).toContain("Módulo no disponible");
    expect((await m.callTool("modificar_bloque", { slug: "inicio", rev: "r", id: "a", cambios: {} })).res.ok).toBe(false);
    expect(m.calls).toEqual([]);
  });
  it("sin sesión: 401", async () => {
    const m = await mcp({ user: false });
    expect((await m.post({ jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(401);
  });
  it("licenseGate: el guardián que falla cierra (503, no verificable)", async () => {
    const boom = (async () => { throw new Error("x"); }) as never;
    const g = await licenseGate("write", [boom]);
    expect(g).toMatchObject({ ok: false, codigo: "LICENCIA_NO_VERIFICABLE" });
  });
});

describe("MCP: tope por IP", () => {
  it("la ruta MCP devuelve 429 al superar el límite por minuto", async () => {
    const m = await mcp({ ipLimit: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await m.post({ jsonrpc: "2.0", id: i, method: "ping" })).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
  });
});
