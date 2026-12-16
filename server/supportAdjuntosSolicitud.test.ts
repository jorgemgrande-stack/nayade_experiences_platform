/** Solicitud de retirada de un adjunto por la empresa: restricción a la espera, resolución del equipo, aislamiento. */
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
const BOSS = "boss-token-dddddddddddddddddddddddddd";
const tokens: ServiceToken[] = [
  { id: "core", sha256: hashToken(CORE), scopes: ["commerce:purchase"] },
  { id: "sara", sha256: hashToken(TEAM), scopes: ["tickets:read", "tickets:write"] },
  { id: "jefe", sha256: hashToken(BOSS), scopes: ["tickets:read", "tickets:write", "tickets:restricted"] },
];
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const b64 = (b: Buffer) => b.toString("base64");

async function boot(initialScan: "skipped" | "pending" = "skipped") {
  let now = 10_000;
  const svc = new TicketService(new MemoryTicketStore(), async (t) => ["acme", "beta"].includes(t), () => ++now);
  const files = new AttachmentService(new MemoryAttachmentStore(), { now: () => ++now, initialScan });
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
    return { status: r.status, headers: r.headers, body: ct.includes("json") ? ((await r.json()) as any) : Buffer.from(await r.arrayBuffer()) };
  };
  return { svc, call, close: () => server.close() };
}
const U = "lucia@acme.example";

async function setup(call: any) {
  const t = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Documento", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
  const up = await call("POST", `/commerce/tenants/acme/tickets/${t.id}/attachments`, { requestedBy: U, filename: "nomina.png", contentBase64: b64(PNG) });
  await call("POST", `/commerce/tenants/acme/tickets/${t.id}/comments`, { text: "Adjunto", requestedBy: U, attachmentIds: [up.body.attachment.id] });
  return { t, aid: up.body.attachment.id as number };
}

