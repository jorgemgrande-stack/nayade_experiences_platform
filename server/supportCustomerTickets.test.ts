/**
 * Soporte desde el panel de la empresa: la empresa crea, consulta, responde y reabre SUS incidencias; nunca ve notas
 * internas ni datos del equipo; el equipo trabaja con las mismas incidencias desde /tickets.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { authenticate, hashToken, type ServiceToken } from "./controlPlane/auth";
import { createTicketsRouter } from "./controlPlane/tickets";
import { createCustomerTicketsRouter } from "./support/customerTickets";
import { MemoryTicketStore, TicketService } from "./_core/support/tickets";

const CORE = "core-token-aaaaaaaaaaaaaaaaaaaaaaaaaa";
const CORE_SUPPORT = "core-support-token-bbbbbbbbbbbbbbbbbbb";
const TEAM = "team-token-cccccccccccccccccccccccccc";
const tokens: ServiceToken[] = [
  { id: "core", sha256: hashToken(CORE), scopes: ["commerce:purchase"] },
  { id: "core-support", sha256: hashToken(CORE_SUPPORT), scopes: ["commerce:support"] },
  { id: "agente-ana", sha256: hashToken(TEAM), scopes: ["tickets:read", "tickets:write"] },
];

let server: http.Server;
let port: number;
const told: Array<{ id: number; kind: string; to: string | null }> = [];

function call(method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const data = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const token = opts.token === undefined ? CORE : opts.token;
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: `/cp/v1${path}`,
        method,
        headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) },
      },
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

beforeAll(async () => {
  let now = 1_000;
  const service = new TicketService(new MemoryTicketStore(), async (t) => ["acme", "beta"].includes(t), () => ++now, async (t, kind) => void told.push({ id: t.id, kind, to: t.requester }));
  const app = express();
  app.use(express.json());
  const router = express.Router();
  router.use(authenticate(tokens));
  router.use("/tickets", createTicketsRouter(service));
  router.use("/commerce", createCustomerTicketsRouter(service));
  app.use("/cp/v1", router);
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const open = (tenant: string, title: string, by = "lucia@acme.example") =>
  call("POST", `/commerce/tenants/${tenant}/tickets`, { body: { title, description: `Detalle de la incidencia: ${title}`, category: "technical", requestedBy: by } });

describe("soporte desde el panel de la empresa", () => {
  it("solo el token del Core (commerce:support o commerce:purchase); el del equipo no", async () => {
    expect((await call("GET", "/commerce/tenants/acme/tickets", { token: null })).status).toBe(401);
    expect((await call("GET", "/commerce/tenants/acme/tickets", { token: TEAM })).status).toBe(403);
    expect((await call("GET", "/commerce/tenants/acme/tickets", { token: CORE_SUPPORT })).status).toBe(200);
    expect((await call("GET", "/commerce/tenants/ACME!/tickets")).status).toBe(400);
  });

  it("valida entradas: título, descripción, categoría y quién la abre", async () => {
    expect((await call("POST", "/commerce/tenants/acme/tickets", { body: { title: "x", description: "corta", requestedBy: "lucia@acme.example" } })).status).toBe(400);
    expect((await call("POST", "/commerce/tenants/acme/tickets", { body: { title: "No carga", description: "La agenda no carga desde ayer", category: "otra", requestedBy: "lucia@acme.example" } })).status).toBe(400);
    expect((await call("POST", "/commerce/tenants/acme/tickets", { body: { title: "No carga", description: "La agenda no carga desde ayer", requestedBy: "no-es-correo" } })).status).toBe(400);
    expect((await call("POST", "/commerce/tenants/acme/tickets", { body: { title: "No carga", description: "La agenda no carga desde ayer", requestedBy: "lucia@acme.example", priority: "urgent" } })).status).toBe(400);
    expect((await open("noexiste", "Empresa inexistente")).status).toBe(404);
  });

  it("ciclo completo: la empresa abre, el equipo responde (y anota en privado), la empresa contesta y reabre", async () => {
    const c = await open("acme", "No se envían las facturas");
    expect(c.status).toBe(201);
    const id = c.json.ticket.id;
    expect(c.json.ticket).toEqual(expect.objectContaining({ title: "No se envían las facturas", category: "technical", status: "open" }));
    expect(c.json.ticket).not.toHaveProperty("assignee");
    expect(c.json.ticket).not.toHaveProperty("priority");
    expect(told).toContainEqual({ id, kind: "received", to: "lucia@acme.example" });

    // El equipo: nota interna, respuesta pública y espera de respuesta
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Revisar el proveedor SMTP del cliente", internal: true } });
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "¿Nos confirmas el correo de envío configurado?" } });
    await call("POST", `/tickets/${id}/status`, { token: TEAM, body: { status: "waiting_customer" } });

    const d = await call("GET", `/commerce/tenants/acme/tickets/${id}`);
    expect(d.status).toBe(200);
    expect(JSON.stringify(d.json)).not.toMatch(/SMTP del cliente|agente-ana/);
    expect(d.json.timeline.map((e: any) => [e.kind, e.author])).toEqual([
      ["created", "customer"],
      ["comment", "support"],
      ["status", "support"],
    ]);

    // La empresa contesta: vuelve a «en curso» (el equipo tiene que actuar)
    const r = await call("POST", `/commerce/tenants/acme/tickets/${id}/comments`, { body: { text: "Es facturas@acme.example", requestedBy: "lucia@acme.example" } });
    expect(r.status).toBe(201);
    expect(r.json.ticket.status).toBe("in_progress");
    expect(r.json.timeline.at(-2)).toMatchObject({ kind: "comment", author: "customer", text: "Es facturas@acme.example" });

    // Resuelta: responder ya no vale; reabrir con motivo, sí
    await call("POST", `/tickets/${id}/status`, { token: TEAM, body: { status: "resolved", comment: "Corregido el remitente" } });
    expect((await call("POST", `/commerce/tenants/acme/tickets/${id}/comments`, { body: { text: "Gracias", requestedBy: "lucia@acme.example" } })).status).toBe(409);
    const re = await call("POST", `/commerce/tenants/acme/tickets/${id}/reopen`, { body: { reason: "Sigue fallando con los abonos", requestedBy: "lucia@acme.example" } });
    expect(re.status).toBe(200);
    expect(re.json.ticket.status).toBe("open");
    expect(told.filter((t) => t.id === id).map((t) => t.kind)).toEqual(["received", "replied", "customer_reply", "resolved", "reopened"]); // la respuesta de la empresa avisa al equipo (no a la empresa)
    // Una abierta no se «reabre»
    expect((await call("POST", `/commerce/tenants/acme/tickets/${id}/reopen`, { body: { reason: "Otra vez", requestedBy: "lucia@acme.example" } })).status).toBe(409);
  });

  it("aislamiento: cada empresa ve solo las suyas; la de otra se comporta como inexistente", async () => {
    const a = (await open("acme", "Incidencia de Acme")).json.ticket.id;
    const b = (await open("beta", "Incidencia de Beta", "pablo@beta.example")).json.ticket.id;
    const listA = (await call("GET", "/commerce/tenants/acme/tickets")).json.tickets.map((t: any) => t.id);
    const listB = (await call("GET", "/commerce/tenants/beta/tickets")).json.tickets.map((t: any) => t.id);
    expect(listA).toContain(a);
    expect(listA).not.toContain(b);
    expect(listB).toEqual([b]);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${b}`)).status).toBe(404);
    expect((await call("POST", `/commerce/tenants/acme/tickets/${b}/comments`, { body: { text: "Hola", requestedBy: "lucia@acme.example" } })).status).toBe(404);
    expect((await call("POST", `/commerce/tenants/acme/tickets/${b}/reopen`, { body: { reason: "Reabrir", requestedBy: "lucia@acme.example" } })).status).toBe(404);
  });
});

describe("soporte con la empresa en solo lectura o suspendida", () => {
  it("abrir, responder y reabrir siguen permitidos; mezclados con otra escritura, no", async () => {
    const { isSessionPath } = await import("./_core/tenantRegistry/tenantMiddleware");
    for (const p of ["support.open", "support.reply", "support.reopen"]) expect(isSessionPath(`/api/trpc/${p}`), p).toBe(true);
    expect(isSessionPath("/api/trpc/support.open,crm.clients.create")).toBe(false);
  });
});

describe("soporte de la empresa: caso de cinco mensajes y datos para la presentación (sintéticos)", () => {
  it("cinco mensajes públicos con el último del equipo y estado abierta: el servidor da estado, último autor y fecha; sin notas ni equipo", async () => {
    const c = await open("acme", "Caso de cinco mensajes");
    const id = c.json.ticket.id; // mensaje 1: la alta (empresa)
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Recibido, lo miramos" } }); // 2: equipo
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Nota privada: sospecho del proveedor", internal: true } });
    await call("POST", `/commerce/tenants/acme/tickets/${id}/comments`, { body: { text: "Gracias, quedo atenta", requestedBy: "lucia@acme.example" } }); // 3: empresa
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "Seguimos con ello" } }); // 4: equipo
    await call("POST", `/tickets/${id}/comments`, { token: TEAM, body: { text: "¿Puedes enviarnos el identificador de la factura?" } }); // 5: equipo, pide datos
    const d = await call("GET", `/commerce/tenants/acme/tickets/${id}`);
    expect(d.status).toBe(200);
    const msgs = d.json.timeline.filter((e: any) => e.kind === "created" || e.kind === "comment");
    expect(msgs.map((e: any) => e.author)).toEqual(["customer", "support", "customer", "support", "support"]);
    expect(JSON.stringify(d.json)).not.toMatch(/Nota privada|proveedor|agente-ana/);
    // El estado real no cambia solo porque el equipo escriba: sigue «open» (el panel no debe llamarlo «Recibida»)
    expect(d.json.ticket.status).toBe("open"); // exactamente el caso de Several: el estado sigue «open» aunque el equipo ya respondió
    expect(d.json.ticket.lastPublicBy).toBe("team");
    expect(typeof d.json.ticket.lastTeamReplyAt).toBe("number");
    expect(typeof d.json.ticket.lastCustomerReplyAt).toBe("number");
    expect(d.json.ticket).not.toHaveProperty("assignee");
    expect(d.json.ticket).not.toHaveProperty("priority");
    // Aislamiento: otra empresa no ve nada de esta incidencia
    expect((await call("GET", `/commerce/tenants/beta/tickets/${id}`)).status).toBe(404);
    const beta = await call("GET", "/commerce/tenants/beta/tickets");
    expect(JSON.stringify(beta.json)).not.toMatch(/Caso de cinco mensajes/);
    // El listado resume lo mismo (sin nombres)
    const list = await call("GET", "/commerce/tenants/acme/tickets");
    const row = list.json.tickets.find((t: any) => t.id === id);
    expect(row).toMatchObject({ lastPublicBy: "team" });
    expect(row).not.toHaveProperty("assignee");
  });
});

describe("soporte de la empresa: confirmar la resolución y valorar el servicio", () => {
  const resolvedTicket = async (tenant = "acme") => {
    const c = await open(tenant, "Para confirmar y valorar");
    const id = c.json.ticket.id;
    await call("POST", `/tickets/${id}/status`, { token: TEAM, body: { status: "resolved", comment: "Listo" } });
    return id as number;
  };
  const confirm = (tenant: string, id: number) => call("POST", `/commerce/tenants/${tenant}/tickets/${id}/confirm`, { body: { requestedBy: "lucia@acme.example" } });
  const rate = (tenant: string, id: number, body: unknown) => call("POST", `/commerce/tenants/${tenant}/tickets/${id}/rate`, { body: { requestedBy: "lucia@acme.example", ...(body as object) } });

  it("solo se confirma una incidencia resuelta; es idempotente, aislada, cierra la incidencia y no avisa por correo", async () => {
    const abierta = (await open("acme", "Aún abierta")).json.ticket.id;
    expect((await confirm("acme", abierta)).status).toBe(409);
    const id = await resolvedTicket();
    const avisos = told.length;
    const a = await confirm("acme", id);
    expect(a.status).toBe(201);
    expect(a.json.ticket.status).toBe("closed"); // confirmar cierra la incidencia
    expect(a.json.resolution).toMatchObject({ confirmedAt: expect.any(Number), rating: null });
    const b = await confirm("acme", id);
    expect(b.status).toBe(200); // repetir no duplica
    expect(b.json.resolution.confirmedAt).toBe(a.json.resolution.confirmedAt);
    expect((await call("POST", `/commerce/tenants/acme/tickets/${id}/reopen`, { body: { reason: "Quiero reabrirla", requestedBy: "lucia@acme.example" } })).status).toBe(409); // cerrada: no se reabre
    expect(told.length).toBe(avisos); // ningún aviso nuevo
    expect((await confirm("beta", id)).status).toBe(404); // otra empresa: inexistente
    const d = await call("GET", `/commerce/tenants/acme/tickets/${id}`);
    expect(d.json.resolution.confirmedAt).toBe(a.json.resolution.confirmedAt);
    expect(JSON.stringify(d.json.timeline)).not.toMatch(/confirmada por la empresa/i); // el marcador no sale en el historial público
    expect(d.json.resolution).not.toHaveProperty("confirmedBy"); // sin identidades
    // el equipo sí lo ve, como evento interno
    const eq = await call("GET", `/tickets/${id}`, { token: TEAM });
    expect(eq.json.events.some((e: any) => e.internal && /Resolución confirmada/.test(e.comment ?? ""))).toBe(true);
  });

  it("valoración: 1 a 5, solo resuelta o cerrada, una por ciclo, comentario opcional, aislada y sin envíos simultáneos duplicados", async () => {
    const id = await resolvedTicket();
    expect((await rate("acme", id, { score: 0 })).status).toBe(400);
    expect((await rate("acme", id, { score: 6 })).status).toBe(400);
    expect((await rate("acme", id, { score: 4.5 })).status).toBe(400);
    expect((await rate("beta", id, { score: 5 })).status).toBe(404);
    const abierta = (await open("acme", "Sin resolver")).json.ticket.id;
    expect((await rate("acme", abierta, { score: 5 })).status).toBe(409);
    // dos valoraciones a la vez: solo una se guarda
    const [x, y] = await Promise.all([rate("acme", id, { score: 5, comment: "Muy bien atendidos" }), rate("acme", id, { score: 1 })]);
    expect([x.status, y.status].sort()).toEqual([201, 409]);
    const ganadora = x.status === 201 ? x : y;
    expect(ganadora.json.resolution.rating).toMatchObject({ score: expect.any(Number) });
    expect((await rate("acme", id, { score: 3 })).status).toBe(409);
    const d = await call("GET", `/commerce/tenants/acme/tickets/${id}`);
    expect(d.json.resolution.rating.score).toBe(ganadora.json.resolution.rating.score);
    expect(JSON.stringify(d.json)).not.toMatch(/agente-ana|Valoración \d\/5/); // ni identidades ni el texto interno
    // cerrada por el equipo: la valoración ya existente se conserva y no se duplica
    await call("POST", `/tickets/${id}/status`, { token: TEAM, body: { status: "closed" } });
    expect((await confirm("acme", id)).status).toBe(409); // cerrada por el equipo sin confirmación de la empresa
    expect((await rate("acme", id, { score: 2 })).status).toBe(409);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${id}`)).json.resolution.rating).not.toBeNull();
  });

  it("reapertura coherente: la confirmación y la valoración son del ciclo; al reabrir se vacían y al resolver de nuevo se puede valorar otra vez", async () => {
    const id = await resolvedTicket();
    expect((await rate("acme", id, { score: 2, comment: "Sigue fallando" })).status).toBe(201);
    const re = await call("POST", `/commerce/tenants/acme/tickets/${id}/reopen`, { body: { reason: "Vuelve a fallar", requestedBy: "lucia@acme.example" } });
    expect(re.status).toBe(200);
    const abierta = await call("GET", `/commerce/tenants/acme/tickets/${id}`);
    expect(abierta.json.resolution).toEqual({ confirmedAt: null, rating: null });
    expect((await confirm("acme", id)).status).toBe(409);
    expect((await rate("acme", id, { score: 5 })).status).toBe(409);
    await call("POST", `/tickets/${id}/status`, { token: TEAM, body: { status: "resolved", comment: "Corregido de verdad" } });
    expect((await call("GET", `/commerce/tenants/acme/tickets/${id}`)).json.resolution).toEqual({ confirmedAt: null, rating: null });
    expect((await confirm("acme", id)).status).toBe(201);
    expect((await call("GET", `/commerce/tenants/acme/tickets/${id}`)).json.ticket.status).toBe("closed");
    expect((await rate("acme", id, { score: 5, comment: "Ahora sí" })).status).toBe(201);
    // el estado de actividad pública no se ve alterado por los marcadores internos
    expect((await call("GET", `/commerce/tenants/acme/tickets/${id}`)).json.ticket.lastPublicBy).toBe("customer");
  });
});
