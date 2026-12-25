/**
 * Vinculación de clientes asociados (migración 0107 de empresa) sobre MySQL REAL (opt-in, REGISTRY_TEST_DATABASE_URL): aplica 0107 y
 * su vuelta atrás en una base temporal propia, comprueba las claves únicas (una fila por empresa, un usuario del proveedor por empresa,
 * varias filas sin usuario aún), y recorre el servicio real (`PartnerService` + `TenantDbPartnerClientStore`) con Zadarma simulado:
 * registro, vinculación, aislamiento entre empresas y conflictos. No sale ninguna petición real.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { splitStatements } from "../../scripts/db/migrationLib";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = `socios_${crypto.randomBytes(3).toString("hex")}`;
const DIR = path.resolve(__dirname, "../../db/migrations");
const read = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8");

describe.skipIf(!URL_)("programa de socios sobre la base de la empresa operadora (MySQL real)", () => {
  let admin: mysql.Connection;
  let svc: import("./partnerClients").PartnerService;
  let sim: import("./simulated").SimulatedZadarmaClient;
  let store: import("./partnerClients").TenantDbPartnerClientStore;

  const apply = async (file: string) => { for (const s of splitStatements(read(file))) await admin.query(s); };

  beforeAll(async () => {
    admin = await mysql.createConnection({ uri: URL_!, multipleStatements: false });
    await admin.query(`CREATE DATABASE \`${DB}\` CHARACTER SET utf8mb4`);
    await admin.query(`USE \`${DB}\``);
    await apply("0107_zadarma_socios.sql");
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    process.env.DATABASE_URL = u.toString();
    process.env.TENANT_MODE = "single";
    const pc = await import("./partnerClients");
    const simMod = await import("./simulated");
    sim = new simMod.SimulatedZadarmaClient(undefined, new simMod.SimDirectory());
    sim.scenario.registration = "link";
    store = new pc.TenantDbPartnerClientStore();
    svc = new pc.PartnerService({ store, partnerApi: async () => sim, mode: () => "simulated", realActionsOpen: () => false, registrationSwitch: () => false, now: () => new Date("2026-12-23T10:00:00Z") });
  }, 120_000);
  afterAll(async () => {
    await admin?.query(`DROP DATABASE IF EXISTS \`${DB}\``);
    await admin?.end();
  });

  it("0107 es repetible (IF NOT EXISTS) y crea la tabla con sus tres claves", async () => {
    await apply("0107_zadarma_socios.sql");
    const [rows] = await admin.query("SELECT INDEX_NAME FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'zadarma_partner_clients' GROUP BY INDEX_NAME", [DB]);
    expect((rows as Array<{ INDEX_NAME: string }>).map((r) => r.INDEX_NAME).sort()).toEqual(["PRIMARY", "idx_zadarma_partner_clients_email", "uq_zadarma_partner_clients_tenant", "uq_zadarma_partner_clients_user"]);
  });

  it("una fila por empresa, un usuario del proveedor por empresa y varias filas sin usuario todavía", async () => {
    const mk = (tenantSlug: string, providerUserId: string | null, email: string) => store.insert({ tenantSlug, providerUserId, email, name: null, stage: "requested", confirmation: "unknown", createdBy: 1 }, new Date());
    expect(await mk("uq-a", null, "a@a.example.test")).toMatchObject({ ok: true });
    expect(await mk("uq-b", null, "b@b.example.test")).toMatchObject({ ok: true });
    expect(await mk("uq-a", null, "otra@a.example.test")).toMatchObject({ ok: false, reason: "tenant" });
    expect(await mk("uq-c", "9001", "c@c.example.test")).toMatchObject({ ok: true });
    expect(await mk("uq-d", "9001", "d@d.example.test")).toMatchObject({ ok: false, reason: "provider_user" });
  });

  it("recorrido del servicio real: registro, confirmación del cliente, lectura y vinculación; sin mezclar empresas", async () => {
    const a = await svc.register({ tenantSlug: "emp-uno", email: "uno@uno.example.test", firstName: "Uno" }, { confirm: true, by: 1 });
    expect(a).toMatchObject({ tenantSlug: "emp-uno", stage: "awaiting_confirmation", providerUserId: null });
    await svc.register({ tenantSlug: "emp-dos", email: "dos@dos.example.test", firstName: "Dos" }, { confirm: true, by: 1 });
    // Nada ocurre hasta que el cliente confirma en Zadarma: «refrescar» no inventa estado
    expect((await svc.refresh("emp-uno")).stage).toBe("awaiting_confirmation");
    sim.clickLink("uno@uno.example.test");
    const user = sim.directory.users.find((u) => u.email === "uno@uno.example.test")!;
    await sim.topupUser(user.id, 5);
    const refreshed = await svc.refresh("emp-uno");
    expect(refreshed).toMatchObject({ providerUserId: user.id, stage: "funded", lastActive: true });
    // La otra empresa no cambia
    expect(await store.byTenant("emp-dos")).toMatchObject({ providerUserId: null, stage: "awaiting_confirmation" });
    // Un usuario del proveedor no se puede vincular a dos empresas
    await expect(svc.link({ tenantSlug: "emp-dos", providerUserId: user.id }, 1)).rejects.toMatchObject({ code: "conflict" });
    expect(await store.byTenant("emp-dos")).toMatchObject({ providerUserId: null });
    expect((await svc.sync()).updated).toBe(1);
  });

  it("la vuelta atrás de 0107 elimina la tabla y se puede volver a aplicar", async () => {
    for (const s of splitStatements(read("0107_zadarma_socios.down.sql"))) await admin.query(s);
    await expect(admin.query("SELECT 1 FROM zadarma_partner_clients LIMIT 0")).rejects.toMatchObject({ code: "ER_NO_SUCH_TABLE" });
    await apply("0107_zadarma_socios.sql");
    expect(((await admin.query("SELECT COUNT(*) AS n FROM zadarma_partner_clients"))[0] as Array<{ n: number }>)[0].n).toBe(0);
  });
});
