/**
 * Registro central de solicitudes de Connect sobre MySQL REAL (opt-in, REGISTRY_TEST_DATABASE_URL): migración 0026 con el aplicador
 * real y su vuelta atrás, la clave única que impide dos solicitudes abiertas aunque lleguen a la vez, el aislamiento entre empresas
 * y un recorrido completo con datos sintéticos (solicitud, registro, hechos de la API, confirmaciones manuales y cierre) con Zadarma
 * simulado y correo simulado. No sale nada real.
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:<clave>@127.0.0.1:<puerto>/mysql pnpm exec vitest run server/controlPlane/connectRequests.mysql.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { migrateRegistry } from "../_core/tenantRegistry/migrate";
import { ConnectRequestService, MysqlConnectRequestStore } from "./connectRequests";
import type { ConnectRequestChannel } from "../zadarma/connectChannel";
import { PartnerService, MemoryPartnerClientStore, requestConnect } from "../zadarma/partnerClients";
import { SimDirectory, SimulatedZadarmaClient } from "../zadarma/simulated";
import { MemoryZadarmaStore } from "../zadarma/store";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const OPERATOR = "big-elephant";

describe.skipIf(!URL_)("registro central de solicitudes de Connect (MySQL real)", () => {
  const dbName = `connect_req_${crypto.randomBytes(3).toString("hex")}`;
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let store: MysqlConnectRequestStore;
  const sent: Array<{ key: string; to: string; subject: string }> = [];
  let svc: ConnectRequestService;

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, multipleStatements: true, connectionLimit: 4 });
    await admin.query(`CREATE DATABASE ${dbName} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${dbName}`;
    pool = mysql.createPool({ uri: u.toString(), multipleStatements: true, connectionLimit: 30 });
    await migrateRegistry(pool, path.resolve(__dirname, "../../db/registry"), { dryRun: false });
    store = new MysqlConnectRequestStore(pool);
    svc = new ConnectRequestService({
      store, operatorTenant: () => OPERATOR,
      notices: { enabled: () => true, send: async (_t, key, _c, to, c) => void sent.push({ key, to, subject: c.subject }) },
    });
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin?.end();
  });

  const submit = (tenantId: string, locale: "es" | "de" = "es") => svc.submit({ tenantId, service: "telephony", locale, name: "Ana Prueba", email: `ana@${tenantId}.example.test` });

  it("la migración 0026 deja el marcador en 0026 y crea las tres tablas", async () => {
    const [v] = (await pool.query("SELECT v FROM registry_meta WHERE k = 'schema_version'"))[0] as Array<{ v: string }>;
    expect(v.v >= "0026").toBe(true);
    for (const t of ["connect_requests", "connect_request_items", "connect_request_events"]) await pool.query(`SELECT 1 FROM ${t} LIMIT 0`);
  });

  it("cinco peticiones simultáneas de la misma empresa crean UNA sola solicitud abierta", async () => {
    const r = await Promise.all(Array.from({ length: 5 }, () => submit("conc-a")));
    expect(r.filter((x) => x.created)).toHaveLength(1);
    expect(new Set(r.map((x) => x.id)).size).toBe(1);
    const [rows] = await pool.query("SELECT COUNT(*) AS n FROM connect_requests WHERE tenant_id = 'conc-a'");
    expect((rows as Array<{ n: number }>)[0].n).toBe(1);
  });

  it("la base misma impide una segunda abierta, pero admite repetir una vez cerrada la anterior", async () => {
    const first = await submit("dup-a");
    await expect(pool.query("INSERT INTO connect_requests (tenant_id, service, status, requested_at, updated_at) VALUES ('dup-a','telephony','in_progress',1,1)")).rejects.toMatchObject({ code: "ER_DUP_ENTRY" });
    await svc.setStatus(first.id, "cancelled", "operator:1");
    const second = await submit("dup-a");
    expect(second.created).toBe(true);
    expect(second.id).not.toBe(first.id);
    await expect(pool.query("INSERT INTO connect_requests (tenant_id, service, status, requested_at, updated_at) VALUES ('dup-a','telephony','banana',1,1)")).rejects.toBeTruthy();
  });

  it("aislamiento: las solicitudes, notas y hechos de una empresa no aparecen en otra", async () => {
    const a = await submit("iso-a");
    const b = await submit("iso-b");
    await svc.addItem(a.id, "incident", "Solo de la empresa A", "operator:1");
    await svc.syncApi({ tenantId: "iso-a", service: "telephony", by: OPERATOR, facts: { registrationFiled: true, funded: true } });
    const vb = await svc.detail(b.id);
    expect(vb.items).toEqual([]);
    expect(vb.request.apiFacts).toEqual({});
    expect((await svc.list({ tenantId: "iso-b" })).map((r) => r.tenantId)).toEqual(["iso-b"]);
    // Una nota resuelta con el identificador de otra solicitud no cuenta
    const itemA = (await svc.detail(a.id)).items[0];
    await expect(svc.resolveItem(b.id, itemA.id, "operator:1")).rejects.toMatchObject({ code: "not_found" });
    expect((await svc.detail(a.id)).items[0].resolved).toBe(false);
  });

  it("la vuelta atrás de 0026 retrocede el marcador y conserva los datos", async () => {
    const down = fs.readFileSync(path.resolve(__dirname, "../../db/registry/0026_connect_requests.down.sql"), "utf8");
    const before = ((await pool.query("SELECT COUNT(*) AS n FROM connect_requests"))[0] as Array<{ n: number }>)[0].n;
    await pool.query(down);
    expect(((await pool.query("SELECT v FROM registry_meta WHERE k = 'schema_version'"))[0] as Array<{ v: string }>)[0].v).toBe("0025");
    expect(((await pool.query("SELECT COUNT(*) AS n FROM connect_requests"))[0] as Array<{ n: number }>)[0].n).toBe(before);
    await migrateRegistry(pool, path.resolve(__dirname, "../../db/registry"), { dryRun: false });
    expect(((await pool.query("SELECT v FROM registry_meta WHERE k = 'schema_version'"))[0] as Array<{ v: string }>)[0].v >= "0026").toBe(true);
  });

  it("recorrido completo con datos sintéticos: de «solicito Connect» a «incorporada como cliente asociada»", async () => {
    sent.length = 0;
    // El canal del Core, aquí conectado directamente al servicio central real (sin red)
    const channel: ConnectRequestChannel = {
      submit: (i) => svc.submit({ tenantId: i.tenantId, service: i.service, locale: i.locale, name: i.name, email: i.email }),
      sync: (i) => svc.syncApi(i),
    };
    // Empresa cliente (en su propio almacén) y operadora (Zadarma simulado, almacén de socios en memoria)
    const clientStore = new MemoryZadarmaStore();
    const sim = new SimulatedZadarmaClient(undefined, new SimDirectory());
    sim.scenario.registration = "link";
    const partner = new PartnerService({
      store: new MemoryPartnerClientStore(), partnerApi: async () => sim, mode: () => "simulated", realActionsOpen: () => false, registrationSwitch: () => false, now: () => new Date(),
      report: (tenantSlug, facts) => channel.sync({ tenantId: tenantSlug, service: "telephony", by: OPERATOR, facts }).then(() => undefined),
    });

    // 1. La empresa solicita Connect (en alemán)
    const asked = await requestConnect({ store: clientStore, tenantId: () => "cliente-es" }, channel, { name: "Ana Prueba", email: "ana@cliente-es.example.test" }, "de");
    expect(asked.created).toBe(true);
    expect((await requestConnect({ store: clientStore, tenantId: () => "cliente-es" }, channel, {}, "de")).created).toBe(false);
    let v = await svc.detail(asked.id);
    expect(v.steps.filter((s) => s.state === "done").map((s) => s.id)).toEqual(["request"]);

    // 2. La operadora tramita el registro (Zadarma simulado) y lo anota: sale el aviso «registrado» en alemán
    await svc.assign(asked.id, "Vera Ventas", "operator:1");
    await partner.register({ tenantSlug: "cliente-es", email: "ana@cliente-es.example.test", firstName: "Ana" }, { confirm: true, by: 1 });
    v = await svc.detail(asked.id);
    expect(v.request.apiFacts.registrationFiled).toBe(true);
    expect(sent.map((s) => s.key)).toEqual([`connect:${asked.id}:registered`]);
    expect(sent[0].subject).toMatch(/Registrierung/);

    // 3. Se envían las instrucciones de activación al pasar a «esperando al cliente»
    await svc.setStatus(asked.id, "waiting_client", "operator:1");
    expect(sent.map((s) => s.key)).toContain(`connect:${asked.id}:activation_instructions`);

    // 4. El cliente confirma su cuenta y recarga EN ZADARMA; la lectura de la operadora lo verifica por API
    sim.clickLink("ana@cliente-es.example.test");
    const user = sim.directory.users.find((u) => u.email === "ana@cliente-es.example.test")!;
    await sim.topupUser(user.id, 10);
    await partner.refresh("cliente-es");
    v = await svc.detail(asked.id);
    expect(v.steps.filter((s) => s.state === "done").map((s) => [s.id, s.evidence])).toEqual([["request", "client"], ["registration", "api"], ["confirmation", "api"], ["recharge", "api"]]);
    expect(v.steps.find((s) => s.state === "current")?.id).toBe("number_order");

    // 5. El cliente pide y paga su número en Zadarma: la API del socio no lo lista, así que lo confirma una persona
    await expect(svc.confirmStep(asked.id, "activation", "operator", "operator:1")).rejects.toMatchObject({ code: "invalid_input" });
    await svc.confirmStep(asked.id, "number_order", "client", "operator:1");
    await svc.confirmStep(asked.id, "number_registered", "operator", "operator:1");
    v = await svc.detail(asked.id);
    expect(v.steps.find((s) => s.id === "number_registered")).toMatchObject({ state: "done", evidence: "operator" });
    expect(v.steps.find((s) => s.id === "activation")?.state).not.toBe("done");

    // 6. Elephant detecta la activación en la numeración de la propia empresa y la comunica; sale «siguientes pasos»
    expect(await channel.sync({ tenantId: "cliente-es", service: "telephony", by: "cliente-es", facts: { numberOrdered: true, numberActive: true } })).toBe(true);
    v = await svc.detail(asked.id);
    expect(v.steps.find((s) => s.id === "activation")).toMatchObject({ state: "done", evidence: "api" });
    expect(sent.map((s) => s.key)).toContain(`connect:${asked.id}:next_steps`);

    // 7. El cliente configura sus servicios y el operador cierra la solicitud
    await svc.confirmStep(asked.id, "services", "client", "operator:1");
    v = await svc.setStatus(asked.id, "completed", "operator:1");
    expect(v.steps.every((s) => s.state === "done")).toBe(true);
    expect(v.request.status).toBe("completed");
    expect(v.request.closedAt).not.toBeNull();
    expect(new Set(sent.map((s) => s.key)).size).toBe(sent.length);
    expect(sent.every((s) => s.to === "ana@cliente-es.example.test")).toBe(true);
    // El historial lo cuenta todo, con quién y cuándo
    expect(v.events.map((e) => e.action)).toEqual(expect.arrayContaining(["requested", "assignee", "api_sync", "step_confirmed", "status", "notice_sent"]));
    // Las comisiones nunca se calculan: no disponible y enlace al área oficial
    expect(v.commissions.available).toBe(false);
  });
});
