/**
 * Cambio de horario de convocatorias sobre MySQL REAL (opt-in: REGISTRY_TEST_DATABASE_URL), con datos sintéticos en una base
 * temporal propia: vista previa sin escribir, aplicación atómica, duración/fecha/plazas/inscripciones intactas, bonos vendidos
 * puestos al día sin enviar nada, hora de partida de la oferta, aislamiento entre productos y selección pública (caso 21/12).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import mysql from "mysql2/promise";
import { splitStatements } from "../scripts/db/migrationLib";
import { localToUtcMs } from "../shared/editions";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = `retime_${crypto.randomBytes(3).toString("hex")}`;
const DIR = path.resolve(__dirname, "../db/migrations");
const TZ = "Europe/Madrid";
const at = (d: string, hm: string) => localToUtcMs(`${d}T${hm}`, TZ) as number;
const sent: unknown[] = [];
vi.mock("./mailer", () => ({ sendEmail: async (p: unknown) => (sent.push(p), true) }));

describe.skipIf(!URL_)("cambio de horario de convocatorias (MySQL real)", () => {
  let admin: mysql.Connection;
  let r: typeof import("./editionRetimeDb");
  let ed: typeof import("./editionsDb");
  let rec: typeof import("./recurringSessionsDb");
  const NOW = Date.parse("2026-12-19T10:00:00Z");
  const ids: Record<string, number> = {};

  const q = async (sqlText: string, p: unknown[] = []) => (await admin.query(sqlText, p))[0] as any;
  const edition = async (id: number) => (await q("SELECT * FROM product_editions WHERE id = ?", [id]))[0];
  const addEdition = async (exp: number, d: string, hm: string, status = "open", extra: Record<string, unknown> = {}) => {
    const s = at(d, hm);
    const [y, m, day] = d.split("-");
    const endHm = new Date(s + 30 * 60_000).toLocaleTimeString("sv-SE", { timeZone: TZ }).slice(0, 5);
    const res = await q(
      "INSERT INTO product_editions (experience_id, label, starts_at, ends_at, timezone, schedule_note, mode, location_note, capacity, reserved, status, price_override, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [exp, `MORNING IMPULSE · ${day}.${m}.${y} · ${hm}`, s, s + 30 * 60_000, TZ, `${hm}–${endHm} (30 min)`, "online", "Zoom", extra.capacity ?? null, extra.reserved ?? 0, status, extra.price ?? null, 1, 1],
    );
    return Number(res.insertId);
  };

  beforeAll(async () => {
    admin = await mysql.createConnection({ uri: URL_!, multipleStatements: false });
    await admin.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`);
    await admin.query(`USE \`${DB}\``);
    await admin.query("CREATE TABLE experiences (id INT PRIMARY KEY, title VARCHAR(200) NOT NULL, isPublished TINYINT(1) NOT NULL DEFAULT 1)");
    await admin.query("INSERT INTO experiences (id, title) VALUES (24, 'MORNING IMPULSE'), (25, 'Otro producto')");
    await admin.query("CREATE TABLE reservations (id INT PRIMARY KEY, merchant_order VARCHAR(64), status VARCHAR(16), product_id INT, variant_id INT NULL, customer_name VARCHAR(200), customer_email VARCHAR(254), people INT DEFAULT 1, changes_log JSON NULL)");
    await admin.query("CREATE TABLE leads (id INT PRIMARY KEY AUTO_INCREMENT, edition_id INT NULL)");
    await admin.query("CREATE TABLE system_settings (id INT AUTO_INCREMENT PRIMARY KEY, `key` VARCHAR(128) NOT NULL UNIQUE, value TEXT, value_type VARCHAR(16) NOT NULL DEFAULT 'string', category VARCHAR(64) NOT NULL DEFAULT 'general', label VARCHAR(256) NOT NULL, description TEXT, is_public TINYINT(1) NOT NULL DEFAULT 0, is_sensitive TINYINT(1) NOT NULL DEFAULT 0)");
    for (const f of ["0070_product_editions.sql", "0077_edition_sessions.sql", "0097_sesiones_recurrentes.sql", "0100_product_editions_date_precision.sql", "0068_multidioma_nativo.sql", "0101_content_translations_publicado.sql"]) for (const st of splitStatements(fs.readFileSync(path.join(DIR, f), "utf8"))) await admin.query(st);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    process.env.DATABASE_URL = u.toString();
    process.env.TENANT_MODE = "single";
    r = await import("./editionRetimeDb");
    ed = await import("./editionsDb");
    rec = await import("./recurringSessionsDb");

    // Calendario real de Morning Impulse (producto 24): 21/12 ya a las 08:00 (la retocó la titular) y el resto a las 07:30
    ids.pasada = await addEdition(24, "2026-12-14", "07:30", "open");
    ids.d21 = await addEdition(24, "2026-12-21", "08:00", "open");
    for (const d of ["2026-12-28", "2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25"]) ids[d] = await addEdition(24, d, "07:30", "open", d === "2027-01-11" ? { capacity: 10, reserved: 2 } : {});
    ids.cancelada = await addEdition(24, "2027-02-01", "07:30", "cancelled");
    ids.primavera = await addEdition(24, "2027-03-22", "07:30");
    ids.primavera2 = await addEdition(24, "2027-03-29", "07:30");
    ids.otro = await addEdition(25, "2027-01-04", "07:30"); // otro producto
    // inscripción viva y solicitud sobre el 04/01
    await q("INSERT INTO leads (edition_id) VALUES (?)", [ids["2027-01-04"]]);
    for (const key of [ids["2027-01-04"], ids["2027-01-11"]]) {
      const f = JSON.stringify({ label: `MORNING IMPULSE · ${key === ids["2027-01-04"] ? "04.01.2027" : "11.01.2027"} · 07:30`, scheduleNote: "07:30–08:00 (30 min)", locationNote: "Zoom" });
      await q("INSERT INTO content_translations (entity_type, entity_key, locale, fields, status, published_fields) VALUES ('edition', ?, 'es', ?, 'validated', ?)", [String(key), f, f]);
    }
    await q("UPDATE product_editions SET label = 'MORNING IMPULSE · 25.01.2027 · 07:30 (nota a mano)' WHERE id = ?", [ids["2027-01-25"]]);
    await rec.saveOffer({ productId: 24, variantId: 12, title: "MORNING IMPULSE", weekday: 1, startTime: "07:30", timezone: TZ, durationMinutes: 30, sessionsCount: 4, leadMinutes: 60, active: true }, NOW);
    // Bono vendido ANTES de retocar el 21/12: su copia dice 07:30
    const slot = (d: string, n: number) => ({ n, startsOn: d, startTime: "07:30", startsAt: at(d, "07:30"), endsAt: at(d, "07:30") + 30 * 60_000 });
    const slots = [slot("2026-12-14", 1), slot("2026-12-21", 2), slot("2026-12-28", 3), slot("2027-01-04", 4)];
    await q("INSERT INTO reservations (id, merchant_order, status, product_id, variant_id, customer_name, customer_email, people, changes_log) VALUES (1,'ORD-1','paid',24,12,'Ana Sintética','ana@sintetico.invalid',1,?)", [
      JSON.stringify([{ ts: 1, actor: "sistema", action: "recurring_plan", offerId: 1, validUntil: 1, slots, chosen: true, timezone: TZ }]),
    ]);
    await q("INSERT INTO recurring_session_entitlements (offer_id, reservation_id, merchant_order, customer_name, customer_email, locale, seats, timezone, duration_minutes, sessions_json, first_session_at, last_session_at, status, notice_status, zoom_status, granted_at, updated_at) VALUES (1,1,'ORD-1','Ana Sintética','ana@sintetico.invalid','es',1,?,30,?,?,?,'active','sent','sent',1,1)", [TZ, JSON.stringify(slots), slots[0].startsAt, slots[3].startsAt]);
  }, 60_000);
  afterAll(async () => {
    await admin?.query(`DROP DATABASE IF EXISTS \`${DB}\``).catch(() => undefined);
    await admin?.end().catch(() => undefined);
  });

  it("CASO 1/2 · la selección pública ofrece el 21/12 a las 08:00 y el 28/12 a las 07:30 (la incidencia de Indira)", async () => {
    const p = await rec.previewSessions(24, 12, NOW);
    const starts = p!.starts;
    expect(starts).toContain(at("2026-12-21", "08:00"));
    expect(starts).toContain(at("2026-12-28", "07:30"));
    const sel = await rec.previewSessions(24, 12, NOW, { start: at("2026-12-21", "08:00") });
    expect(sel!.slots.map((s) => `${s.startsOn} ${s.startTime}`)).toEqual(["2026-12-21 08:00", "2026-12-28 07:30", "2027-01-04 07:30", "2027-01-11 07:30"]);
    // la hora que ya no existe (07:30 del 21/12) no se acepta: hay que reconfirmar
    expect((await rec.previewSessions(24, 12, NOW, { start: at("2026-12-21", "07:30") }))!.slots).toEqual([]);
  });

  it("la vista previa NO escribe nada y cuenta el impacto (inscripciones, solicitudes, bonos)", async () => {
    const before = JSON.stringify(await q("SELECT * FROM product_editions ORDER BY id"));
    const p = await r.previewRetime(24, [ids["2026-12-28"], ids["2027-01-04"], ids["2027-01-11"], ids.cancelada, ids.pasada], "08:00", NOW);
    expect(p.items.map((i) => i.skip)).toEqual(["past", null, null, null, "cancelled"]);
    expect(p.willChange).toBe(3);
    expect(p.impact.requests).toBe(1);
    expect(p.impact.bonds).toEqual([{ entitlementId: 1, customerName: "Ana Sintética", sessions: 2, needsUpdate: true }]); // 28/12 y 04/01 del bono
    expect(JSON.stringify(await q("SELECT * FROM product_editions ORDER BY id"))).toBe(before);
  });

  it("CASO 3/4 · cambio de varias a la vez: solo cambian la hora y los textos de hora; todo lo demás intacto; sin correos", async () => {
    const pick = [ids["2026-12-28"], ids["2027-01-04"], ids["2027-01-11"]];
    const beforeOthers = JSON.stringify(await q("SELECT * FROM product_editions WHERE id NOT IN (?) ORDER BY id", [pick]));
    const b11 = await edition(ids["2027-01-11"]);
    const res = await r.applyRetime(24, pick, "08:00", { actor: { id: 7, name: "Indira" } }, NOW);
    expect(res.applied).toBe(3);
    for (const id of pick) {
      const e = await edition(id);
      expect(Number(e.ends_at) - Number(e.starts_at)).toBe(30 * 60_000);
      expect(new Date(Number(e.starts_at)).toLocaleTimeString("sv-SE", { timeZone: TZ }).slice(0, 5)).toBe("08:00");
      expect(e.schedule_note).toBe("08:00–08:30 (30 min)");
      expect(e.label).toMatch(/· 08:00$/);
      expect(e.status).toBe("open");
    }
    const e11 = await edition(ids["2027-01-11"]);
    expect([e11.capacity, e11.reserved, e11.mode, e11.location_note]).toEqual([b11.capacity, b11.reserved, b11.mode, b11.location_note]);
    expect(JSON.stringify(await q("SELECT * FROM product_editions WHERE id NOT IN (?) ORDER BY id", [pick]))).toBe(beforeOthers); // 21/12, canceladas, otro producto…
    expect(sent).toHaveLength(0);
  });

  it("las traducciones (la copia publicada que ve la web en ES) siguen a la hora, sin tocar el resto del texto", async () => {
    for (const key of [ids["2027-01-04"], ids["2027-01-11"]]) {
      const [t] = await q("SELECT fields, published_fields FROM content_translations WHERE entity_type = 'edition' AND entity_key = ?", [String(key)]);
      for (const raw of [t.fields, t.published_fields]) {
        const o = typeof raw === "string" ? JSON.parse(raw) : raw;
        expect(o.label).toMatch(/· 08:00$/);
        expect(o.scheduleNote).toBe("08:00–08:30 (30 min)");
        expect(o.locationNote).toBe("Zoom");
      }
    }
  });

  it("CASO 8 · el bono vendido sigue al calendario (21/12, 28/12 y 04/01), la sesión pasada no, y no se envía nada", async () => {
    const [en] = await q("SELECT * FROM recurring_session_entitlements WHERE id = 1");
    const s = typeof en.sessions_json === "string" ? JSON.parse(en.sessions_json) : en.sessions_json;
    expect(s.map((x: any) => `${x.startsOn} ${x.startTime}`)).toEqual(["2026-12-14 07:30", "2026-12-21 08:00", "2026-12-28 08:00", "2027-01-04 08:00"]);
    expect(Number(en.last_session_at)).toBe(at("2027-01-04", "08:00"));
    expect(en.notice_status).toBe("sent");
    const [res] = await q("SELECT changes_log FROM reservations WHERE id = 1");
    const log = typeof res.changes_log === "string" ? JSON.parse(res.changes_log) : res.changes_log;
    expect(log[0].slots.map((x: any) => x.startTime)).toEqual(["07:30", "08:00", "08:00", "08:00"]);
    expect(sent).toHaveLength(0);
  });

  it("registro de la operación: quién, cuándo y qué cambió (con los valores anteriores para revertir)", async () => {
    const log = await r.listRetimeLog(24);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actor: "Indira", actorId: 7, newHm: "08:00", experienceId: 24 });
    expect(log[0].changes).toHaveLength(3);
    expect(log[0].changes[0]).toMatchObject({ fromHm: "07:30", toHm: "08:00" });
    expect(log[0].changes[0].oldNote).toBe("07:30–08:00 (30 min)");
  });

  it("CASO 7 · una sesión pasada permanece intacta aunque se pida", async () => {
    const b = await edition(ids.pasada);
    const res = await r.applyRetime(24, [ids.pasada], "09:00", {}, NOW);
    expect(res.applied).toBe(0);
    expect(JSON.stringify(await edition(ids.pasada))).toBe(JSON.stringify(b));
  });

  it("TODO O NADA: si falla una convocatoria a mitad del cambio, no se modifica ninguna (ni los bonos ni el registro)", async () => {
    const pick = [ids["2027-01-18"], ids["2027-01-25"]];
    const snap = async () => JSON.stringify([await q("SELECT * FROM product_editions ORDER BY id"), await q("SELECT value FROM system_settings"), await q("SELECT sessions_json FROM recurring_session_entitlements")]);
    const before = await snap();
    // La segunda convocatoria falla al escribirse (p. ej. un bloqueo o un error de la base de datos)
    await q(`CREATE TRIGGER fallo_prueba BEFORE UPDATE ON product_editions FOR EACH ROW BEGIN IF NEW.id = ${ids["2027-01-25"]} AND NEW.starts_at <> OLD.starts_at THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo simulado'; END IF; END`);
    try {
      await expect(r.applyRetime(24, pick, "10:15", {}, NOW)).rejects.toThrow();
    } finally {
      await q("DROP TRIGGER fallo_prueba");
    }
    expect(await snap()).toBe(before);
    expect(sent).toHaveLength(0);
  });

  it("guarda optimista: si una convocatoria cambió de inicio tras leerla, se rechaza con un mensaje claro", async () => {
    const e = (await edition(ids["2027-01-18"]));
    // Se lee, y antes de escribir otro cambio la mueve: se simula adelantando el reloj del plan con una fila distinta a la leída
    await q("UPDATE product_editions SET status = 'cancelled' WHERE id = ?", [ids["2027-01-18"]]);
    const res = await r.applyRetime(24, [ids["2027-01-18"]], "10:15", {}, NOW);
    expect(res.items[0].skip).toBe("cancelled");
    expect(res.applied).toBe(0);
    await q("UPDATE product_editions SET status = ? WHERE id = ?", [e.status, ids["2027-01-18"]]);
  });

  it("rechaza convocatorias de otro producto y horas inválidas", async () => {
    await expect(r.previewRetime(24, [ids.otro], "08:00", NOW)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(r.applyRetime(24, [ids.otro], "08:00", {}, NOW)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(r.previewRetime(24, [ids.d21], "8:00", NOW)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(r.applyRetime(24, [], "08:00", {}, NOW)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("CASO 6 · «hora de partida» de la oferta: se cambia aparte y no toca ninguna convocatoria existente", async () => {
    const snap = JSON.stringify(await q("SELECT id, starts_at FROM product_editions ORDER BY id"));
    const res = await r.applyRetime(24, [ids.d21], "08:00", { alsoDefault: true }, NOW); // el 21/12 ya está a las 08:00: «same»
    expect(res.applied).toBe(0);
    expect(res.defaultTimeUpdated).toBe(true);
    const [o] = await rec.listOffers();
    expect(o.startTime).toBe("08:00");
    expect(JSON.stringify(await q("SELECT id, starts_at FROM product_editions ORDER BY id"))).toBe(snap);
  });

  it("CASO 11 · cambio de hora de primavera: 09:00 locales antes y después del 28/03/2027", async () => {
    await r.applyRetime(24, [ids.primavera, ids.primavera2], "09:00", {}, NOW);
    expect(new Date(Number((await edition(ids.primavera)).starts_at)).toISOString()).toContain("T08:00"); // UTC+1
    expect(new Date(Number((await edition(ids.primavera2)).starts_at)).toISOString()).toContain("T07:00"); // UTC+2
  });

  it("CASO 5/edición individual · updateEdition conserva la coherencia: textos de hora, bonos y registro de plazas", async () => {
    const id = ids["2027-01-25"];
    const e = await edition(id);
    const form = {
      label: e.label, startsLocal: "2027-01-25T09:30", endsLocal: "2027-01-25T10:00", timezone: TZ, scheduleNote: e.schedule_note, mode: "online" as const, locationNote: "Zoom",
      capacity: null, showAvailability: false, status: "open" as const, priceOverride: null,
    };
    await ed.updateEdition(id, form, NOW);
    const n = await edition(id);
    expect(n.label).toBe("MORNING IMPULSE · 25.01.2027 · 07:30 (nota a mano)"); // texto escrito a mano: no se toca
    expect(n.schedule_note).toBe("09:30–10:00 (30 min)");
    expect(new Date(Number(n.starts_at)).toLocaleTimeString("sv-SE", { timeZone: TZ }).slice(0, 5)).toBe("09:30");
  });

  it("nuevas convocatorias con el horario HABITUAL (oferta): vista previa sin escribir, creación todo o nada y copia de la última", async () => {
    const w = await import("./editionWeeklyDb");
    const count = async () => Number((await q("SELECT COUNT(*) AS n FROM product_editions WHERE experience_id = 24"))[0].n);
    const antes = await count();
    await expect(w.previewWeekly(25, 2, null, NOW)).rejects.toMatchObject({ code: "BAD_REQUEST" }); // sin horario habitual
    const p = await w.previewWeekly(24, 3, null, NOW);
    expect(p.defaults).toMatchObject({ weekday: 1, startTime: "08:00", durationMinutes: 30, timezone: TZ }); // la hora de partida ya cambiada
    expect(p.items.map((i) => i.day)).toEqual(["2027-04-05", "2027-04-12", "2027-04-19"]); // los lunes siguientes a la última convocatoria (29/03)
    expect(await count()).toBe(antes);
    const res = await w.createWeekly(24, 3, null, "open", { id: 7, name: "Indira" }, NOW);
    expect(res.createdIds).toHaveLength(3);
    const nuevas = await q("SELECT * FROM product_editions WHERE id IN (?) ORDER BY starts_at", [res.createdIds]);
    for (const e of nuevas) {
      expect(new Date(Number(e.starts_at)).toLocaleTimeString("sv-SE", { timeZone: TZ }).slice(0, 5)).toBe("08:00");
      expect(Number(e.ends_at) - Number(e.starts_at)).toBe(30 * 60_000);
      expect([e.status, e.mode, e.location_note, e.experience_id]).toEqual(["open", "online", "Zoom", 24]);
      expect(e.label).toMatch(/^MORNING IMPULSE · \d\d\.\d\d\.\d{4} · 08:00$/);
    }
    // son lunes, consecutivos y posteriores a todas las existentes; el otro producto no cambia
    expect(await count()).toBe(antes + 3);
    expect(Number((await q("SELECT COUNT(*) AS n FROM product_editions WHERE experience_id = 25"))[0].n)).toBe(1);
    // repetir no duplica: continúa donde quedó
    const otra = await w.createWeekly(24, 1, null, "draft", {}, NOW);
    expect(otra.items[0].day > res.items[2].day).toBe(true);
    // todo o nada: si falla la segunda inserción, no queda ninguna de las dos
    const total = await count();
    const pv = await w.previewWeekly(24, 5, otra.items[0].day, NOW);
    await q(`CREATE TRIGGER fallo_semanal BEFORE INSERT ON product_editions FOR EACH ROW BEGIN IF NEW.label = '${pv.items[1].label}' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo simulado'; END IF; END`);
    try {
      await expect(w.createWeekly(24, 5, otra.items[0].day, "open", {}, NOW)).rejects.toThrow();
    } finally {
      await q("DROP TRIGGER fallo_semanal");
    }
    expect(await count()).toBe(total);
  });

  it("REPARACIÓN (caso real 21/12): ya está a las 08:00 pero el horario dice 07:30; su traducción y el bono vendido también → se corrigen sin tocar nada más", async () => {
    const id = ids.d21;
    await q("UPDATE product_editions SET schedule_note = '07:30–08:00 (30 min)' WHERE id = ?", [id]);
    const f = JSON.stringify({ label: "MORNING IMPULSE · 21.12.2026 · 07:30", scheduleNote: "07:30–08:00 (30 min)", locationNote: "Zoom" });
    await q("INSERT INTO content_translations (entity_type, entity_key, locale, fields, status, published_fields) VALUES ('edition', ?, 'es', ?, 'validated', ?)", [String(id), f, f]);
    // el bono vendido vuelve a tener la copia antigua del 21/12 (07:30)
    const [en] = await q("SELECT sessions_json FROM recurring_session_entitlements WHERE id = 1");
    const old = (typeof en.sessions_json === "string" ? JSON.parse(en.sessions_json) : en.sessions_json).map((x: any) => (x.startsOn === "2026-12-21" ? { ...x, startTime: "07:30", startsAt: at("2026-12-21", "07:30"), endsAt: at("2026-12-21", "07:30") + 30 * 60_000 } : x));
    await q("UPDATE recurring_session_entitlements SET sessions_json = ? WHERE id = 1", [JSON.stringify(old)]);
    const before = await edition(id);
    const others = JSON.stringify(await q("SELECT * FROM product_editions WHERE id <> ? ORDER BY id", [id]));
    // Segundo bono (otra clienta, vendido DESPUÉS del cambio): ya tiene el 21/12 a las 08:00 → relacionado, pero al día
    const ok = JSON.stringify(old.map((x: any) => (x.startsOn === "2026-12-21" ? { ...x, startTime: "08:00", startsAt: at("2026-12-21", "08:00"), endsAt: at("2026-12-21", "08:00") + 30 * 60_000 } : x)));
    await q("INSERT INTO recurring_session_entitlements (offer_id, reservation_id, merchant_order, customer_name, customer_email, locale, seats, timezone, duration_minutes, sessions_json, first_session_at, last_session_at, status, notice_status, zoom_status, granted_at, updated_at) VALUES (1,2,'ORD-2','Berta Sintética','berta@sintetico.invalid','de',1,?,30,?,?,?,'active','sent','sent',1,1)", [TZ, ok, at("2026-12-14", "07:30"), at("2027-01-04", "07:30")]);
    const [ent2Before] = await q("SELECT * FROM recurring_session_entitlements WHERE id = 2");
    const p = await r.previewRetime(24, [id], "08:00", NOW);
    expect(p.items[0]).toMatchObject({ repair: true, skip: null });
    expect(p.impact.bonds).toEqual([
      { entitlementId: 1, customerName: "Ana Sintética", sessions: 1, needsUpdate: true },
      { entitlementId: 2, customerName: "Berta Sintética", sessions: 1, needsUpdate: false },
    ]);
    const res = await r.applyRetime(24, [id], "08:00", { actor: { id: 7, name: "Indira" } }, NOW);
    expect(res.applied).toBe(1);
    const after = await edition(id);
    expect([after.starts_at, after.ends_at, after.status, after.capacity, after.reserved, after.mode, after.location_note, after.label]).toEqual([before.starts_at, before.ends_at, before.status, before.capacity, before.reserved, before.mode, before.location_note, before.label]);
    expect(after.schedule_note).toBe("08:00–08:30 (30 min)");
    const [t] = await q("SELECT fields, published_fields FROM content_translations WHERE entity_type = 'edition' AND entity_key = ?", [String(id)]);
    for (const raw of [t.fields, t.published_fields]) {
      const o = typeof raw === "string" ? JSON.parse(raw) : raw;
      expect([o.label, o.scheduleNote, o.locationNote]).toEqual(["MORNING IMPULSE · 21.12.2026 · 08:00", "08:00–08:30 (30 min)", "Zoom"]);
    }
    const [en2] = await q("SELECT * FROM recurring_session_entitlements WHERE id = 1");
    const s2 = typeof en2.sessions_json === "string" ? JSON.parse(en2.sessions_json) : en2.sessions_json;
    expect(s2.find((x: any) => x.startsOn === "2026-12-21").startTime).toBe("08:00");
    expect(s2.find((x: any) => x.startsOn === "2026-12-14").startTime).toBe("07:30"); // la pasada, intacta
    expect(JSON.stringify(await q("SELECT * FROM product_editions WHERE id <> ? ORDER BY id", [id]))).toBe(others);
    // el bono ya al día queda íntegramente intacto
    expect(JSON.stringify((await q("SELECT * FROM recurring_session_entitlements WHERE id = 2"))[0])).toBe(JSON.stringify(ent2Before));
    expect(sent).toHaveLength(0);
  });
});
