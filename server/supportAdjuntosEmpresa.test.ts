/** Adjuntos desde el panel de la empresa: solo lo público y solo lo propio; aislamiento entre dos empresas. */
import { describe, it, expect } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticate, hashToken, type ServiceToken } from "./controlPlane/auth";
import { createCustomerAttachmentsRouter } from "./support/customerAttachments";
import { createCustomerTicketsRouter } from "./support/customerTickets";
import { createTicketAttachmentsRouter } from "./controlPlane/ticketAttachments";
import { createTicketsRouter } from "./controlPlane/tickets";
import { MemoryTicketStore, TicketService } from "./_core/support/tickets";
import { AttachmentService, MemoryAttachmentStore } from "./_core/support/attachments";

const CORE = "core-token-aaaaaaaaaaaaaaaaaaaaaaaaaa";
const TEAM = "team-token-cccccccccccccccccccccccccc";
const tokens: ServiceToken[] = [
  { id: "core", sha256: hashToken(CORE), scopes: ["commerce:purchase"] },
  { id: "sara", sha256: hashToken(TEAM), scopes: ["tickets:read", "tickets:write"] },
];
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const b64 = (b: Buffer) => b.toString("base64");

async function boot() {
  let now = 10_000;
  const svc = new TicketService(new MemoryTicketStore(), async (t) => ["acme", "beta"].includes(t), () => ++now);
  const files = new AttachmentService(new MemoryAttachmentStore(), () => ++now);
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  app.use(authenticate(tokens));
  app.use("/cp/v1/tickets", createTicketAttachmentsRouter(svc, files));
  app.use("/cp/v1/tickets", createTicketsRouter(svc));
  app.use("/cp/v1/commerce", createCustomerAttachmentsRouter(svc, files));
  app.use("/cp/v1/commerce", createCustomerTicketsRouter(svc, { attachments: files }));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1`;
  const call = async (m: string, p: string, body?: unknown, tok = CORE) => {
    const r = await fetch(base + p, { method: m, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get("content-type") ?? "";
    return { status: r.status, body: ct.includes("json") ? ((await r.json()) as any) : Buffer.from(await r.arrayBuffer()) };
  };
  return { svc, call, close: () => server.close() };
}
const U = "lucia@acme.example";

describe("adjuntos de la empresa", () => {
  it("la empresa sube y envía con su mensaje; el equipo lo ve; lo interno del equipo no lo ve la empresa", async () => {
    const { svc, call, close } = await boot();
    const t = (await call("POST", "/commerce/tenants/acme/tickets", { title: "No carga", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const up = await call("POST", `/commerce/tenants/acme/tickets/${t.id}/attachments`, { requestedBy: U, filename: "pantalla.png", contentBase64: b64(PNG) });
    expect(up.status).toBe(201);
    // pendiente: ni la empresa ni el equipo lo ven aún
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments`)).body.attachments).toHaveLength(0);
    expect((await call("POST", `/commerce/tenants/acme/tickets/${t.id}/comments`, { text: "Adjunto captura", requestedBy: U, attachmentIds: [up.body.attachment.id] })).status).toBe(201);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments`)).body.attachments).toHaveLength(1);
    expect((await call("GET", `/tickets/${t.id}/attachments`, undefined, TEAM)).body.attachments[0]).toMatchObject({ fileName: "pantalla.png", internal: false });
    // el equipo adjunta algo en una nota interna: la empresa no lo ve ni puede descargarlo
    const tUp = await call("POST", `/tickets/${t.id}/attachments`, { filename: "interno.pdf", contentBase64: b64(Buffer.from("%PDF-1.4\nx")) }, TEAM);
    await call("POST", `/tickets/${t.id}/comments`, { text: "nota", internal: true, attachmentIds: [tUp.body.attachment.id] }, TEAM);
    const list = (await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments`)).body.attachments;
    expect(list.map((a: any) => a.fileName)).toEqual(["pantalla.png"]);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${tUp.body.attachment.id}`)).status).toBe(404);
    // adjunto público del equipo: la empresa sí lo descarga
    const pUp = await call("POST", `/tickets/${t.id}/attachments`, { filename: "guia.pdf", contentBase64: b64(Buffer.from("%PDF-1.4\ny")) }, TEAM);
    await call("POST", `/tickets/${t.id}/comments`, { text: "Guía", attachmentIds: [pUp.body.attachment.id] }, TEAM);
    const dl = await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${pUp.body.attachment.id}`);
    expect(dl.status).toBe(200);
    expect((dl.body as Buffer).toString()).toContain("%PDF-");
    expect((await svc.get(t.id)).events.filter((e) => e.comment === "nota")[0].internal).toBe(true);
    close();
  });
  it("aislamiento: otra empresa no lista, descarga ni sube a un ticket ajeno, ni adjunta lo pendiente de otro", async () => {
    const { call, close } = await boot();
    const a = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Ticket de acme", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const b = (await call("POST", "/commerce/tenants/beta/tickets", { title: "Ticket de beta", description: "Detalle suficiente aquí", requestedBy: "pablo@beta.example" })).body.ticket;
    const up = (await call("POST", `/commerce/tenants/acme/tickets/${a.id}/attachments`, { requestedBy: U, filename: "x.png", contentBase64: b64(PNG) })).body.attachment.id;
    await call("POST", `/commerce/tenants/acme/tickets/${a.id}/comments`, { text: "con archivo", requestedBy: U, attachmentIds: [up] });
    // beta intenta con el ticket de acme
    expect((await call("GET", `/commerce/tenants/beta/tickets/${a.id}/attachments`)).status).toBe(404);
    expect((await call("GET", `/commerce/tenants/beta/tickets/${a.id}/attachments/${up}`)).status).toBe(404);
    expect((await call("POST", `/commerce/tenants/beta/tickets/${a.id}/attachments`, { requestedBy: "pablo@beta.example", filename: "x.png", contentBase64: b64(PNG) })).status).toBe(404);
    // beta con su propio ticket pero el id de un adjunto de acme
    expect((await call("GET", `/commerce/tenants/beta/tickets/${b.id}/attachments/${up}`)).status).toBe(404);
    // el adjunto pendiente de otra persona de la misma empresa no se puede usar
    const mine = (await call("POST", `/commerce/tenants/acme/tickets/${a.id}/attachments`, { requestedBy: U, filename: "y.png", contentBase64: b64(PNG) })).body.attachment.id;
    expect((await call("POST", `/commerce/tenants/acme/tickets/${a.id}/comments`, { text: "robo", requestedBy: "otra@acme.example", attachmentIds: [mine] })).status).toBe(404);
    // sin el token del Core, nada
    expect((await call("GET", `/commerce/tenants/acme/tickets/${a.id}/attachments`, undefined, TEAM)).status).toBe(403);
    close();
  });
  it("tipos no admitidos y tickets resueltos", async () => {
    const { svc, call, close } = await boot();
    const t = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Ticket de acme", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    expect((await call("POST", `/commerce/tenants/acme/tickets/${t.id}/attachments`, { requestedBy: U, filename: "a.png", contentBase64: b64(Buffer.from("<script>alert(1)</script>")) })).status).toBe(415);
    await svc.setStatus(t.id, "resolved", "operator:sara");
    expect((await call("POST", `/commerce/tenants/acme/tickets/${t.id}/attachments`, { requestedBy: U, filename: "a.png", contentBase64: b64(PNG) })).status).toBe(409);
    close();
  });
});
