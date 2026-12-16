/**
 * Responder al cliente ≠ añadir una nota interna: visibilidad, aviso al solicitante con estado acreditable (registro de
 * envíos), fallo de correo sin pérdida de la respuesta, reintento sin duplicados y aislamiento entre empresas.
 * Dos empresas (acme, beta) con usuarios distintos, y el caso del mismo operador como agente y como usuario de la empresa.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticate, hashToken, type ServiceToken } from "./controlPlane/auth";
import { createTicketsRouter } from "./controlPlane/tickets";
import { createCustomerTicketsRouter } from "./support/customerTickets";
import { MemoryTicketStore, TicketService, isRequesterActor } from "./_core/support/tickets";
import { MailService } from "./mail/service";
import { MemoryMailStore } from "./mail/store";
import { memoryProvider } from "./mail/providers";
import { mailPolicyFromEnv } from "./mail/policy";
import { PlatformMailer } from "./mail/platform";
import { MailProviderError } from "./mail/types";

const CORE = "core-token-aaaaaaaaaaaaaaaaaaaaaaaaaa";
const TEAM = "team-token-cccccccccccccccccccccccccc";
const tokens: ServiceToken[] = [
  { id: "core", sha256: hashToken(CORE), scopes: ["commerce:purchase"] },
  { id: "jorge", sha256: hashToken(TEAM), scopes: ["tickets:read", "tickets:write"] },
];
const NOW = Date.UTC(2026, 11, 16, 9);

let server: http.Server;
let port: number;
let mail: MemoryMailStore;
let provider: ReturnType<typeof memoryProvider>;
let mailService: MailService;
let service: TicketService;

function call(method: string, path: string, opts: { token?: string; body?: unknown } = {}) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const data = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const token = opts.token ?? CORE;
    const req = http.request(
      { host: "127.0.0.1", port, path: `/cp/v1${path}`, method, headers: { authorization: `Bearer ${token}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } },
      (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: b ? JSON.parse(b) : null }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

beforeEach(async () => {
  mail = new MemoryMailStore();
  provider = memoryProvider();
  const policy = mailPolicyFromEnv({ MAIL_MODE: "sandbox", MAIL_SENDING_DOMAIN: "bigelephant.es", MAIL_SANDBOX_ALLOWLIST: "bigelephant.es,example.com" } as NodeJS.ProcessEnv);
  mailService = new MailService({ lane: "platform", store: mail, provider, policy, now: () => NOW });
  const mailer = new PlatformMailer(mailService, policy, { opsRecipients: [] });
  let t = NOW;
  service = new TicketService(new MemoryTicketStore(), async (x) => ["acme", "beta"].includes(x), () => ++t, mailer.ticketNotifier());
  if (server) await new Promise<void>((r) => server.close(() => r()));
  const app = express();
  app.use(express.json());
  const router = express.Router();
  router.use(authenticate(tokens));
  router.use("/tickets", createTicketsRouter(service, { ledger: mail }));
  router.use("/commerce", createCustomerTicketsRouter(service));
  app.use("/cp/v1", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server?.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const open = async (tenant: string, by: string) =>
  (await call("POST", `/commerce/tenants/${tenant}/tickets`, { body: { title: "pagina web", description: "¿Está operativa nuestra web?", requestedBy: by } })).json.ticket.id as number;
const portal = async (tenant: string, id: number) => (await call("GET", `/commerce/tenants/${tenant}/tickets/${id}`)).json;
const texts = (p: any) => (p.timeline as any[]).map((e) => e.text);
const replies = () => mail.rows.filter((r) => r.idempotencyKey.includes(":replied:"));

describe("responder al cliente / nota interna", () => {
  it("respuesta pública: el portal la ve al recargar y el agente recibe un aviso acreditable; la nota interna nunca llega", async () => {
    const id = await open("acme", "lucia@example.com");
    const nota = await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Pedirle capturas a Several", internal: true } });
    expect(nota.status).toBe(201);
    expect(nota.json.notice).toBeNull();
    expect(texts(await portal("acme", id))).not.toContain("Pedirle capturas a Several");

    const r = await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Ya está en producción; le enviamos las imágenes.", internal: false } });
    expect(r.json.notice).toMatchObject({ status: expect.stringMatching(/^(pending|accepted|delivered)$/) });
    expect(r.json.notice.outboxId).toBeGreaterThan(0);
    expect(texts(await portal("acme", id))).toContain("Ya está en producción; le enviamos las imágenes.");
    expect(texts(await portal("acme", id))).not.toContain("Pedirle capturas a Several");

    const detail = await call("GET", `/tickets/${id}`, { token: TEAM });
    expect(detail.json.notices[String(r.json.eventId)]).toMatchObject({ outboxId: r.json.notice.outboxId });
    expect(detail.json.notices[String(nota.json.eventId)]).toBeUndefined();
  });

  it("aislamiento: otra empresa no ve el ticket ni sus respuestas, y no puede responder", async () => {
    const id = await open("acme", "lucia@example.com");
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Respuesta para Acme", internal: false } });
    expect((await call("GET", `/commerce/tenants/beta/tickets/${id}`)).status).toBe(404);
    expect((await call("POST", `/commerce/tenants/beta/tickets/${id}/comments`, { body: { text: "intruso", requestedBy: "pablo@example.com" } })).status).toBe(404);
    expect(texts(await portal("acme", id))).not.toContain("intruso");
  });

  it("el mismo operador como agente y como usuario de la empresa: la respuesta de agente SÍ avisa; la suya como usuario no", async () => {
    const id = await open("acme", "jorge@example.com");
    // Agente del equipo cuyo identificador es el mismo correo
    const agent = await service.reply(id, "Respuesta del equipo", "operator:jorge@example.com");
    expect(agent.notice).not.toBeNull();
    expect(replies()).toHaveLength(1);
    // La misma persona escribiendo desde el panel de la empresa: no se avisa a sí misma
    const own = await call("POST", `/commerce/tenants/acme/tickets/${id}/comments`, { body: { text: "Gracias, lo reviso", requestedBy: "jorge@example.com" } });
    expect(own.status).toBe(201);
    expect(replies()).toHaveLength(1);
  });

  it("la comparación es exacta: un correo que contiene al del solicitante no suprime el aviso", () => {
    expect(isRequesterActor("customer:acme/ba@x.com", "a@x.com")).toBe(false);
    expect(isRequesterActor("customer:acme/A@x.com", "a@x.com")).toBe(true);
    expect(isRequesterActor("operator:a@x.com", "a@x.com")).toBe(false);
    expect(isRequesterActor("user:a@x.com", "a@x.com")).toBe(true);
  });

  it("fallo de correo: la respuesta queda guardada y visible; el reintento sale una vez y no duplica", async () => {
    const id = await open("acme", "lucia@example.com");
    const base = provider.sent.length; // el aviso «recibido» del alta ya salió
    provider.failWith = new MailProviderError("rejected", false, 400);
    const r = await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Respuesta con fallo de correo", internal: false } });
    expect(r.status).toBe(201);
    expect(r.json.notice.status).toBe("failed");
    expect(texts(await portal("acme", id))).toContain("Respuesta con fallo de correo");
    expect((await call("GET", `/tickets/${id}`, { token: TEAM })).json.notices[String(r.json.eventId)].status).toBe("failed");

    provider.failWith = null;
    const retry = await call("POST", `/tickets/${id}/comments/${r.json.eventId}/notice`, { token: TEAM });
    expect(retry.json.notice.status).toMatch(/^(pending|accepted|delivered)$/);
    expect(provider.sent).toHaveLength(base + 1);
    // Otro reintento con el aviso ya enviado no vuelve a enviar nada
    await call("POST", `/tickets/${id}/comments/${r.json.eventId}/notice`, { token: TEAM });
    await call("POST", `/tickets/${id}/comments/${r.json.eventId}/notice`, { token: TEAM });
    expect(provider.sent).toHaveLength(base + 1);
    expect(replies().filter((x) => x.status !== "failed")).toHaveLength(1);
    // El comentario sigue siendo uno solo
    expect(texts(await portal("acme", id)).filter((t) => t === "Respuesta con fallo de correo")).toHaveLength(1);
  });

  it("el reintento solo vale para respuestas públicas del equipo", async () => {
    const id = await open("acme", "lucia@example.com");
    const nota = await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Nota", internal: true } });
    expect((await call("POST", `/tickets/${id}/comments/${nota.json.eventId}/notice`, { token: TEAM })).status).toBe(404);
    expect((await call("POST", `/tickets/${id}/comments/9999/notice`, { token: TEAM })).status).toBe(404);
  });

  it("ticket sin correo válido de solicitante: se guarda y el estado dice que no hay destinatario", async () => {
    const t = await service.create({ tenantId: "beta", title: "Sin correo", description: "Detalle del ticket", requester: "Pablo" }, "operator:jorge");
    const r = await call("POST", `/tickets/${t.id}/comments`, { token: TEAM, body: { text: "Respuesta", internal: false } });
    expect(r.json.notice).toMatchObject({ status: "no_recipient" });
    expect(replies()).toHaveLength(0);
  });
});

describe("circuito de lectura y respuesta pendiente (sin migración: derivado de los eventos)", () => {
  const read = (tenant: string, id: number, by: string) => call("POST", `/commerce/tenants/${tenant}/tickets/${id}/read`, { body: { requestedBy: by } });
  const listed = async (tenant: string) => (await call("GET", `/commerce/tenants/${tenant}/tickets`)).json;
  const team = (id: number) => call("GET", `/tickets/${id}`, { token: TEAM }).then((r) => r.json);

  it("recorrido completo: alta → nota interna → respuesta pública → lectura → respuesta de la empresa → resolver → reabrir", async () => {
    const id = await open("acme", "lucia@example.com");
    // 1-2. El CRM la recibe y le toca al equipo
    expect((await team(id)).activity).toMatchObject({ awaitingTeam: true, lastPublicBy: "customer", unread: false });
    // 3-4. Nota interna: la empresa no la ve y no cambia nada para ella
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Nota solo del equipo", internal: true } });
    expect((await listed("acme")).tickets[0]).toMatchObject({ unread: false });
    expect(texts(await portal("acme", id))).not.toContain("Nota solo del equipo");
    // 5-6. Respuesta pública: aviso al solicitante, respuesta nueva para la empresa y ya no le toca al equipo
    const rep = await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Ya lo estamos revisando", internal: false } });
    expect(rep.json.notice.status).toMatch(/^(pending|accepted|delivered)$/);
    const l1 = await listed("acme");
    expect(l1.unread).toBe(1);
    expect(l1.tickets[0]).toMatchObject({ unread: true, lastTeamReplyAt: expect.any(Number) });
    expect((await team(id)).activity).toMatchObject({ awaitingTeam: false, lastPublicBy: "team", unread: true });
    // Abrir el hilo la marca como leída, una sola vez (idempotente) y sin tocar updatedAt
    const before = (await portal("acme", id)).ticket.updatedAt;
    expect((await read("acme", id, "lucia@example.com")).json).toEqual({ unread: false });
    await read("acme", id, "lucia@example.com");
    await read("acme", id, "otra@example.com");
    expect((await listed("acme")).unread).toBe(0);
    expect((await portal("acme", id)).ticket).toMatchObject({ unread: false, updatedAt: before });
    const receipts = (await team(id)).events.filter((e: any) => e.internal && !e.comment && e.toValue === "read");
    expect(receipts).toHaveLength(1);
    // 7-8. La empresa contesta: el CRM lo identifica como respuesta pendiente (y el aviso no va a la propia empresa)
    const mails = mail.rows.length;
    const own = await call("POST", `/commerce/tenants/acme/tickets/${id}/comments`, { body: { text: "Gracias, adjunto la captura", requestedBy: "lucia@example.com" } });
    expect(own.status).toBe(201);
    expect(mail.rows.length).toBe(mails);
    expect((await team(id)).activity).toMatchObject({ awaitingTeam: true, lastPublicBy: "customer" });
    // 9. Resolver y 10. reabrir
    await call("POST", `/tickets/${id}/status`, { token: TEAM, body: { status: "resolved", comment: "Resuelto" } });
    expect((await team(id)).activity.awaitingTeam).toBe(false);
    expect((await call("POST", `/commerce/tenants/acme/tickets/${id}/comments`, { body: { text: "sigue igual", requestedBy: "lucia@example.com" } })).status).toBe(409);
    const re = await call("POST", `/commerce/tenants/acme/tickets/${id}/reopen`, { body: { reason: "Sigue fallando", requestedBy: "lucia@example.com" } });
    expect(re.json.ticket.status).toBe("open");
    // El historial se conserva entero tras reabrir
    expect(texts(await portal("acme", id))).toEqual(expect.arrayContaining(["Ya lo estamos revisando", "Gracias, adjunto la captura"]));
  });

  it("una segunda respuesta del equipo vuelve a marcar «respuesta nueva»; la nota interna y los recibos no cuentan", async () => {
    const id = await open("acme", "lucia@example.com");
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Primera", internal: false } });
    await read("acme", id, "lucia@example.com");
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Nota", internal: true } });
    expect((await listed("acme")).unread).toBe(0);
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Segunda", internal: false } });
    expect((await listed("acme")).unread).toBe(1);
  });

  it("aislamiento: otra empresa no puede marcar como leído ni ve contadores ajenos", async () => {
    const a = await open("acme", "lucia@example.com");
    await call("POST", `/tickets/${a}/comments`, { token: TEAM, body: { text: "Para Acme", internal: false } });
    expect((await read("beta", a, "pablo@example.com")).status).toBe(404);
    expect((await listed("beta")).tickets).toHaveLength(0);
    expect((await listed("beta")).unread).toBe(0);
    expect((await listed("acme")).unread).toBe(1);
    // Sin cabeceras de equipo: el token de la empresa no abre las rutas del equipo
    expect((await call("GET", `/tickets/${a}`, { token: CORE })).status).toBe(403);
  });

  it("el mismo operador como agente y como usuario: su lectura como empresa no oculta lo que contestó como agente a otros", async () => {
    const id = await open("acme", "jorge@example.com");
    await service.reply(id, "Respuesta del equipo", "operator:jorge@example.com");
    expect((await listed("acme")).unread).toBe(1);
    await read("acme", id, "jorge@example.com");
    expect((await listed("acme")).unread).toBe(0);
  });
});
