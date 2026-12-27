/**
 * Tickets de soporte contra MySQL real (opt-in con REGISTRY_TEST_DATABASE_URL; ejecutar en serie).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { MysqlTicketStore, TicketService } from "./_core/support/tickets";

const url = process.env.REGISTRY_TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d("tickets de soporte (MySQL)", () => {
  let pool: mysql.Pool;
  let svc: TicketService;

  beforeAll(async () => {
    pool = mysql.createPool({ uri: url!, multipleStatements: true, connectionLimit: 2 });
    await pool.query("DROP TABLE IF EXISTS support_ticket_events, support_tickets");
    await pool.query("CREATE TABLE IF NOT EXISTS registry_meta (k VARCHAR(64) PRIMARY KEY, v VARCHAR(255) NOT NULL)");
    await pool.query("INSERT IGNORE INTO registry_meta (k, v) VALUES ('schema_version', '0000')");
    const sql = fs.readFileSync(path.resolve(__dirname, "../db/registry/0006_support_tickets.sql"), "utf8");
    await pool.query(sql);
    svc = new TicketService(new MysqlTicketStore(pool), async (t) => t === "acme" || t === "beta");
  });

  afterAll(async () => {
    await pool?.query("DROP TABLE IF EXISTS support_ticket_events, support_tickets");
    await pool?.end();
  });

  it("migración idempotente, ciclo, historial, filtros y aislamiento", async () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../db/registry/0006_support_tickets.sql"), "utf8");
    await pool.query(sql); // segunda ejecución sin error

    const a = await svc.create({ tenantId: "acme", title: "Caída del panel", description: "No abre", priority: "high" }, "crm:agent");
    const b = await svc.create({ tenantId: "beta", title: "Factura", description: "Duplicada 100%_x" }, "crm:agent");
    await svc.assign(a.id, "marta", "crm:agent");
    await svc.setStatus(a.id, "in_progress", "crm:agent");
    await svc.comment(a.id, "Investigando", "crm:agent", { internal: true });
    await svc.setStatus(a.id, "resolved", "crm:agent", "Resuelto");

    const detail = await svc.get(a.id);
    expect(detail.ticket).toMatchObject({ status: "resolved", assignee: "marta" });
    expect(detail.ticket.resolvedAt).toBeTypeOf("number");
    expect(detail.events.map((e) => e.kind)).toEqual(["created", "assignee", "status", "comment", "status"]);
    expect(detail.events[3].internal).toBe(true);

    const acme = await svc.list({ tenantId: "acme" });
    expect(acme.items.map((t) => t.id)).toEqual([a.id]);
    expect(acme.total).toBe(1);
    await expect(svc.get(b.id, { tenantId: "acme" })).rejects.toMatchObject({ code: "not_found" });
    // los comodines LIKE se escapan: "%" no coincide con todo
    expect((await svc.list({ q: "100%_x" })).items.map((t) => t.id)).toEqual([b.id]);
    expect((await svc.list({ q: "%" })).total).toBe(1);
    await expect(svc.create({ tenantId: "nope", title: "x", description: "y" }, "crm:agent")).rejects.toMatchObject({ code: "not_found" });
  });

  it("actividad pública: respuesta nueva, lectura idempotente y respuesta pendiente (SQL real)", async () => {
    const t = await svc.create({ tenantId: "acme", title: "Lectura", description: "Detalle de lectura", requester: "ana@example.com" }, "customer:acme/ana@example.com");
    const act = async () => (await svc.activityOf([(await svc.get(t.id)).ticket])).get(t.id)!;
    expect(await act()).toMatchObject({ awaitingTeam: true, unread: false, lastPublicBy: "customer" });
    const note = await svc.reply(t.id, "interna", "operator:marta", { internal: true });
    expect(note.eventId).toBeGreaterThan(0);
    expect(await act()).toMatchObject({ unread: false, awaitingTeam: true });
    await new Promise((r) => setTimeout(r, 5));
    await svc.reply(t.id, "pública", "operator:marta");
    expect(await act()).toMatchObject({ unread: true, awaitingTeam: false, lastPublicBy: "team" });
    await svc.markRead(t.id, "customer:acme/ana@example.com");
    await svc.markRead(t.id, "customer:acme/ana@example.com");
    expect(await act()).toMatchObject({ unread: false });
    expect((await svc.get(t.id)).events.filter((e) => e.internal && !e.comment && e.toValue === "read")).toHaveLength(1);
    await expect(svc.markRead(t.id, "customer:beta/x@example.com", { tenantId: "beta" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("colas: sin asignar y por responsable se filtran en SQL, con su total", async () => {
    const x = await svc.create({ tenantId: "acme", title: "cola-x", description: "x" }, "crm:agent");
    const y = await svc.create({ tenantId: "acme", title: "cola-y", description: "x" }, "crm:agent");
    await svc.assign(x.id, "operator:sara", "crm:agent");
    const un = await svc.list({ tenantId: "acme", unassigned: true, active: true, q: "cola-" });
    expect(un.items.map((t) => t.id)).toEqual([y.id]);
    const mine = await svc.list({ assignee: "operator:sara", q: "cola-" });
    expect(mine.items.map((t) => t.id)).toEqual([x.id]);
  });
});

d("confirmación y valoración (MySQL): una por ciclo aunque lleguen a la vez", () => {
  let pool: mysql.Pool;
  let svc: TicketService;
  beforeAll(async () => {
    pool = mysql.createPool({ uri: url!, multipleStatements: true, connectionLimit: 6 });
    await pool.query("DROP TABLE IF EXISTS support_ticket_events, support_tickets");
    await pool.query(fs.readFileSync(path.resolve(__dirname, "../db/registry/0006_support_tickets.sql"), "utf8"));
    svc = new TicketService(new MysqlTicketStore(pool), async (t) => t === "acme");
  });
  afterAll(async () => {
    await pool?.query("DROP TABLE IF EXISTS support_ticket_events, support_tickets");
    await pool?.end();
  });
  it("diez valoraciones y diez confirmaciones simultáneas dejan una sola de cada; reabrir y resolver abre ciclo nuevo", async () => {
    const t = await svc.create({ tenantId: "acme", title: "Ciclo", description: "Descripción larga" }, "customer:acme/x@acme.example");
    await svc.setStatus(t.id, "resolved", "crm:agent", "ok");
    const who = "customer:acme/x@acme.example";
    const ratings = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => svc.rateResolution(t.id, (i % 5) + 1, null, who, { tenantId: "acme" })));
    const confirms = await Promise.all(Array.from({ length: 10 }, () => svc.confirmResolution(t.id, who, { tenantId: "acme" }).then((r) => r.created, () => false)));
    expect(ratings.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect(confirms.filter(Boolean).length).toBe(1);
    const [rows] = (await pool.query("SELECT to_value FROM support_ticket_events WHERE ticket_id = ? AND internal = 1 AND (to_value LIKE 'rating:%' OR to_value = 'confirmed')", [t.id])) as unknown as [any[]];
    expect(rows.length).toBe(2);
    expect((await svc.must(t.id, "acme")).status).toBe("closed"); // confirmar cierra
    await expect(svc.setStatus(t.id, "open", who, "Intento de reabrir", "acme")).rejects.toThrow(); // cerrada no se reabre
    const u = await svc.create({ tenantId: "acme", title: "Ciclo 2", description: "Descripción larga" }, who);
    await svc.setStatus(u.id, "resolved", "crm:agent", "ok");
    await svc.rateResolution(u.id, 2, null, who, { tenantId: "acme" });
    await svc.setStatus(u.id, "open", who, "Vuelve a fallar", "acme");
    await svc.setStatus(u.id, "resolved", "crm:agent", "otra vez");
    await svc.rateResolution(u.id, 5, "Ahora sí", who, { tenantId: "acme" });
    const [again] = (await pool.query("SELECT COUNT(*) AS n FROM support_ticket_events WHERE ticket_id = ? AND to_value LIKE 'rating:%'", [u.id])) as unknown as [any[]];
    expect(Number(again[0].n)).toBe(2); // una por ciclo
  }, 60_000);
});
