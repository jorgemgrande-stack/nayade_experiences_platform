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
  const files = new AttachmentService(new MemoryAttachmentStore(), { now: () => ++now, initialScan: "skipped" });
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
  it("auditoría: pendiente e interno no se descargan ni conociendo el id; el id de otro ticket de la misma empresa tampoco sirve", async () => {
    const { call, close } = await boot();
    const mk = async (t: string) => (await call("POST", "/commerce/tenants/acme/tickets", { title: t, description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const t1 = await mk("Ticket uno acme");
    const t2 = await mk("Ticket dos acme");
    const pend = (await call("POST", `/commerce/tenants/acme/tickets/${t1.id}/attachments`, { requestedBy: U, filename: "p.png", contentBase64: b64(PNG) })).body.attachment.id;
    // pendiente: ni en el listado ni descargable por la empresa
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t1.id}/attachments`)).body.attachments).toEqual([]);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t1.id}/attachments/${pend}`)).status).toBe(404);
    // interno del equipo: ni listado ni descarga, con ningún ticket ni id adivinado
    const up = (await call("POST", `/tickets/${t1.id}/attachments`, { filename: "i.png", contentBase64: b64(PNG) }, TEAM)).body.attachment.id;
    expect((await call("POST", `/tickets/${t1.id}/comments`, { text: "nota", internal: true, attachmentIds: [up] }, TEAM)).status).toBe(201);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t1.id}/attachments`)).body.attachments).toEqual([]);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t1.id}/attachments/${up}`)).status).toBe(404);
    // el mismo id pedido por la ruta de otro ticket de la empresa
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t2.id}/attachments/${up}`)).status).toBe(404);
    // ids manipulados
    for (const bad of ["0", "-1", "abc", "1e3", "99999"]) expect((await call("GET", `/commerce/tenants/acme/tickets/${t1.id}/attachments/${bad}`)).status).toBeGreaterThanOrEqual(400);
    // la empresa no puede usar la ruta del equipo
    expect((await call("GET", `/tickets/${t1.id}/attachments/${up}`)).status).toBe(403);
    // cabeceras seguras de la descarga pública
    const pub = (await call("POST", `/tickets/${t1.id}/attachments`, { filename: "pub<script>.png", contentBase64: b64(PNG) }, TEAM)).body.attachment.id;
    await call("POST", `/tickets/${t1.id}/comments`, { text: "público", internal: false, attachmentIds: [pub] }, TEAM);
    const base = (await call("GET", `/commerce/tenants/acme/tickets/${t1.id}/attachments`)).body.attachments;
    expect(base).toHaveLength(1);
    expect(JSON.stringify(base)).not.toMatch(/sha256|uploadedBy|operator|data/);
    close();
  });
  it("auditoría: tipos peligrosos rechazados por contenido aunque lleven extensión inocua", async () => {
    const { call, close } = await boot();
    const a = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Ticket tipos", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const bad: Array<[string, Buffer]> = [
      ["a.png", Buffer.from("MZ\x90\x00\x03\x00\x00\x00", "latin1")],
      ["b.png", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
      ["c.txt", Buffer.from("<!DOCTYPE html><script>alert(1)</script>")],
      ["d.docx", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0])],
      ["e.pdf", Buffer.from("no es un pdf de verdad")],
      ["f.sh", Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0])],
    ];
    for (const [name, data] of bad) {
      const r = await call("POST", `/commerce/tenants/acme/tickets/${a.id}/attachments`, { requestedBy: U, filename: name, contentBase64: b64(data) });
      // el texto plano de e.pdf es texto inofensivo: se admite como .txt, nunca como PDF
      if (name === "e.pdf") expect(r.body.attachment.mime).toBe("text/plain");
      else expect(r.status, name).toBe(415);
    }
    // cuerpo mal codificado
    expect((await call("POST", `/commerce/tenants/acme/tickets/${a.id}/attachments`, { requestedBy: U, filename: "x.png", contentBase64: "***" })).status).toBe(400);
    close();
  });
  it("retirada: acceso revocado al instante (también con enlaces anteriores), motivo obligatorio, rastro en el historial y aislamiento", async () => {
    const { svc, call, close } = await boot();
    const a = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Ticket retirada", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const up = (await call("POST", `/tickets/${a.id}/attachments`, { filename: "equivocado.png", contentBase64: b64(PNG) }, TEAM)).body.attachment.id;
    expect((await call("POST", `/tickets/${a.id}/comments`, { text: "Le paso el archivo", internal: false, attachmentIds: [up] }, TEAM)).status).toBe(201);
    // antes: la empresa lo descarga
    expect((await call("GET", `/commerce/tenants/acme/tickets/${a.id}/attachments/${up}`)).status).toBe(200);
    // sin motivo o con motivo corto: no se retira
    expect((await call("POST", `/tickets/${a.id}/attachments/${up}/withdraw`, {}, TEAM)).status).toBe(400);
    expect((await call("POST", `/tickets/${a.id}/attachments/${up}/withdraw`, { reason: "no" }, TEAM)).status).toBe(400);
    // la empresa no puede retirar (ni siquiera lo suyo) por la ruta del equipo, ni sin scope de escritura
    expect((await call("POST", `/tickets/${a.id}/attachments/${up}/withdraw`, { reason: "motivo de prueba" })).status).toBe(403);
    // retirada correcta
    const w = await call("POST", `/tickets/${a.id}/attachments/${up}/withdraw`, { reason: "Enviado al cliente equivocado" }, TEAM);
    expect(w.status).toBe(200);
    expect(w.body.attachment).toMatchObject({ withdrawn: true, withdrawnBy: "crm:sara", withdrawReason: "Enviado al cliente equivocado" });
    // después: descarga imposible (410) para empresa y equipo, con el mismo enlace de antes
    expect((await call("GET", `/commerce/tenants/acme/tickets/${a.id}/attachments/${up}`)).status).toBe(410);
    expect((await call("GET", `/tickets/${a.id}/attachments/${up}`, undefined, TEAM)).status).toBe(410);
    // la empresa ve el indicador, pero NO el motivo ni quién
    const cl = (await call("GET", `/commerce/tenants/acme/tickets/${a.id}/attachments`)).body.attachments;
    expect(cl).toHaveLength(1);
    expect(cl[0]).toMatchObject({ fileName: "equivocado.png", withdrawn: true });
    expect(JSON.stringify(cl)).not.toMatch(/equivocado\.png.*Enviado al cliente|withdrawReason|withdrawnBy|sara/);
    // el equipo ve motivo y autor; y queda una nota interna con el rastro (el historial no se borra)
    const tm = (await call("GET", `/tickets/${a.id}/attachments`, undefined, TEAM)).body.attachments;
    expect(tm[0]).toMatchObject({ withdrawn: true, withdrawReason: "Enviado al cliente equivocado" });
    const { events } = await svc.get(a.id);
    const note = events.filter((e) => e.internal && /Archivo retirado/.test(e.comment ?? ""));
    expect(note).toHaveLength(1);
    expect(note[0].comment).toContain("Enviado al cliente equivocado");
    expect(note[0].actor).toBe("crm:sara");
    // retirar dos veces: no se duplica el rastro
    expect((await call("POST", `/tickets/${a.id}/attachments/${up}/withdraw`, { reason: "otra vez" }, TEAM)).status).toBe(410);
    // un pendiente (no enviado) no se «retira»: se descarta solo
    const pend = (await call("POST", `/tickets/${a.id}/attachments`, { filename: "p.png", contentBase64: b64(PNG) }, TEAM)).body.attachment.id;
    expect((await call("POST", `/tickets/${a.id}/attachments/${pend}/withdraw`, { reason: "motivo de prueba" }, TEAM)).status).toBe(404);
    // otra empresa: ni ve el rastro ni puede retirar
    expect((await call("GET", `/commerce/tenants/beta/tickets/${a.id}/attachments`)).status).toBe(404);
    close();
  });
  it("CSV: la descarga por defecto es la versión segura, identificada; el original solo bajo petición y sin alterarse en el almacén", async () => {
    const { call, close } = await boot();
    const a = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Ticket csv", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const evil = 'nombre,nota,importe\r\nAna,"=HYPERLINK(""http://evil.example/?x=1"",""clic"")",-12.5\r\nLuis,+cmd|\' /C calc\'!A0,@SUM(1)\r\n';
    const up = (await call("POST", `/commerce/tenants/acme/tickets/${a.id}/attachments`, { requestedBy: U, filename: "datos.csv", contentBase64: Buffer.from(evil).toString("base64") })).body.attachment.id;
    await call("POST", `/commerce/tenants/acme/tickets/${a.id}/comments`, { text: "csv", requestedBy: U, attachmentIds: [up] });
    for (const [path, tok] of [[`/commerce/tenants/acme/tickets/${a.id}/attachments/${up}`, CORE], [`/tickets/${a.id}/attachments/${up}`, TEAM]] as const) {
      const safe = await call("GET", path, undefined, tok);
      expect(safe.status).toBe(200);
      expect(safe.headers.get("x-attachment-variant")).toBe("safe");
      expect(decodeURIComponent(safe.headers.get("content-disposition") ?? "")).toContain("datos (versión segura).csv");
      expect(Number(safe.headers.get("x-csv-cells-neutralized"))).toBe(3);
      const text = (safe.body as Buffer).toString("utf8");
      expect(text).toContain("'=HYPERLINK");
      expect(text).toContain("'+cmd|");
      expect(text).toContain("'@SUM(1)");
      expect(text).toContain(",-12.5"); // los números no se tocan
      expect(text).not.toMatch(/(^|,|\n)=HYPERLINK|,"=HYPERLINK/);
      const orig = await call("GET", `${path}?variant=original`, undefined, tok);
      expect(orig.headers.get("x-attachment-variant")).toBe("original");
      expect((orig.body as Buffer).toString("utf8")).toBe(evil); // byte a byte el original
    }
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
