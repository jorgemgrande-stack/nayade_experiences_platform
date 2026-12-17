/** Fase 3: respuestas guardadas (variables validadas, versión) y «Responder y resolver» (un solo aviso, sin respuestas sueltas). */
import { describe, it, expect } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticate, hashToken, type ServiceToken } from "./controlPlane/auth";
import { createTicketRepliesRouter } from "./controlPlane/ticketReplies";
import { MemoryTicketStore, TicketService } from "./_core/support/tickets";
import { CannedReplyStore, renderReply, unknownVariables } from "./_core/support/cannedReplies";
import { MemorySettingsStore } from "./crm/leadNotices";

const W = "write-token-cccccccccccccccccccccccccc";
const R = "read-token-dddddddddddddddddddddddddddd";
const tokens: ServiceToken[] = [
  { id: "sara", sha256: hashToken(W), scopes: ["tickets:read", "tickets:write"] },
  { id: "lector", sha256: hashToken(R), scopes: ["tickets:read"] },
];
const CUST = "customer:acme/lucia@example.com";

async function boot() {
  let now = 1000;
  const told: Array<{ id: number; kind: string }> = [];
  const svc = new TicketService(new MemoryTicketStore(), async () => true, () => ++now, async (t, kind) => void told.push({ id: t.id, kind }));
  const store = new CannedReplyStore({ settings: new MemorySettingsStore() });
  const app = express();
  app.use(express.json());
  app.use(authenticate(tokens));
  app.use("/cp/v1/tickets", createTicketRepliesRouter(svc, store));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1/tickets`;
  const call = async (m: string, p: string, body?: unknown, tok = W) => {
    const r = await fetch(base + p, { method: m, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { svc, told, call, close: () => server.close() };
}

describe("respuestas guardadas", () => {
  it("variables: se sustituyen las conocidas y lo que falta queda marcado para completarlo a mano", () => {
    expect(unknownVariables("Hola {{solicitante}}, {{ticket}} {{inventada}}")).toEqual(["inventada"]);
    const r = renderReply("Ticket {{ticket}} de {{ empresa }}. Un saludo, {{agente}}.", { ticket: "T-7", empresa: "Acme", agente: null });
    expect(r.text).toBe("Ticket T-7 de Acme. Un saludo, {{agente}}.");
    expect(r.missing).toEqual(["agente"]);
  });
  it("se guardan con versión; variables desconocidas, ids repetidos y versión vieja se rechazan; leer no basta para escribir", async () => {
    const { call, close } = await boot();
    const ok = [{ id: "recibido", title: "Recibido", body: "Hola, hemos recibido {{ticket}} y lo estamos revisando." }];
    expect((await call("PUT", "/replies", { replies: ok, expectedVersion: 0 }, R)).status).toBe(403);
    expect((await call("PUT", "/replies", { replies: [{ ...ok[0], body: "Hola {{cliente_inventado}}" }], expectedVersion: 0 })).status).toBe(400);
    expect((await call("PUT", "/replies", { replies: [ok[0], ok[0]], expectedVersion: 0 })).status).toBe(400);
    expect((await call("PUT", "/replies", { replies: ok, expectedVersion: 0 })).status).toBe(200);
    expect((await call("PUT", "/replies", { replies: [], expectedVersion: 0 })).status).toBe(409);
    const got = await call("GET", "/replies", undefined, R);
    expect(got.body.replies).toHaveLength(1);
    expect(got.body.variables.map((v: any) => v.name)).toContain("solicitante");
    close();
  });
});

describe("responder y resolver", () => {
  it("respuesta pública + resuelto con UN solo aviso (el de resolución), sin el de respuesta", async () => {
    const { svc, told, call, close } = await boot();
    const t = await svc.create({ tenantId: "acme", title: "No carga", description: "x", requester: "lucia@example.com" }, CUST);
    const r = await call("POST", `/${t.id}/reply-resolve`, { text: "Ya está solucionado." });
    expect(r.status).toBe(201);
    expect(r.body.ticket.status).toBe("resolved");
    const ev = (await svc.get(t.id)).events;
    expect(ev.filter((e) => e.kind === "comment" && !e.internal && e.comment === "Ya está solucionado.")).toHaveLength(1);
    expect(told.filter((x) => x.id === t.id).map((x) => x.kind)).toEqual(["received", "resolved"]);
    close();
  });
  it("si no se puede resolver (cerrado) no queda una respuesta suelta; si ya estaba resuelto, es una respuesta normal", async () => {
    const { svc, told, call, close } = await boot();
    const a = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: "lucia@example.com" }, CUST);
    await svc.setStatus(a.id, "closed", "operator:sara");
    expect((await call("POST", `/${a.id}/reply-resolve`, { text: "tarde" })).status).toBe(409);
    expect((await svc.get(a.id)).events.some((e) => e.comment === "tarde")).toBe(false);
    const b = await svc.create({ tenantId: "acme", title: "b", description: "x", requester: "lucia@example.com" }, CUST);
    await svc.setStatus(b.id, "resolved", "operator:sara");
    expect((await call("POST", `/${b.id}/reply-resolve`, { text: "una aclaración" })).status).toBe(201);
    expect(told.filter((x) => x.id === b.id).map((x) => x.kind)).toEqual(["received", "resolved", "replied"]);
    close();
  });
  it("solo con tickets:write", async () => {
    const { svc, call, close } = await boot();
    const t = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: null }, CUST);
    expect((await call("POST", `/${t.id}/reply-resolve`, { text: "x" }, R)).status).toBe(403);
    close();
  });
});
