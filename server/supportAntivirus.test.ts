/** Antivirus de adjuntos: cuarentena fail-closed, protocolo clamd, reintentos, varias réplicas y descarga solo de lo limpio. */
import { describe, it, expect } from "vitest";
import net from "node:net";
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
import { ClamdScanner, type FileScanner, type ScanVerdict } from "./_core/files/scan/scanner";
import { ScanWorker, SCAN_BACKOFF_MS } from "./_core/files/scan/worker";

const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const T = { id: 1, tenantId: "acme" };

/** clamd simulado por TCP: habla INSTREAM de verdad; detecta EICAR; puede colgarse o responder basura. */
function fakeClamd(mode: { behaviour: "ok" | "hang" | "garbage" | "error" } = { behaviour: "ok" }) {
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.subarray(0, 6).toString() === "zPING\0".slice(0, 6) && buf.includes(0) && buf.toString().startsWith("zPING")) return void sock.end("PONG\0");
      if (buf.toString("latin1").startsWith("zVERSION")) return void sock.end("ClamAV 1.4.1/27500/Tue Dec 16 08:25:00 2026\0");
      if (!buf.toString("latin1").startsWith("zINSTREAM\0")) return;
      let p = "zINSTREAM\0".length;
      const parts: Buffer[] = [];
      for (;;) {
        if (buf.length < p + 4) return;
        const len = buf.readUInt32BE(p);
        if (len === 0) break;
        if (buf.length < p + 4 + len) return;
        parts.push(buf.subarray(p + 4, p + 4 + len));
        p += 4 + len;
      }
      if (mode.behaviour === "hang") return;
      if (mode.behaviour === "garbage") return void sock.end("lo que sea\0");
      if (mode.behaviour === "error") return void sock.end("INSTREAM size limit exceeded. ERROR\0");
      sock.end(Buffer.concat(parts).toString("latin1").includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
    });
  });
  return new Promise<{ port: number; close: () => void }>((r) => server.listen(0, "127.0.0.1", () => r({ port: (server.address() as AddressInfo).port, close: () => server.close() })));
}

describe("ClamdScanner (protocolo INSTREAM)", () => {
  it("limpio, infectado (EICAR) y salud con versión y fecha de firmas", async () => {
    const c = await fakeClamd();
    const s = new ClamdScanner({ host: "127.0.0.1", port: c.port });
    expect(await s.scan(PNG)).toEqual({ verdict: "clean" });
    expect(await s.scan(Buffer.from(EICAR))).toEqual({ verdict: "infected", signature: "Eicar-Test-Signature" });
    const h = await s.health();
    expect(h.up).toBe(true);
    expect(h.version).toBe("1.4.1/27500");
    expect(h.signaturesAt).toBe(Date.parse("Tue Dec 16 08:25:00 2026"));
    // un archivo grande se envía por trozos y sigue funcionando
    expect(await s.scan(Buffer.alloc(1024 * 1024, 7))).toEqual({ verdict: "clean" });
    c.close();
  });
  it("FAIL-CLOSED: servicio caído, timeout, basura, error de clamd, vacío o demasiado grande NUNCA son «limpio»", async () => {
    const down = new ClamdScanner({ host: "127.0.0.1", port: 1, timeoutMs: 500 });
    expect((await down.scan(PNG)).verdict).toBe("error");
    expect((await down.health()).up).toBe(false);
    for (const behaviour of ["hang", "garbage", "error"] as const) {
      const c = await fakeClamd({ behaviour });
      const s = new ClamdScanner({ host: "127.0.0.1", port: c.port, timeoutMs: 600 });
      expect((await s.scan(PNG)).verdict, behaviour).toBe("error");
      c.close();
    }
    const c = await fakeClamd();
    const s = new ClamdScanner({ host: "127.0.0.1", port: c.port, maxBytes: 100 });
    expect(await s.scan(Buffer.alloc(0))).toMatchObject({ verdict: "error" });
    expect(await s.scan(Buffer.alloc(500, 1))).toMatchObject({ verdict: "error", reason: "demasiado_grande" });
    c.close();
  });
});

