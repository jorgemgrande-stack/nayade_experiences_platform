/** Adjuntos contra MySQL real (opt-in con REGISTRY_TEST_DATABASE_URL; ejecutar en serie): migración 0024, enlace y aislamiento. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { MysqlTicketStore, TicketService } from "./_core/support/tickets";
import { AttachmentService, MysqlAttachmentStore, attachmentsTableReady } from "./_core/support/attachments";

const url = process.env.REGISTRY_TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 7)]);

d("adjuntos de tickets (MySQL)", () => {
  let pool: mysql.Pool;
  const sql = (f: string) => fs.readFileSync(path.resolve(__dirname, "../db/registry", f), "utf8");
  beforeAll(async () => {
    pool = mysql.createPool({ uri: url!, multipleStatements: true, connectionLimit: 2 });
    await pool.query("DROP TABLE IF EXISTS support_ticket_attachments, support_ticket_events, support_tickets");
    await pool.query("CREATE TABLE IF NOT EXISTS registry_meta (k VARCHAR(64) PRIMARY KEY, v VARCHAR(255) NOT NULL)");
    await pool.query("INSERT IGNORE INTO registry_meta (k, v) VALUES ('schema_version', '0000')");
    await pool.query(sql("0006_support_tickets.sql"));
  });
  afterAll(async () => {
    await pool?.query("DROP TABLE IF EXISTS support_ticket_attachments, support_ticket_events, support_tickets");
    await pool?.end();
  });

  it("sin la migración no se ofrecen; con ella (y repetida) funcionan: subir, pendiente, enlazar, descargar y borrar en cascada", async () => {
    expect(await attachmentsTableReady(pool)).toBe(false);
    await pool.query(sql("0024_support_ticket_attachments.sql"));
    await pool.query(sql("0024_support_ticket_attachments.sql")); // idempotente
    expect(await attachmentsTableReady(pool)).toBe(true);

    const tickets = new TicketService(new MysqlTicketStore(pool), async (t) => ["acme", "beta"].includes(t));
    const files = new AttachmentService(new MysqlAttachmentStore(pool), { initialScan: "skipped" });
    const a = await tickets.create({ tenantId: "acme", title: "a", description: "x" }, "customer:acme/x@example.com");
    const b = await tickets.create({ tenantId: "beta", title: "b", description: "x" }, "customer:beta/x@example.com");
    const up = await files.upload({ id: a.id, tenantId: "acme" }, { name: "captura.png", data: PNG }, "operator:sara");
    expect(up).toMatchObject({ mime: "image/png", sizeBytes: PNG.length, eventId: null });
    expect(await files.list(a.id)).toHaveLength(0); // pendiente
    await expect(files.open(a.id, up.id, { publicOnly: true })).rejects.toMatchObject({ code: "not_found" });
    const ev = await tickets.reply(a.id, "Con adjunto", "operator:sara", { internal: false });
    await expect(files.reserve(a.id, [up.id], "operator:otra")).rejects.toMatchObject({ code: "not_found" });
    await files.reserve(a.id, [up.id], "operator:sara");
    await files.link([up.id], ev.eventId, false, "operator:sara");
    expect(await files.list(a.id, { publicOnly: true })).toHaveLength(1);
    const got = await files.open(a.id, up.id, { tenantId: "acme", publicOnly: true });
    expect(Buffer.compare(got.data, PNG)).toBe(0);
    // aislamiento: otra empresa y otro ticket no lo ven
    await expect(files.open(a.id, up.id, { tenantId: "beta" })).rejects.toMatchObject({ code: "not_found" });
    await expect(files.open(b.id, up.id, { tenantId: "beta" })).rejects.toMatchObject({ code: "not_found" });
    // un enlace ya hecho no se reasigna ni cambia de visibilidad por un segundo enlace
    await files.link([up.id], ev.eventId + 99, true, "operator:sara");
    expect((await files.open(a.id, up.id)).internal).toBe(false);
    // los pendientes caducan
    const pend = await files.upload({ id: a.id, tenantId: "acme" }, { name: "x.png", data: PNG }, "operator:sara");
    await pool.query("UPDATE support_ticket_attachments SET created_at = 1 WHERE id = ?", [pend.id]);
    expect(await files.purgePending()).toBe(1);
    // al borrar el ticket se borran sus adjuntos
    await pool.query("DELETE FROM support_tickets WHERE id = ?", [a.id]);
    const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM support_ticket_attachments WHERE ticket_id = ?", [a.id]);
    expect(Number(rows[0].n)).toBe(0);
  });

  it("reserva frente a purga con relojes distintos entre réplicas (MySQL real): o se reserva y sobrevive, o se purga y la reserva falla; nunca un envío con el archivo perdido", async () => {
    const tickets = new TicketService(new MysqlTicketStore(pool), async (t) => t === "acme");
    const T0 = 5_000_000_000;
    const TTL = 24 * 3600_000;
    let wins = 0, losses = 0;
    for (let round = 0; round < 25; round++) {
      const t = await tickets.create({ tenantId: "acme", title: `carrera ${round}`, description: "x" }, "customer:acme/x@example.com");
      // réplica A (reloj atrasado) sube y reserva; réplica B (reloj adelantado) purga a la vez
      const A = new AttachmentService(new MysqlAttachmentStore(pool), () => T0 + TTL - 1000);
      const B = new AttachmentService(new MysqlAttachmentStore(mysql.createPool({ uri: url!, connectionLimit: 2 })), () => T0 + TTL + 1000);
      const f = await new AttachmentService(new MysqlAttachmentStore(pool), () => T0).upload({ id: t.id, tenantId: "acme" }, { name: `r${round}.png`, data: PNG }, "u");
      const [res] = await Promise.allSettled([A.reserve(t.id, [f.id], "u"), B.purgePending()]);
      const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT id FROM support_ticket_attachments WHERE id = ?", [f.id]);
      if (res.status === "fulfilled") {
        wins++;
        expect(rows).toHaveLength(1); // reservado: la purga no pudo borrarlo
        expect(await A.link([f.id], 1000 + round, false, "u")).toBe(1);
      } else {
        losses++;
        expect(res.reason).toMatchObject({ code: expect.stringMatching(/^(not_found|expired)$/) }); // purgado antes: error claro, no archivo perdido
      }
    }
    expect(wins + losses).toBe(25);
  });

  it("cola de análisis con varias réplicas (MySQL real): cada archivo lo reclama UNA réplica; el veredicto se anota y el reintento respeta la espera", async () => {
    const tickets = new TicketService(new MysqlTicketStore(pool), async (t) => t === "acme");
    const t = await tickets.create({ tenantId: "acme", title: "av", description: "x" }, "customer:acme/x@example.com");
    const poolB = mysql.createPool({ uri: url!, connectionLimit: 3 });
    const A = new AttachmentService(new MysqlAttachmentStore(pool));
    const B = new AttachmentService(new MysqlAttachmentStore(poolB));
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) ids.push((await A.upload({ id: t.id, tenantId: "acme" }, { name: `av${i}.png`, data: PNG }, "u")).id);
    const sa = A.scanStore(), sb = B.scanStore();
    const now = Date.now();
    const [x, y] = await Promise.all([sa.claim(5, now, 60_000), sb.claim(5, now, 60_000)]);
    const all = [...x, ...y].map((j) => j.id);
    expect(new Set(all).size).toBe(all.length); // sin solapes entre réplicas
    expect(all.length).toBeGreaterThanOrEqual(8 - 2); // lo reclamable entre ambas (los bloqueos se saltan, no se esperan)
    // el lease impide reclamar de nuevo lo ya tomado
    expect((await sa.claim(10, now + 1000, 60_000)).map((j) => j.id).filter((i) => all.includes(i))).toEqual([]);
    // veredictos: limpio, bloqueado y reintento
    await sa.finish(x[0].id, "clean", null, now);
    await sb.finish(y[0].id, "blocked", "Eicar-Test-Signature", now);
    await sa.retryLater(x[1].id, now + 5000, "caido", now);
    const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT id, scan_status, scan_detail, scan_attempts FROM support_ticket_attachments WHERE id IN (?, ?, ?)", [x[0].id, y[0].id, x[1].id]);
    const by = Object.fromEntries(rows.map((r) => [Number(r.id), r]));
    expect(by[x[0].id].scan_status).toBe("clean");
    expect(by[y[0].id]).toMatchObject({ scan_status: "blocked", scan_detail: "Eicar-Test-Signature" });
    expect(by[x[1].id]).toMatchObject({ scan_status: "pending", scan_detail: "caido" });
    expect(Number(by[x[1].id].scan_attempts)).toBe(1);
    // reintento: antes de la hora no se reclama; después sí
    expect((await sa.claim(10, now + 2000, 60_000)).map((j) => j.id)).not.toContain(x[1].id);
    expect((await sa.claim(10, now + 6000, 60_000)).map((j) => j.id)).toContain(x[1].id);
    // un finalizado no vuelve a cambiar por una réplica rezagada
    await sb.finish(x[0].id, "blocked", "tarde", now);
    expect((await A.list(t.id)).length).toBe(0); // (pendientes sin enviar no se listan)
    const [again] = await pool.query<mysql.RowDataPacket[]>("SELECT scan_status FROM support_ticket_attachments WHERE id = ?", [x[0].id]);
    expect(again[0].scan_status).toBe("clean");
    await poolB.end();
  });

  it("purga con varias réplicas a la vez: borra registro y contenido de los caducados, respeta lo enviado y lo reciente, sin errores", async () => {
    const tickets = new TicketService(new MysqlTicketStore(pool), async (t) => t === "acme");
    const t = await tickets.create({ tenantId: "acme", title: "p", description: "x" }, "customer:acme/x@example.com");
    const r1 = new AttachmentService(new MysqlAttachmentStore(pool));
    const r2 = new AttachmentService(new MysqlAttachmentStore(mysql.createPool({ uri: url!, connectionLimit: 2 })));
    const old = [] as number[];
    for (let i = 0; i < 4; i++) old.push((await r1.upload({ id: t.id, tenantId: "acme" }, { name: `o${i}.png`, data: PNG }, "u")).id);
    const sent = await r1.upload({ id: t.id, tenantId: "acme" }, { name: "s.png", data: PNG }, "u");
    const ev = await tickets.reply(t.id, "enviado", "operator:sara", { internal: false });
    await r1.reserve(t.id, [sent.id], "u");
    await r1.link([sent.id], ev.eventId, false, "u");
    const fresh = await r1.upload({ id: t.id, tenantId: "acme" }, { name: "f.png", data: PNG }, "u");
    await pool.query(`UPDATE support_ticket_attachments SET created_at = 1 WHERE id IN (${old.join(",")}, ${sent.id})`); // el enviado también «antiguo»
    const res = await Promise.all([r1.purgePending(), r2.purgePending(), r1.purgePending()]);
    expect(res.reduce((a, b) => a + b, 0)).toBe(4);
    const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT id, event_id, LENGTH(data) AS n FROM support_ticket_attachments WHERE ticket_id = ? ORDER BY id", [t.id]);
    expect(rows.map((x) => Number(x.id))).toEqual([sent.id, fresh.id]); // los caducados desaparecen con su contenido
    expect(Number(rows[0].n)).toBe(PNG.length); // lo enviado conserva su archivo
  });

  it("solicitud de retirada (MySQL): restringe, una sola pendiente, resolución atómica y carrera aceptar/rechazar", async () => {
    await pool.query(sql("0024_support_ticket_attachments.sql"));
    const tickets = new TicketService(new MysqlTicketStore(pool), async (t) => t === "acme");
    const files = new AttachmentService(new MysqlAttachmentStore(pool), { initialScan: "skipped" });
    const a = await tickets.create({ tenantId: "acme", title: "w", description: "x" }, "customer:acme/lucia@acme.example");
    const up = await files.upload({ id: a.id, tenantId: "acme" }, { name: "doc.png", data: PNG }, "customer:acme/lucia@acme.example");
    const ev = await tickets.reply(a.id, "Adjunto", "customer:acme/lucia@acme.example", { internal: false });
    await files.reserve(a.id, [up.id], "customer:acme/lucia@acme.example");
    await files.link([up.id], ev.eventId, false, "customer:acme/lucia@acme.example");
    await expect(files.requestWithdraw(a.id, up.id, "customer:otra/x@y.example", "Motivo suficiente", { tenantId: "beta" })).rejects.toMatchObject({ code: "not_found" });
    await files.requestWithdraw(a.id, up.id, "customer:acme/lucia@acme.example", "Lo envié por error", { tenantId: "acme" });
    await expect(files.requestWithdraw(a.id, up.id, "customer:acme/lucia@acme.example", "Otra vez por favor", { tenantId: "acme" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(files.open(a.id, up.id, { tenantId: "acme" })).rejects.toMatchObject({ code: "restricted" });
    expect((await files.open(a.id, up.id, { exceptionalAccess: true })).data.length).toBe(PNG.length); // el contenido se conserva
    expect(await files.pendingRequests()).toHaveLength(1);
    // dos resoluciones a la vez: solo una prospera
    const r = await Promise.allSettled([files.resolveRequest(a.id, up.id, "crm:a", "accept", ""), files.resolveRequest(a.id, up.id, "crm:b", "reject", "Motivo del rechazo")]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const [row] = (await pool.query<any[]>("SELECT wreq_state, withdrawn_at, data IS NULL AS gone FROM support_ticket_attachments WHERE id = ?", [up.id]))[0] as any[];
    expect(["accepted", "rejected"]).toContain(row.wreq_state);
    expect(Number(row.gone)).toBe(row.wreq_state === "accepted" ? 1 : 0); // rechazada: el contenido sigue; aceptada: borrado (nunca mezclado)
    expect(await files.pendingRequests()).toHaveLength(0);
  });
});
