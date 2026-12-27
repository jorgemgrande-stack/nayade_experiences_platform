/** Control por empresa de los adjuntos: denegación por defecto, aislamiento entre dos empresas sintéticas y revocación inmediata. */
import { describe, it, expect } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticate, hashToken, type ServiceToken } from "./controlPlane/auth";
import { createCustomerAttachmentsRouter } from "./support/customerAttachments";
import { createCustomerTicketsRouter } from "./support/customerTickets";
import { createTicketAttachmentsRouter } from "./controlPlane/ticketAttachments";
import { createAttachmentAccessRouter } from "./controlPlane/attachmentAccessRouter";
import { createTicketsRouter } from "./controlPlane/tickets";
import { MemoryTicketStore, TicketService } from "./_core/support/tickets";
import { AttachmentService, MemoryAttachmentStore } from "./_core/support/attachments";
import { AttachmentAccess, ATTACHMENT_TENANTS_KEY } from "./_core/support/attachmentAccess";
import { MemorySettingsStore, type SettingsStore } from "./crm/leadNotices";

const CORE = "core-token-aaaaaaaaaaaaaaaaaaaaaaaaaa";
const TEAM = "team-token-cccccccccccccccccccccccccc";
const BOSS = "boss-token-dddddddddddddddddddddddddd";
const tokens: ServiceToken[] = [
  { id: "core", sha256: hashToken(CORE), scopes: ["commerce:purchase"] },
  { id: "sara", sha256: hashToken(TEAM), scopes: ["tickets:read", "tickets:write"] },
  { id: "jefe", sha256: hashToken(BOSS), scopes: ["tickets:read", "tickets:write", "tickets:restricted"] },
];
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const b64 = (b: Buffer) => b.toString("base64");
const U = "persona@ficticia.example";