describe("solicitud de retirada por la empresa", () => {
  it("restringe el acceso a la espera, conserva el contenido y el equipo puede abrirlo de forma expresa", async () => {
    const { svc, call, close } = await boot();
    const { t, aid } = await setup(call);
    const base = `/commerce/tenants/acme/tickets/${t.id}/attachments`;
    expect((await call("GET", base)).body.attachments[0].canRequestWithdrawal).toBe(true);
    expect((await call("POST", `${base}/${aid}/withdraw-request`, { requestedBy: U, reason: "no" })).status).toBe(400);
    const r = await call("POST", `${base}/${aid}/withdraw-request`, { requestedBy: U, reason: "Lo envié por error" });
    expect(r.status).toBe(201);
    expect(r.body.attachment.request.state).toBe("pending");
    // a la espera: nadie descarga sin más; una segunda solicitud se rechaza
    expect((await call("GET", `${base}/${aid}`)).status).toBe(423);
    expect((await call("GET", `/tickets/${t.id}/attachments/${aid}`, undefined, TEAM)).status).toBe(423);
    // «ack=1» ya no autoriza nada; el acceso excepcional exige permiso propio y motivo, y deja constancia
    expect((await call("GET", `/tickets/${t.id}/attachments/${aid}?ack=1`, undefined, TEAM)).status).toBe(423);
    expect((await call("GET", `/tickets/${t.id}/attachments/${aid}?ack=1`, undefined, BOSS)).status).toBe(423);
    const ra = `/tickets/${t.id}/attachments/${aid}/restricted-access`;
    expect((await call("POST", ra, { reason: "necesito verlo para decidir" }, TEAM)).status).toBe(403); // gestionar solicitudes ≠ abrir lo restringido
    expect((await call("POST", ra, { reason: "necesito verlo para decidir" })).status).toBe(403); // el Core de la empresa tampoco
    expect((await call("POST", ra, {}, BOSS)).status).toBe(400);
    expect((await call("POST", ra, { reason: "corto" }, BOSS)).status).toBe(400);
    const ok = await call("POST", ra, { reason: "Necesito verlo para decidir la solicitud" }, BOSS);
    expect(ok.status).toBe(200); // evidencia conservada
    expect((ok.body as Buffer).length).toBeGreaterThan(10);
    expect((await call("POST", `${base}/${aid}/restricted-access`, { reason: "intento de la empresa" })).status).toBe(404); // la empresa no tiene esta ruta
    const notes = (await svc.get(t.id)).events.filter((e) => e.internal).map((e) => `${e.actor}|${e.comment}`);
    expect(notes.some((n) => n.startsWith("crm:jefe|ACCESO EXCEPCIONAL al documento «nomina.png»") && n.includes("Necesito verlo para decidir la solicitud"))).toBe(true);
    expect((await call("POST", `${base}/${aid}/withdraw-request`, { requestedBy: U, reason: "otra vez por favor" })).status).toBe(400);
    // el equipo la ve en la cola y en el historial (nota interna que la empresa no ve)
    const q = await call("GET", "/tickets/attachments/withdraw-requests", undefined, TEAM);
    expect(q.body.requests).toHaveLength(1);
    expect(q.body.requests[0]).toMatchObject({ ticketId: t.id, tenantId: "acme", request: { state: "pending", reason: "Lo envié por error" } });
    const hist = (await call("GET", `/commerce/tenants/acme/tickets/${t.id}`)).body;
    expect(JSON.stringify(hist)).not.toContain("SOLICITUD DE RETIRADA");
    close();
  });

  it("rechazar restablece el acceso y la empresa ve el motivo; aceptar borra el contenido y deja rastro", async () => {
    const { svc, call, close } = await boot();
    const { t, aid } = await setup(call);
    const base = `/commerce/tenants/acme/tickets/${t.id}/attachments`;
    await call("POST", `${base}/${aid}/withdraw-request`, { requestedBy: U, reason: "Lo envié por error" });
    expect((await call("POST", `/tickets/${t.id}/attachments/${aid}/request/resolve`, { decision: "reject" }, TEAM)).status).toBe(400); // rechazar exige motivo
    expect((await call("POST", `/tickets/${t.id}/attachments/${aid}/request/resolve`, { decision: "reject", note: "Es un justificante necesario" })).status).toBe(403); // sin permiso
    expect((await call("POST", `/tickets/${t.id}/attachments/${aid}/request/resolve`, { decision: "reject", note: "Es un justificante necesario" }, TEAM)).status).toBe(200);
    expect((await call("GET", `${base}/${aid}`)).status).toBe(200);
    const v = (await call("GET", base)).body.attachments[0];
    expect(v.request).toMatchObject({ state: "rejected", note: "Es un justificante necesario" });
    expect(v.canRequestWithdrawal).toBe(true); // puede insistir con otro motivo
    // segunda solicitud, aceptada
    await call("POST", `${base}/${aid}/withdraw-request`, { requestedBy: U, reason: "Lo vuelvo a pedir" });
    const ok = await call("POST", `/tickets/${t.id}/attachments/${aid}/request/resolve`, { decision: "accept" }, TEAM);
    expect(ok.status).toBe(200);
    expect(ok.body.attachment).toMatchObject({ withdrawn: true, request: { state: "accepted", resolvedBy: "crm:sara" } });
    expect((await call("GET", `${base}/${aid}`)).status).toBe(410);
    expect((await call("POST", `/tickets/${t.id}/attachments/${aid}/restricted-access`, { reason: "revisar tras la retirada" }, BOSS)).status).toBe(410);
    expect((await call("POST", `/tickets/${t.id}/attachments/${aid}/request/resolve`, { decision: "accept" }, TEAM)).status).toBe(400); // ya resuelta
    // el historial conserva todo: solicitud, resoluciones y respuestas públicas a la empresa
    const comments = (await svc.get(t.id)).events.map((e) => `${e.internal ? "I" : "P"}:${e.comment}`);
    expect(comments.some((c) => c.startsWith("I:SOLICITUD DE RETIRADA"))).toBe(true);
    expect(comments.some((c) => c.startsWith("I:Solicitud de retirada de «nomina.png» RECHAZADA"))).toBe(true);
    expect(comments.some((c) => c.startsWith("I:Solicitud de retirada de «nomina.png» ACEPTADA"))).toBe(true);
    expect(comments.some((c) => c.startsWith("P:No hemos retirado"))).toBe(true);
    expect(comments.some((c) => c.startsWith("P:Hemos retirado el archivo"))).toBe(true);
    close();
  });

  it("solo documentos propios, solo de su empresa, y una retirada directa del equipo cierra la solicitud", async () => {
    const { call, close } = await boot();
    const { t, aid } = await setup(call);
    const base = `/commerce/tenants/acme/tickets/${t.id}/attachments`;
    // un documento enviado por el equipo no se puede «retirar» desde la empresa
    const tu = await call("POST", `/tickets/${t.id}/attachments`, { filename: "guia.pdf", contentBase64: b64(Buffer.from("%PDF-1.4\ny")) }, TEAM);
    await call("POST", `/tickets/${t.id}/comments`, { text: "Guía", attachmentIds: [tu.body.attachment.id] }, TEAM);
    const list = (await call("GET", base)).body.attachments;
    expect(list.find((a: any) => a.fileName === "guia.pdf").canRequestWithdrawal).toBe(false);
    expect((await call("POST", `${base}/${tu.body.attachment.id}/withdraw-request`, { requestedBy: U, reason: "quiero quitarlo" })).status).toBe(400);
    // otra empresa: el ticket no existe para ella
    expect((await call("POST", `/commerce/tenants/beta/tickets/${t.id}/attachments/${aid}/withdraw-request`, { requestedBy: "x@beta.example", reason: "intento ajeno" })).status).toBe(404);
    // retirada directa del equipo con una solicitud pendiente: queda aceptada
    await call("POST", `${base}/${aid}/withdraw-request`, { requestedBy: U, reason: "Lo envié por error" });
    expect((await call("POST", `/tickets/${t.id}/attachments/${aid}/withdraw`, { reason: "Retirado por el equipo" }, TEAM)).status).toBe(200);
    expect((await call("GET", "/tickets/attachments/withdraw-requests", undefined, TEAM)).body.requests).toHaveLength(0);
    expect((await call("GET", base)).body.attachments.find((a: any) => a.id === aid)).toMatchObject({ withdrawn: true, request: { state: "accepted" }, canRequestWithdrawal: false });
    close();
  });

  it("el acceso excepcional NUNCA abre un documento pendiente de análisis, bloqueado o con análisis fallido", async () => {
    const { call, close } = await boot("pending");
    const t = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Documento", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const up = await call("POST", `/commerce/tenants/acme/tickets/${t.id}/attachments`, { requestedBy: U, filename: "x.png", contentBase64: b64(PNG) });
    const aid = up.body.attachment.id;
    await call("POST", `/commerce/tenants/acme/tickets/${t.id}/comments`, { text: "Adjunto", requestedBy: U, attachmentIds: [aid] });
    await call("POST", `/commerce/tenants/acme/tickets/${t.id}/attachments/${aid}/withdraw-request`, { requestedBy: U, reason: "Lo envié por error" });
    const r = await call("POST", `/tickets/${t.id}/attachments/${aid}/restricted-access`, { reason: "revisar el documento pendiente" }, BOSS);
    expect(r.status).toBe(423); // sin análisis: cuarentena
    expect(JSON.stringify(r.body)).toContain("scanning");
    close();
  });
});
