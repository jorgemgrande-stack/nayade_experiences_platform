/** Fase 2: asignación a personas y equipos (validada), «Mis tickets» con sus equipos y plazos por turno. */
import { describe, it, expect } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticate, hashToken, type ServiceToken } from "./controlPlane/auth";
import { createTicketsRouter } from "./controlPlane/tickets";
import { MemoryTicketStore, TicketService } from "./_core/support/tickets";
import { SupportDirectory } from "./_core/support/directory";
import { MemorySettingsStore } from "./crm/leadNotices";

const TEAM = "team-token-cccccccccccccccccccccccccc";
const tokens: ServiceToken[] = [{ id: "jorge", sha256: hashToken(TEAM), scopes: ["tickets:read", "tickets:write", "operators:write"] }];
const READER = "read-token-dddddddddddddddddddddddddd";
const tokens2: ServiceToken[] = [...tokens, { id: "lector", sha256: hashToken(READER), scopes: ["tickets:read", "tickets:write"] }];

async function boot() {
  let now = 1000;
  const svc = new TicketService(new MemoryTicketStore(), async () => true, () => ++now);
  const directory = new SupportDirectory({ settings: new MemorySettingsStore(), agents: async () => [{ id: "sara", name: "Sara" }, { id: "ana", name: "Ana" }] });
  const app = express();
  app.use(express.json());
  app.use(authenticate(tokens2));
  app.use("/cp/v1/tickets", createTicketsRouter(svc, { directory }));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1/tickets`;
  const call = async (m: string, p: string, body?: unknown, tok = TEAM) => {
    const r = await fetch(base + p, { method: m, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { svc, call, close: () => server.close() };
}

describe("responsables: personas y equipos", () => {
  it("solo se asigna a una persona activa o a un equipo existente; los equipos validan a sus miembros y versionan", async () => {
    const { svc, call, close } = await boot();
    const t = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: null }, "customer:acme/x@example.com");
    expect((await call("POST", `/${t.id}/assign`, { assignee: "marta" })).status).toBe(400);
    expect((await call("POST", `/${t.id}/assign`, { assignee: "team:soporte" })).status).toBe(400); // aún no existe
    expect((await call("PUT", "/assignees/teams", { teams: [{ id: "soporte", name: "Soporte", members: ["fantasma"] }], expectedVersion: 0 })).status).toBe(400);
    const saved = await call("PUT", "/assignees/teams", { teams: [{ id: "soporte", name: "Soporte", members: ["sara"] }], expectedVersion: 0 });
    expect(saved.status).toBe(200);
    expect((await call("PUT", "/assignees/teams", { teams: [], expectedVersion: 0 })).status).toBe(409); // versión vieja
    expect((await call("POST", `/${t.id}/assign`, { assignee: "team:soporte" })).status).toBe(200);
    expect((await call("POST", `/${t.id}/assign`, { assignee: "operator:sara" })).status).toBe(200);
    expect((await call("POST", `/${t.id}/assign`, { assignee: null })).status).toBe(200);
    const dir = await call("GET", "/assignees/directory");
    expect(dir.body.agents.map((a: any) => a.value)).toEqual(["operator:sara", "operator:ana"]);
    expect(dir.body.teamDetails[0]).toMatchObject({ id: "soporte", members: ["sara"] });
    close();
  });
  it("editar equipos exige operators:write; consultar, solo tickets:read", async () => {
    const { call, close } = await boot();
    expect((await call("PUT", "/assignees/teams", { teams: [], expectedVersion: 0 }, READER)).status).toBe(403);
    expect((await call("GET", "/assignees/directory", undefined, READER)).status).toBe(200);
    close();
  });
  it("«Mis tickets» incluye los de sus equipos (assigneeIn) y respeta «activos»", async () => {
    const { svc, call, close } = await boot();
    await call("PUT", "/assignees/teams", { teams: [{ id: "soporte", name: "Soporte", members: ["sara"] }], expectedVersion: 0 });
    const mk = async (n: string) => (await svc.create({ tenantId: "acme", title: n, description: "x", requester: null }, "customer:acme/x@example.com")).id;
    const [a, b, c, d] = [await mk("a"), await mk("b"), await mk("c"), await mk("d")];
    await call("POST", `/${a}/assign`, { assignee: "operator:sara" });
    await call("POST", `/${b}/assign`, { assignee: "team:soporte" });
    await call("POST", `/${c}/assign`, { assignee: "operator:ana" });
    await call("POST", `/${d}/assign`, { assignee: "team:soporte" });
    await svc.setStatus(d, "closed", "operator:x");
    const r = await call("GET", `/?assigneeIn=${encodeURIComponent("operator:sara,team:soporte")}&active=1`);
    expect(r.body.tickets.map((t: any) => t.id).sort()).toEqual([a, b].sort());
    expect(r.body.total).toBe(2);
    close();
  });
});