async function boot(settings: SettingsStore = new MemorySettingsStore()) {
  let now = 10_000;
  const svc = new TicketService(new MemoryTicketStore(), async (t) => ["acme", "beta"].includes(t), () => ++now);
  const files = new AttachmentService(new MemoryAttachmentStore(), { now: () => ++now, initialScan: "skipped" });
  const access = new AttachmentAccess({ settings, now: () => ++now });
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  app.use(authenticate(tokens));
  app.use("/cp/v1/tickets", createTicketAttachmentsRouter(svc, files, { access }));
  app.use("/cp/v1/tickets", createTicketsRouter(svc));
  app.use("/cp/v1", createAttachmentAccessRouter(access, async (t) => ["acme", "beta"].includes(t)));
  app.use("/cp/v1/commerce", createCustomerAttachmentsRouter(svc, files, { access }));
  app.use("/cp/v1/commerce", createCustomerTicketsRouter(svc, { attachments: files, attachmentAccess: access }));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1`;
  const call = async (m: string, p: string, body?: unknown, tok = CORE) => {
    const r = await fetch(base + p, { method: m, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get("content-type") ?? "";
    return { status: r.status, body: ct.includes("json") ? ((await r.json()) as any) : Buffer.from(await r.arrayBuffer()) };
  };
  const version = async () => (await call("GET", "/support/attachments/access", undefined, TEAM)).body.version as number;
  const toggle = async (tenantId: string, enabled: boolean, tok = BOSS) => call("PUT", "/support/attachments/access", { tenantId, enabled, reason: "Prueba con datos ficticios", expectedVersion: await version() }, tok);
  const ticketOf = async (t: string) => (await call("POST", `/commerce/tenants/${t}/tickets`, { title: "Consulta ficticia", description: "Texto ficticio suficiente", requestedBy: U })).body.ticket;
  const upload = (t: string, id: number) => call("POST", `/commerce/tenants/${t}/tickets/${id}/attachments`, { requestedBy: U, filename: "ficticio.png", contentBase64: b64(PNG) });
  return { svc, call, toggle, ticketOf, upload, close: () => server.close() };
}

describe("control por empresa de los adjuntos", () => {
  it("deniega por defecto: ninguna empresa sube, lista, descarga ni adjunta mientras no esté en la lista", async () => {
    const { call, ticketOf, upload, close } = await boot();
    const t = await ticketOf("acme");
    for (const r of [await upload("acme", t.id), await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments`), await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/1`)]) {
      expect(r.status).toBe(403);
      expect(r.body.error).toBe("not_enabled");
    }
    expect((await call("POST", `/commerce/tenants/acme/tickets/${t.id}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [1] })).status).toBe(403);
    // el equipo tampoco: subida, descarga, rescaneo y mensaje con adjuntos por la vía del CRM
    expect((await call("POST", `/tickets/${t.id}/attachments`, { filename: "x.png", contentBase64: b64(PNG) }, TEAM)).status).toBe(403);
    expect((await call("GET", `/tickets/${t.id}/attachments/1`, undefined, TEAM)).status).toBe(403);
    expect((await call("POST", `/tickets/${t.id}/attachments/1/rescan`, {}, TEAM)).status).toBe(403);
    expect((await call("POST", `/tickets/${t.id}/comments`, { text: "Con archivo", attachmentIds: [1] }, TEAM)).status).toBe(403);
    // los mensajes sin adjuntos siguen funcionando
    expect((await call("POST", `/commerce/tenants/acme/tickets/${t.id}/comments`, { text: "Solo texto", requestedBy: U })).status).toBe(201);
    close();
  });

  it("solo la empresa dada de alta usa adjuntos; la otra sigue denegada y no ve nada ajeno", async () => {
    const { call, toggle, ticketOf, upload, close } = await boot();
    expect((await toggle("acme", true)).status).toBe(200);
    const ta = await ticketOf("acme");
    const tb = await ticketOf("beta");
    const up = await upload("acme", ta.id);
    expect(up.status).toBe(201);
    expect((await call("POST", `/commerce/tenants/acme/tickets/${ta.id}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [up.body.attachment.id] })).status).toBe(201);
    expect((await upload("beta", tb.id)).status).toBe(403);
    expect((await call("GET", `/commerce/tenants/beta/tickets/${tb.id}/attachments`)).status).toBe(403);
    // beta no alcanza el documento de acme ni por su ticket ni por el de acme
    expect((await call("GET", `/commerce/tenants/beta/tickets/${ta.id}/attachments/${up.body.attachment.id}`)).status).toBe(403);
    expect((await call("POST", `/tickets/${tb.id}/attachments`, { filename: "x.png", contentBase64: b64(PNG) }, TEAM)).status).toBe(403);
    expect((await call("GET", `/tickets/${ta.id}/attachments/${up.body.attachment.id}`, undefined, TEAM)).status).toBe(200);
    close();
  });

  it("la baja es inmediata: corta subida y descarga de esa empresa, conserva el archivo y permite retirarlo; el alta lo devuelve", async () => {
    const { call, toggle, ticketOf, upload, close } = await boot();
    await toggle("acme", true);
    const t = await ticketOf("acme");
    const up = await upload("acme", t.id);
    const aid = up.body.attachment.id as number;
    await call("POST", `/commerce/tenants/acme/tickets/${t.id}/comments`, { text: "Con archivo", requestedBy: U, attachmentIds: [aid] });
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${aid}`)).status).toBe(200);
    expect((await toggle("acme", false)).status).toBe(200);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${aid}`)).status).toBe(403);
    expect((await upload("acme", t.id)).status).toBe(403);
    expect((await call("GET", `/tickets/${t.id}/attachments/${aid}`, undefined, TEAM)).status).toBe(403);
    // revocar no deja datos inaccesibles para su retirada
    const w = await call("POST", `/tickets/${t.id}/attachments/${aid}/withdraw`, { reason: "Retirada por revocación" }, TEAM);
    expect(w.status).toBe(200);
    expect((await toggle("acme", true)).status).toBe(200);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${aid}`)).status).toBe(410);
    close();
  });

  it("el control solo lo cambia quien tiene el permiso restringido; con motivo, empresa existente y versión al día", async () => {
    const { call, ticketOf, close } = await boot();
    await ticketOf("acme");
    const body = { tenantId: "acme", enabled: true, reason: "Piloto interno con datos ficticios", expectedVersion: 0 };
    expect((await call("PUT", "/support/attachments/access", body, TEAM)).status).toBe(403);
    expect((await call("PUT", "/support/attachments/access", body, CORE)).status).toBe(403);
    expect((await call("GET", "/support/attachments/access", undefined, CORE)).status).toBe(403);
    expect((await call("PUT", "/support/attachments/access", { ...body, reason: "corto" }, BOSS)).status).toBe(400);
    expect((await call("PUT", "/support/attachments/access", { ...body, tenantId: "nadie" }, BOSS)).status).toBe(404);
    expect((await call("PUT", "/support/attachments/access", { ...body, extra: 1 }, BOSS)).status).toBe(400);
    expect((await call("PUT", "/support/attachments/access", body, BOSS)).status).toBe(200);
    expect((await call("PUT", "/support/attachments/access", body, BOSS)).status).toBe(409); // versión desfasada
    const st = (await call("GET", "/support/attachments/access", undefined, TEAM)).body;
    expect(st.tenants).toEqual([expect.objectContaining({ tenantId: "acme", enabledBy: "crm:jefe" })]);
    close();
  });

  it("falla cerrado: valor ilegible o almacén caído equivalen a «no»", async () => {
    const mem = new MemorySettingsStore();
    await mem.save(ATTACHMENT_TENANTS_KEY, [{ tenantId: "acme" }], 0, "x", null, 1); // entrada incompleta
    const a = new AttachmentAccess({ settings: mem });
    expect(await a.allowed("acme")).toBe(false);
    const broken: SettingsStore = { ...mem, get: async () => { throw new Error("caído"); } } as unknown as SettingsStore;
    expect(await new AttachmentAccess({ settings: broken }).allowed("acme")).toBe(false);
    expect(await new AttachmentAccess({ settings: new MemorySettingsStore() }).allowed("acme")).toBe(false);
  });

  it("tope de empresas simultáneas", async () => {
    const a = new AttachmentAccess({ settings: new MemorySettingsStore() });
    let v = 0;
    for (let i = 0; i < 10; i++) v = (await a.set({ tenantId: `empresa-${i}`, enabled: true, reason: "Prueba ficticia larga" }, v, "t")).version;
    await expect(a.set({ tenantId: "empresa-10", enabled: true, reason: "Prueba ficticia larga" }, v, "t")).rejects.toMatchObject({ code: "limit" });
  });
});
