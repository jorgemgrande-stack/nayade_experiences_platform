/**
 * Archivado y eliminación de leads con MySQL real (opt-in): migración 0052 (aplicar, revertir y reaplicar sin perder
 * leads), persistencia de las columnas de archivado, filtros, indicadores y la clave ajena de las solicitudes web como
 * última barrera ante el borrado.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { MysqlCrmStore } from "./crm/mysqlStore";
import { CrmService } from "./crm/service";
import { loadMigrations, splitStatements } from "../scripts/db/migrationLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "crm_lead_archive_test";

describe.skipIf(!URL_)("Archivado de leads con MySQL real (migración 0052)", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let store: MysqlCrmStore;
  let crm: CrmService;
  let now = Date.UTC(2026, 10, 21);
  const { migrations, errors } = loadMigrations(path.resolve(__dirname, "../db/crm/migrations"));
  const run = async (sql: string) => {
    for (const s of splitStatements(sql)) await pool.query(s);
  };
  const columns = async () => {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      "SELECT column_name AS c FROM information_schema.columns WHERE table_schema = ? AND table_name = 'crm_leads' AND column_name LIKE 'archive%' ORDER BY column_name",
      [DB],
    );
    return rows.map((r) => r.c as string);
  };
  const addRequest = (leadId: number) =>
    store.insert("leadRequests", {
      leadId,
      reference: `SOL-${leadId}`,
      type: "trial",
      status: "attended",
      sector: null,
      message: null,
      configuration: null,
      interest: null,
      preferredTime: null,
      sourcePage: null,
      utm: null,
      privacyAcceptedAt: now,
      privacyVersion: "v1",
      marketingConsent: false,
      idempotencyKey: `k-${leadId}`,
      payloadHash: "h",
      ipHash: null,
      attendedAt: now,
      attendedBy: "ana",
      createdAt: now,
    } as never);

  beforeAll(async () => {
    expect(errors).toEqual([]);
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    for (const m of migrations) await run(m.up);
    store = new MysqlCrmStore(pool);
    crm = new CrmService({ store, now: () => now });
  });
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("archivar persiste fecha, autor y motivo; oculta del listado y del resumen; recuperar los limpia", async () => {
    const a = await crm.createLead({ name: "Activo", email: "a@x.example" }, "ana");
    const b = await crm.createLead({ name: "Archivable", email: "b@x.example" }, "ana");
    await crm.archiveLead(b.id, "Duplicado", "ana");
    expect(await store.get("leads", b.id)).toMatchObject({ archivedAt: now, archivedBy: "ana", archiveReason: "Duplicado" });
    expect((await crm.archiveLead(b.id, "otro", "luis")).archivedBy).toBe("ana");
    expect((await crm.listLeads()).items.map((l) => l.id)).toEqual([a.id]);
    expect((await crm.listLeads({ archived: "only" })).items.map((l) => l.id)).toEqual([b.id]);
    expect((await crm.listLeads({ archived: "all" })).items).toHaveLength(2);
    expect((await crm.dashboard()).metrics?.activeLeads).toBe(1);
    await expect(crm.createLead({ name: "Otro", email: "b@x.example" }, "ana")).rejects.toMatchObject({ code: "conflict", message: expect.stringMatching(/archivado/) });
    await crm.restoreLead(b.id, "ana");
    expect(await store.get("leads", b.id)).toMatchObject({ archivedAt: null, archivedBy: null, archiveReason: null });
    expect((await crm.listLeads()).items).toHaveLength(2);
  });

  it("eliminar: borra la fila sin relaciones y conserva el historial; el segundo intento no encuentra nada", async () => {
    const l = await crm.createLead({ name: "Borrable", email: "del@x.example" }, "ana");
    await crm.deleteLead(l.id, "admin");
    expect(await store.get("leads", l.id)).toBeNull();
    expect((await crm.timeline("lead", l.id)).some((x) => x.summary.includes("Lead eliminado"))).toBe(true);
    await expect(crm.deleteLead(l.id, "admin")).rejects.toMatchObject({ code: "not_found" });
  });

  it("con solicitud web no se elimina, y la clave ajena impide el borrado directo", async () => {
    const l = await crm.createLead({ name: "Web", email: "web@x.example" }, "ana");
    await addRequest(l.id);
    await expect(crm.deleteLead(l.id, "admin")).rejects.toMatchObject({ code: "invalid_state" });
    await expect(store.remove("leads", l.id)).rejects.toMatchObject({ code: "ER_ROW_IS_REFERENCED_2" });
    // Carrera: la solicitud aparece entre la comprobación y el borrado
    const dependencies = crm.leadDependencies.bind(crm);
    crm.leadDependencies = async (id) => ({ ...(await dependencies(id)), canDelete: true });
    await expect(crm.deleteLead(l.id, "admin")).rejects.toMatchObject({ code: "conflict" });
    crm.leadDependencies = dependencies;
    expect(await store.get("leads", l.id)).not.toBeNull();
  });

  it("0052 se revierte y se reaplica sin perder leads (la marca de archivado sí se pierde)", async () => {
    const m = migrations.find((x) => x.up.includes("ADD COLUMN archived_at"))!;
    const l = await crm.createLead({ name: "Reversible", email: "rev@x.example" }, "ana");
    await crm.archiveLead(l.id, "prueba", "ana");
    const count = async () => Number((await pool.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM crm_leads"))[0][0].n);
    const before = await count();
    await run(m.down!);
    expect(await columns()).toEqual([]);
    expect(await count()).toBe(before);
    await run(m.up);
    expect(await columns()).toEqual(["archive_reason", "archived_at", "archived_by"]);
    expect(await store.get("leads", l.id)).toMatchObject({ name: "Reversible", archivedAt: null });
  });
});
