/** Fase 3: adjuntos de tickets — tipo por contenido, límites, visibilidad heredada, aislamiento entre empresas. */
import { describe, it, expect } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticate, hashToken, type ServiceToken } from "./controlPlane/auth";
import { createTicketAttachmentsRouter } from "./controlPlane/ticketAttachments";
import { createTicketsRouter } from "./controlPlane/tickets";
import { MemoryTicketStore, TicketService } from "./_core/support/tickets";
import { ATTACHMENT_LIMITS, AttachmentService, MemoryAttachmentStore, safeFileName, sniffMime } from "./_core/support/attachments";

const W = "write-token-cccccccccccccccccccccccccc";
const R = "read-token-dddddddddddddddddddddddddddd";
const tokens: ServiceToken[] = [
  { id: "sara", sha256: hashToken(W), scopes: ["tickets:read", "tickets:write"] },
  { id: "lector", sha256: hashToken(R), scopes: ["tickets:read"] },
];
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from("%PDF-1.4\n%contenido\n");
const b64 = (b: Buffer) => b.toString("base64");

async function boot() {
  let now = 10_000;
  const svc = new TicketService(new MemoryTicketStore(), async () => true, () => ++now);
  const files = new AttachmentService(new MemoryAttachmentStore(), { now: () => ++now, initialScan: "skipped" });
  const app = express();
  app.use(express.json({ limit: "256kb" }));
  app.use(authenticate(tokens));
  app.use("/cp/v1/tickets", createTicketAttachmentsRouter(svc, files));
  app.use("/cp/v1/tickets", createTicketsRouter(svc));
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1/tickets`;
  const call = async (m: string, p: string, body?: unknown, tok = W) => {
    const r = await fetch(base + p, { method: m, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const ct = r.headers.get("content-type") ?? "";
    return { status: r.status, headers: r.headers, body: ct.includes("json") ? ((await r.json()) as any) : Buffer.from(await r.arrayBuffer()) };
  };
  return { svc, files, call, close: () => server.close() };
}

describe("tipo y nombre por contenido", () => {
  it("se reconoce por la cabecera, no por la extensión; ejecutables, HTML y SVG se rechazan", () => {
    expect(sniffMime(PNG)).toBe("image/png");
    expect(sniffMime(PDF)).toBe("application/pdf");
    expect(sniffMime(Buffer.from("hola,mundo\n1,2\n"))).toBe("text/plain");
    expect(sniffMime(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
    expect(sniffMime(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))).toBeNull();
    expect(sniffMime(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]))).toBeNull(); // MZ (exe)
  });
  it("el nombre se limpia y la extensión es la del tipo real", () => {
    expect(safeFileName("..\\..\\etc/pass\"wd<script>.html", "image/png")).toBe("passwdscript.png");
    expect(safeFileName("C:\\fakepath\\captura.PNG", "image/png")).toBe("captura.png");
    expect(safeFileName("informe.exe", "application/pdf")).toBe("informe.pdf");
    expect(safeFileName("", "image/png")).toBe("archivo.png");
  });
});

describe("subir, adjuntar y descargar (equipo)", () => {
  it("subir deja el archivo pendiente: no sale en el listado hasta enviarlo con un mensaje, y hereda la visibilidad", async () => {
    const { svc, call, close } = await boot();
    const t = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: null }, "customer:acme/x@example.com");
    const up = await call("POST", `/${t.id}/attachments`, { filename: "captura.png", contentBase64: b64(PNG) });
    expect(up.status).toBe(201);
    expect((await call("GET", `/${t.id}/attachments`)).body.attachments).toHaveLength(0);
    const aid = up.body.attachment.id;
    const msg = await call("POST", `/${t.id}/comments`, { text: "Mira esto", internal: true, attachmentIds: [aid] });
    expect(msg.status).toBe(201);
    expect(msg.body.attachments[0]).toMatchObject({ id: aid, internal: true });
    const dl = await call("GET", `/${t.id}/attachments/${aid}`, undefined, R);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(dl.headers.get("x-content-type-options")).toBe("nosniff");
    expect(dl.headers.get("content-type")).toBe("image/png");
    expect(Buffer.compare(dl.body as Buffer, PNG)).toBe(0);
    close();
  });
  it("contenido no admitido, vacío o demasiado grande; adjunto de otro ticket o ya usado; solo con tickets:write", async () => {
    const { svc, call, close } = await boot();
    const a = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: null }, "customer:acme/x@example.com");
    const b = await svc.create({ tenantId: "acme", title: "b", description: "x", requester: null }, "customer:acme/x@example.com");
    expect((await call("POST", `/${a.id}/attachments`, { filename: "virus.png", contentBase64: b64(Buffer.from("<html><script>x</script>")) })).status).toBe(415);
    expect((await call("POST", `/${a.id}/attachments`, { filename: "grande.pdf", contentBase64: b64(Buffer.concat([PDF, Buffer.alloc(ATTACHMENT_LIMITS.fileBytes)])) })).status).toBe(413);
    expect((await call("POST", `/${a.id}/attachments`, { filename: "x.png", contentBase64: "no es base64!!" })).status).toBe(400);
    expect((await call("POST", `/${a.id}/attachments`, { filename: "x.png", contentBase64: b64(PNG) }, R)).status).toBe(403);
    const up = (await call("POST", `/${a.id}/attachments`, { filename: "x.png", contentBase64: b64(PNG) })).body.attachment.id;
    // de otro ticket
    expect((await call("POST", `/${b.id}/comments`, { text: "hola", attachmentIds: [up] })).status).toBe(404);
    expect((await svc.get(b.id)).events.some((e) => e.comment === "hola")).toBe(false); // el mensaje no se guarda si el adjunto no vale
    expect((await call("POST", `/${a.id}/comments`, { text: "ok", attachmentIds: [up] })).status).toBe(201);
    expect((await call("POST", `/${a.id}/comments`, { text: "otra vez", attachmentIds: [up] })).status).toBe(404); // ya usado
    close();
  });
  it("límite de adjuntos por mensaje y ticket cerrado", async () => {
    const { svc, call, close } = await boot();
    const t = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: null }, "customer:acme/x@example.com");
    const ids: number[] = [];
    for (let i = 0; i < ATTACHMENT_LIMITS.perMessage + 1; i++) ids.push((await call("POST", `/${t.id}/attachments`, { filename: `f${i}.png`, contentBase64: b64(PNG) })).body.attachment.id);
    expect((await call("POST", `/${t.id}/comments`, { text: "muchos", attachmentIds: ids })).status).toBe(422);
    await svc.setStatus(t.id, "closed", "operator:sara");
    expect((await call("POST", `/${t.id}/attachments`, { filename: "x.png", contentBase64: b64(PNG) })).status).toBe(409);
    close();
  });
  it("sin adjuntos el mensaje sigue por el flujo normal", async () => {
    const { svc, call, close } = await boot();
    const t = await svc.create({ tenantId: "acme", title: "a", description: "x", requester: null }, "customer:acme/x@example.com");
    const r = await call("POST", `/${t.id}/comments`, { text: "solo texto" });
    expect(r.status).toBe(201);
    expect(r.body.eventId).toBeGreaterThan(0);
    close();
  });
});