describe("cuarentena y cola de análisis", () => {
  const boot = () => {
    let now = 1_000_000;
    const store = new MemoryAttachmentStore();
    const a = new AttachmentService(store, { now: () => now });
    const b = new AttachmentService(store, { now: () => now });
    const mkWorker = (svc: AttachmentService, scanner: FileScanner, o: { maxAttempts?: number } = {}) => new ScanWorker(svc.scanStore(), scanner, { now: () => now, ...o });
    return { store, a, b, mkWorker, tick: (ms: number) => (now += ms) };
  };
  const fixed = (v: ScanVerdict): FileScanner => ({ scan: async () => v, health: async () => ({ up: true, version: "x", signaturesAt: null }) });

  it("un archivo recién subido está en cuarentena: no se descarga hasta que se analiza como limpio", async () => {
    const { a, mkWorker } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    expect(f.scanStatus).toBe("pending");
    await a.reserve(1, [f.id], "u");
    await a.link([f.id], 5, false, "u");
    await expect(a.open(1, f.id, { publicOnly: true })).rejects.toMatchObject({ code: "scanning" });
    await mkWorker(a, fixed({ verdict: "clean" })).tick();
    expect((await a.open(1, f.id, { publicOnly: true })).fileName).toBe("a.png");
  });
  it("infectado: bloqueado para siempre, con la firma solo en la vista del equipo; nadie lo descarga", async () => {
    const { a, mkWorker } = boot();
    const f = await a.upload(T, { name: "e.png", data: PNG }, "u");
    await a.reserve(1, [f.id], "u");
    await a.link([f.id], 5, false, "u");
    const w = mkWorker(a, fixed({ verdict: "infected", signature: "Eicar-Test-Signature" }));
    await w.tick();
    await expect(a.open(1, f.id)).rejects.toMatchObject({ code: "blocked" });
    await expect(a.open(1, f.id, { publicOnly: true })).rejects.toMatchObject({ code: "blocked" });
    expect((await a.list(1))[0]).toMatchObject({ scanStatus: "blocked", scanDetail: "Eicar-Test-Signature" });
    expect(w.metrics.blocked).toBe(1);
  });
  it("antivirus caído: reintentos con espera creciente y, agotados, «failed» sigue BLOQUEADO; el equipo puede reintentar", async () => {
    const { a, mkWorker, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    await a.reserve(1, [f.id], "u");
    await a.link([f.id], 5, false, "u");
    const w = mkWorker(a, fixed({ verdict: "error", reason: "caido" }), { maxAttempts: 3 });
    expect(await w.tick()).toBe(1);
    expect(await w.tick()).toBe(0); // todavía no toca (espera)
    await expect(a.open(1, f.id)).rejects.toMatchObject({ code: "scanning" }); // jamás se habilita por el fallo
    tick(SCAN_BACKOFF_MS[0] + 1);
    expect(await w.tick()).toBe(1);
    tick(SCAN_BACKOFF_MS[1] + 1);
    expect(await w.tick()).toBe(1); // tercer intento: agota
    await expect(a.open(1, f.id)).rejects.toMatchObject({ code: "scan_failed" });
    expect(w.metrics.failed).toBe(1);
    // el equipo reintenta desde la interfaz y, con el servicio recuperado, queda limpio
    await a.rescan(1, f.id);
    await mkWorker(a, fixed({ verdict: "clean" })).tick();
    expect((await a.open(1, f.id)).fileName).toBe("a.png");
    await expect(a.rescan(1, f.id)).rejects.toMatchObject({ code: "invalid_input" }); // ya no está fallido
  });
  it("caída prolongada del servicio: pasados los reintentos el archivo NO pasa a «failed»; sigue pendiente en cuarentena y se analiza al volver", async () => {
    const { a, mkWorker, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    await a.reserve(1, [f.id], "u");
    await a.link([f.id], 5, false, "u");
    let up = false;
    const scanner: FileScanner = { scan: async () => (up ? { verdict: "clean" } : { verdict: "error", reason: "ECONNREFUSED" }), health: async () => (up ? { up: true, version: "x", signaturesAt: null } : { up: false, version: null, signaturesAt: null, reason: "ECONNREFUSED" }) };
    const w = mkWorker(a, scanner, { maxAttempts: 3 });
    expect(await w.tick()).toBe(1);
    tick(SCAN_BACKOFF_MS[0] + 1);
    expect(await w.tick()).toBe(1);
    tick(SCAN_BACKOFF_MS[1] + 1);
    expect(await w.tick()).toBe(1); // tercer intento con el servicio caído: antes agotaba y marcaba «failed»
    for (let i = 0; i < 6; i++) {
      tick(6 * 60_000);
      await w.tick();
    }
    expect(w.metrics.failed).toBe(0);
    await expect(a.open(1, f.id)).rejects.toMatchObject({ code: "scanning" }); // sigue en cuarentena, jamás descargable
    expect((await a.list(1))[0].scanStatus).toBe("pending");
    up = true; // el servicio vuelve: el archivo se analiza solo, sin intervención
    tick(6 * 60_000);
    expect(await w.tick()).toBe(1);
    expect((await a.open(1, f.id)).fileName).toBe("a.png");
    expect(w.metrics.failed).toBe(0);
  });
  it("varias réplicas y concurrencia: cada archivo lo analiza UNA sola réplica", async () => {
    const { a, b, mkWorker } = boot();
    for (let i = 0; i < 6; i++) await a.upload(T, { name: `f${i}.png`, data: PNG }, "u");
    let calls = 0;
    const scanner: FileScanner = { scan: async () => (calls++, { verdict: "clean" }), health: async () => ({ up: true, version: null, signaturesAt: null }) };
    const w1 = mkWorker(a, scanner), w2 = mkWorker(b, scanner);
    const done = await Promise.all([w1.tick(), w2.tick(), w1.tick(), w2.tick()]);
    expect(done.reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(4); // concurrencia por réplica = 2
    for (let i = 0; i < 4; i++) await Promise.all([w1.tick(), w2.tick()]);
    expect(calls).toBe(6); // ni un análisis duplicado
  });
  it("un archivo retirado mientras espera no se analiza; el estado resume cola, bloqueados y fallidos", async () => {
    const { a, mkWorker, tick } = boot();
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    await a.reserve(1, [f.id], "u");
    await a.link([f.id], 5, false, "u");
    await a.withdraw(1, f.id, "crm:sara", "enviado por error");
    expect(await mkWorker(a, fixed({ verdict: "clean" })).tick()).toBe(0);
    await a.upload(T, { name: "b.png", data: PNG }, "u");
    tick(5000);
    const st = await mkWorker(a, fixed({ verdict: "clean" })).status();
    expect(st.queue.pending).toBe(1);
    expect(st.queue.oldestPendingAt).not.toBeNull();
    expect(st.scanner.up).toBe(true);
  });
  it("el servicio con el análisis desactivado a propósito marca los archivos como «skipped» (descargables)", async () => {
    const store = new MemoryAttachmentStore();
    const a = new AttachmentService(store, { initialScan: "skipped" });
    const f = await a.upload(T, { name: "a.png", data: PNG }, "u");
    await a.reserve(1, [f.id], "u");
    await a.link([f.id], 5, false, "u");
    expect((await a.open(1, f.id)).fileName).toBe("a.png");
  });
});

// ── a través de la API: la empresa y el equipo ven los estados y solo descargan lo limpio ──
const CORE = "core-token-aaaaaaaaaaaaaaaaaaaaaaaaaa";
const TEAM = "team-token-cccccccccccccccccccccccccc";
const tokens: ServiceToken[] = [
  { id: "core", sha256: hashToken(CORE), scopes: ["commerce:purchase"] },
  { id: "sara", sha256: hashToken(TEAM), scopes: ["tickets:read", "tickets:write"] },
];
describe("estados del análisis en la API", () => {
  it("la empresa ve «scanning/available/blocked» y recibe 423/403 al descargar lo no limpio; el equipo ve el motivo y puede reintentar", async () => {
    const svc = new TicketService(new MemoryTicketStore(), async (t) => t === "acme");
    const files = new AttachmentService(new MemoryAttachmentStore());
    const worker = new ScanWorker(files.scanStore(), { scan: async (d) => (d.includes("EICAR") ? { verdict: "infected", signature: "Eicar-Test-Signature" } : { verdict: "clean" }), health: async () => ({ up: true, version: "t", signaturesAt: null }) });
    const app = express();
    app.use(express.json({ limit: "256kb" }));
    app.use(authenticate(tokens));
    app.use("/cp/v1/tickets", createTicketAttachmentsRouter(svc, files, { scanStatus: () => worker.status() }));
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
    const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64");
    const U = "lucia@acme.example";
    const t = (await call("POST", "/commerce/tenants/acme/tickets", { title: "Ticket av", description: "Detalle suficiente aquí", requestedBy: U })).body.ticket;
    const up = async (name: string, data: Buffer | string) => (await call("POST", `/commerce/tenants/acme/tickets/${t.id}/attachments`, { requestedBy: U, filename: name, contentBase64: b64(data) })).body.attachment.id as number;
    const good = await up("bueno.txt", "hola mundo");
    const bad = await up("malo.txt", EICAR);
    expect((await call("POST", `/commerce/tenants/acme/tickets/${t.id}/comments`, { text: "adjuntos", requestedBy: U, attachmentIds: [good, bad] })).status).toBe(201);
    const view = async () => (await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments`)).body.attachments as Array<{ id: number; scan: string }>;
    expect((await view()).map((a) => a.scan)).toEqual(["scanning", "scanning"]);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${good}`)).status).toBe(423);
    expect((await call("GET", `/tickets/${t.id}/attachments/${good}`, undefined, TEAM)).status).toBe(423);
    await worker.tick();
    expect((await view()).map((a) => a.scan)).toEqual(["available", "blocked"]);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${good}`)).status).toBe(200);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${t.id}/attachments/${bad}`)).status).toBe(403);
    expect((await call("GET", `/tickets/${t.id}/attachments/${bad}`, undefined, TEAM)).status).toBe(403);
    // la empresa NO ve la firma; el equipo sí
    expect(JSON.stringify(await view())).not.toMatch(/Eicar|scanDetail/);
    const team = (await call("GET", `/tickets/${t.id}/attachments`, undefined, TEAM)).body.attachments as Array<{ id: number; scanStatus: string; scanDetail: string | null }>;
    expect(team.find((a) => a.id === bad)).toMatchObject({ scanStatus: "blocked", scanDetail: "Eicar-Test-Signature" });
    // estado del servicio de análisis (equipo)
    const st = await call("GET", "/tickets/attachments/scan-status", undefined, TEAM);
    expect(st.status).toBe(200);
    expect(st.body.scan).toMatchObject({ scanner: { up: true }, queue: { pending: 0, blocked: 1 } });
    expect((await call("GET", "/tickets/attachments/scan-status")).status).toBe(403); // la empresa no
    // reintentar un archivo que no está fallido: error claro
    expect((await call("POST", `/tickets/${t.id}/attachments/${bad}/rescan`, {}, TEAM)).status).toBe(400);
    server.close();
  });
});
