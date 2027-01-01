/**
 * Zadarma en Elephant Connect con la aplicación REAL sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL), con Zadarma SIMULADO:
 * dos empresas aprovisionadas de verdad (cada una con su base), routers reales, licencias reales por capacidad y el aviso
 * firmado entrando por HTTP. Demuestra en la capa real: la migración 0102 (aplicar, revertir y reaplicar), aislamiento entre
 * empresas y permisos por módulo, el recorrido de un +34 con documentación (también tras «recargar»), pedido que no se repite,
 * centralita aplicada dos veces, avisos duplicados/desordenados/reintentados y SMS con y sin numeración compatible.
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:root@127.0.0.1:33610/registro_test pnpm exec vitest run server/zadarma/zadarma.e2e.mysql.test.ts
 * Ninguna llamada sale a Internet: no se compra, no se envía y no se llama.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import bcrypt from "bcryptjs";
import express from "express";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../../scripts/db/migrationLib";
import { PNG_B64 } from "./testkit";
import { LOCKED_COUNTRIES } from "../../shared/zadarmaPolicy";
import { setCentralReader } from "./centralConfig";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const SPAIN_LOCK = LOCKED_COUNTRIES.ES!;
const CENTRAL = { mode: "simulated" as const, modalities: ["existing_account" as const, "reseller_api" as const, "partner_link" as const], orderingCountries: ["ES"], partnerPublicUrl: null, pilotTenants: [] };
const run = crypto.randomBytes(3).toString("hex");
const A = `zda-${run}`;
const B = `zdb-${run}`;
// Empresas sin cuenta para el recorrido «Conectar mi cuenta»
const C = `zdc-${run}`;
const D = `zdd-${run}`;
const E = `zde-${run}`;
// Claves de prueba inequívocamente ficticias (patrón ci-only-placeholder de la lista de excepciones de gitleaks)
const FAKE = (n: string) => ({ userKey: `ci-only-placeholder-not-a-secret-key-${n}-${run}`, userSecret: `ci-only-placeholder-not-a-secret-s1-${n}-${run}` });
const MIGRATIONS_DIR = process.env.SKI_TEST_MIGRATIONS_DIR ?? path.resolve(__dirname, "../../db/migrations");
const PASS = "clave-zadarma-" + run;
const HOLDER = (t: string) => ({ kind: "company", name: `Empresa ${t}`, taxId: "B12345678", email: `titular@${t}.example`, phone: "+34600000000", address: "Calle Mayor 1", city: "Madrid", postalCode: "28001", country: "ES" });
const DOC_HOLDER = (t: string) => ({ salutation: "COMPANY", firstName: "Ana", lastName: "Pérez", organization: `Empresa ${t}`, email: `titular@${t}.example`, phone: "+34600000000", country: "ES", city: "Madrid", address: "Calle Mayor 1", zipCode: "28001", street: "Calle Mayor", buildingNumber: "1" });

describe.skipIf(!URL_)("Zadarma (routers reales, Zadarma simulado, dos empresas)", () => {
  let admin: mysql.Pool;
  const dbs: Record<string, mysql.Connection> = {};
  let server: http.Server;
  let port: number;
  const cookies: Record<string, string> = {};
  let closeAll: () => Promise<void>;
  // Arranca la aplicación (resolutor de empresas, pools, rutas y servidor HTTP) sobre el MISMO MySQL; se puede repetir para «reiniciar el proceso»
  let startApp: () => Promise<void>;
  let license: (tenant: string, cap: string, status: string) => Promise<void>;
  const host = (t: string) => `${t}.elephantsource.es`;
  const keepEnv: Record<string, string | undefined> = {};

  function call(t: string, method: string, p: string, body?: unknown, extraHeaders: Record<string, string> = {}, who = t) {
    return new Promise<{ status: number; json: any; text: string }>((resolve, reject) => {
      const data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
      const req = http.request(
        { host: "127.0.0.1", port, path: p, method, headers: { host: host(t), ...(cookies[who] ? { cookie: cookies[who] } : {}), ...(data ? { "content-type": typeof body === "string" ? "application/x-www-form-urlencoded" : "application/json", "content-length": Buffer.byteLength(data) } : {}), ...extraHeaders } },
        (res) => {
          let b = "";
          res.on("data", (c) => (b += c));
          res.on("end", () => {
            let json: any = null;
            try { json = JSON.parse(b); } catch { /* texto */ }
            if (res.headers["set-cookie"]?.[0] && p === "/api/auth/login") cookies[who] = res.headers["set-cookie"][0].split(";")[0];
            resolve({ status: res.statusCode ?? 0, json, text: b });
          });
        },
      );
      req.on("error", reject);
      if (data) req.write(data);
      req.end();
    });
  }
  const mutate = (t: string, proc: string, input: unknown, who = t) => call(t, "POST", `/api/trpc/${proc}`, { json: input }, {}, who);
  const query = (t: string, proc: string, input?: unknown, who = t) => call(t, "GET", `/api/trpc/${proc}${input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`}`, undefined, {}, who);
  const ok = (r: { status: number; json: any }) => {
    if (r.status !== 200) throw new Error(`${r.status} ${JSON.stringify(r.json?.error?.json?.message ?? r.json)}`);
    return r.json.result.data.json;
  };
  const fail = (r: { status: number; json: any }) => ({ status: r.status, message: String(r.json?.error?.json?.message ?? "") });

  beforeAll(async () => {
    for (const k of ["ZADARMA_MODE", "ZADARMA_SMS_ENABLED", "ZADARMA_REAL_ACTIONS", "ZADARMA_PILOT_TENANTS", "ZADARMA_ORDER_COUNTRIES", "ZADARMA_MODALITIES"]) keepEnv[k] = process.env[k];
    process.env.ZADARMA_MODE = "simulated";
    // El distribuidor oficial está aplazado y fuera de las modalidades por defecto: estas pruebas ejercitan sus capacidades conservadas
    process.env.ZADARMA_MODALITIES = "existing_account,reseller_api,partner_link";
    process.env.ZADARMA_SMS_ENABLED = "1";
    delete process.env.ZADARMA_REAL_ACTIONS;
    const u = new URL(URL_!);
    process.env.TENANT_MODE = "multi";
    process.env.REGISTRY_DATABASE_URL = URL_!;
    process.env.REGISTRY_KEYS = `k1:${crypto.randomBytes(32).toString("base64")}`;
    process.env.REGISTRY_ACTIVE_KEY_ID = "k1";
    process.env.INTEGRATION_KEYS = `ik1:${crypto.randomBytes(32).toString("base64")}`;
    process.env.INTEGRATION_ACTIVE_KEY_ID = "ik1";
    process.env.JWT_SECRET = "jwt-secret-de-prueba-" + run;
    process.env.DATABASE_URL = "mysql://nadie:nada@127.0.0.1:1/no_debe_usarse";

    admin = mysql.createPool({ uri: URL_!, multipleStatements: true, connectionLimit: 6 });
    const [t] = await admin.query("SHOW TABLES LIKE 'tenant_provisioning'");
    const files = (t as unknown[]).length ? [] : ["0000_registry", "0001_entitlements", "0002_quotas", "0003_provisioning", "0004_support"];
    for (const f of [...files, "0008_tenant_capabilities", "0009_sites_fiscal_entities"]) {
      const ddl = fs.readFileSync(path.resolve(__dirname, `../../db/registry/${f}.sql`), "utf8").replace(/^--.*$/gm, "");
      for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await admin.query(s).catch(() => undefined);
    }
    const { MysqlTenantRegistryStore } = await import("../_core/tenantRegistry/mysqlStore");
    const { TenantRegistryService } = await import("../_core/tenantRegistry/service");
    const { keyringFromEnv } = await import("../_core/tenantRegistry/crypto");
    const { ProvisioningService } = await import("../_core/provisioning/service");
    const prov = await import("../_core/provisioning/mysqlAdapters");
    const { EntitlementAdmin } = await import("../_core/modules/mysqlEntitlements");
    const { QuotaAdmin } = await import("../_core/erm/mysqlQuotas");
    const store = new MysqlTenantRegistryStore(admin);
    const svc = new TenantRegistryService(store, () => keyringFromEnv(process.env));
    const p = new ProvisioningService({
      registry: svc,
      reader: store,
      databases: new prov.MysqlDatabaseProvisioner(admin, { host: u.hostname, port: Number(u.port || 3306) }),
      schema: new prov.MysqlSchemaApplier({ baselinePath: path.resolve(__dirname, "../../db/baseline/0000_baseline.sql"), migrationsDir: MIGRATIONS_DIR }),
      seeder: new prov.MysqlTenantSeeder(),
      entitlements: new EntitlementAdmin(admin),
      quotas: new QuotaAdmin(admin),
      store: new prov.MysqlProvisioningStore(admin),
    });
    for (const T of [A, B, C, D, E]) {
      const r = await p.run({ tenantId: T, displayName: T, adminEmail: `admin@${T}.example`, platformDomain: "elephantsource.es" }, { type: "operator", id: "test" });
      expect(r.status).toBe("completed");
      dbs[T] = await mysql.createConnection({ uri: (await svc.getActiveDsn(T))! });
      await dbs[T].query("UPDATE users SET passwordHash = ? WHERE email = ?", [await bcrypt.hash(PASS, 4), `admin@${T}.example`]);
    }
    // Una persona de la empresa A sin permisos de administración ni de equipo
    await dbs[A].query("INSERT INTO users (id, openId, name, email, loginMethod, role, isActive, inviteAccepted, passwordHash) VALUES (900, ?, 'Sin permisos', ?, 'local', 'user', 1, 1, ?)", [`sinperm-${run}`, `sinperm@${A}.example`, await bcrypt.hash(PASS, 4)]);

    const { MysqlOrganizationStore } = await import("../organization/service");
    const org = new MysqlOrganizationStore(admin);
    const { MysqlCapabilityStore } = await import("../_core/capabilities/store");
    const { configureCapabilityAccess } = await import("../_core/capabilities/access");
    const { configureSiteDirectory, siteDirectoryFrom } = await import("../sdk");
    const caps = new MysqlCapabilityStore(admin);
    configureCapabilityAccess(caps, { enforce: true, ttlMs: 0 });
    configureSiteDirectory(siteDirectoryFrom(org));
    let n = 0;
    license = async (tenant, cap, status) => {
      await caps.apply(tenant, [{ capabilityId: cap, siteId: "", status: status as never, validUntil: null, source: "operator" }], { actor: "operator:test", reason: "prueba", now: Date.now() + ++n });
    };

    startApp = async () => {
    configureSiteDirectory(siteDirectoryFrom(org));
      const { createTenantRuntime } = await import("../_core/tenantRegistry/runtime");
      const { resolveTenantMiddleware, bindTenantMiddleware } = await import("../_core/tenantRegistry/tenantMiddleware");
      const { createLocalAuthRouter } = await import("../localAuth");
      const { createExpressMiddleware } = await import("@trpc/server/adapters/express");
      const { appRouter } = await import("../routers");
      const { createLocalContext } = await import("../_core/context.local");
      const { closeAllDatabases } = await import("../_core/dbRegistry");
      const { createZadarmaWebhookRouter } = await import("./httpRoute");
      const rt = createTenantRuntime(process.env, { pollMs: 3_600_000 })!;
      const app = express();
      app.use(resolveTenantMiddleware(rt.resolver, { log: () => undefined }));
      app.use(bindTenantMiddleware());
      app.use(createZadarmaWebhookRouter({ perIpMinute: 100_000 }));
      app.use(express.json({ limit: "50mb" }));
      app.use(createLocalAuthRouter());
      app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext: createLocalContext }));
      server = http.createServer(app);
      await new Promise<void>((res) => server.listen(0, "127.0.0.1", res));
      port = (server.address() as AddressInfo).port;
      closeAll = async () => {
        server.closeAllConnections();
        await new Promise<void>((res) => server.close(() => res()));
        await closeAllDatabases();
        await rt.close();
        configureSiteDirectory(null);
      };
    };
    await startApp();
    for (const T of [A, B, C, D, E]) expect((await call(T, "POST", "/api/auth/login", { email: `admin@${T}.example`, password: PASS })).status).toBe(200);
    expect((await call(A, "POST", "/api/auth/login", { email: `sinperm@${A}.example`, password: PASS }, {}, "sinperm")).status).toBe(200);
  }, 300_000);

  afterAll(async () => {
    setCentralReader(null);
    (LOCKED_COUNTRIES as Record<string, string>).ES = SPAIN_LOCK;
    await closeAll?.();
    for (const c of Object.values(dbs)) await c?.end();
    await admin?.end();
    for (const [k, v] of Object.entries(keepEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  const sim = async (t: string) => (await import("./runtime")).simulatedScenario(t);
  const tables = async (t: string) => (await dbs[t].query<mysql.RowDataPacket[]>("SHOW TABLES LIKE 'zadarma_%'"))[0].map((r) => String(Object.values(r)[0])).sort();

  it("la migración 0102 creó sus tablas en cada empresa; sin licencia, 403", async () => {
    const want = ["zadarma_account", "zadarma_assignments", "zadarma_call_attempts", "zadarma_call_followups", "zadarma_call_notes", "zadarma_call_usage", "zadarma_call_usage_log", "zadarma_calls", "zadarma_doc_files", "zadarma_doc_groups", "zadarma_events", "zadarma_numbers", "zadarma_orders", "zadarma_partner_clients", "zadarma_pbx_config", "zadarma_settings", "zadarma_sms", "zadarma_sms_templates"];
    expect(await tables(A)).toEqual(want);
    expect(await tables(B)).toEqual(want);
    expect(fail(await query(A, "zadarma.overview")).status).toBe(403);
  });

  it("permisos por módulo: A con voz y WhatsApp, B solo WhatsApp; la persona sin permisos no entra", async () => {
    await license(A, "voice-ai", "active");
    await license(A, "whatsapp-ai", "active");
    await license(B, "whatsapp-ai", "active");
    const oa = ok(await query(A, "zadarma.overview"));
    expect(oa.access).toMatchObject({ voice: { allowed: true }, whatsapp: { allowed: true }, pbx: { allowed: true } });
    const ob = ok(await query(B, "zadarma.overview"));
    expect(ob.access).toMatchObject({ voice: { allowed: false }, whatsapp: { allowed: true }, pbx: { allowed: false } });
    expect([401, 403]).toContain(fail(await query(A, "zadarma.overview", undefined, "sinperm")).status);
    expect([401, 403]).toContain(fail(await mutate(A, "zadarma.registerAccount", HOLDER(A), "sinperm")).status);
  });

  it("alta de cuenta por empresa: el mismo correo en otra empresa se rechaza y no deja claves; cada una se queda con la suya", async () => {
    (await sim(A)).scenario.registration = "code";
    expect(ok(await mutate(A, "zadarma.registerAccount", HOLDER(A)))).toMatchObject({ state: "pending_code" });
    expect(fail(await mutate(A, "zadarma.confirmAccount", { code: "000000" })).status).toBe(400);
    expect(ok(await mutate(A, "zadarma.confirmAccount", { code: "483920" }))).toMatchObject({ state: "active" });
    // B intenta darse de alta con el correo del titular de A
    (await sim(B)).scenario.registration = "created";
    expect(fail(await mutate(B, "zadarma.registerAccount", HOLDER(A))).status).toBe(409);
    const [b0rows] = await dbs[B].query<mysql.RowDataPacket[]>("SELECT state, provider_user_id FROM zadarma_account WHERE id = 1");
    expect(b0rows.filter((r) => r.state === "active" || r.provider_user_id)).toEqual([]);
    expect(ok(await mutate(B, "zadarma.registerAccount", HOLDER(B)))).toMatchObject({ state: "active" });
    const [[a1]] = (await dbs[A].query<mysql.RowDataPacket[]>("SELECT state, provider_user_id FROM zadarma_account")) as unknown as [[any]];
    const [[b1]] = (await dbs[B].query<mysql.RowDataPacket[]>("SELECT state, provider_user_id FROM zadarma_account")) as unknown as [[any]];
    expect(a1.state).toBe("active");
    expect(b1.state).toBe("active");
    expect(a1.provider_user_id).not.toBe(b1.provider_user_id);
    // Las claves no están en la base (van a la bóveda cifrada o a la memoria del recorrido simulado)
    expect(JSON.stringify((await dbs[A].query("SELECT * FROM zadarma_account"))[0])).not.toMatch(/sim-secret/);
  });

  it("España: ni el pedido ni la documentación pasan llamando directamente, aunque el entorno la abra", async () => {
    process.env.ZADARMA_ORDER_COUNTRIES = "ES";
    setCentralReader(async () => CENTRAL);
    expect(fail(await mutate(A, "zadarma.orderNumber", { directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", module: "voice" })).status).toBe(403);
    expect(fail(await mutate(A, "zadarma.createDocGroup", { directionId: "3002", holder: DOC_HOLDER("es") })).status).toBe(403);
    // El resto del recorrido comprueba la MECÁNICA de pedidos con el catálogo simulado (+34): se levanta el bloqueo solo aquí.
    delete (LOCKED_COUNTRIES as Record<string, string>).ES;
  });

  let groupA = 0;
  const NUM_A = "+34930000021";

  it("+34 con documentación desde WhatsApp AI: destino, coste, requisitos, grupo, archivos, pedido y estado tras recargar", async () => {
    const dest = ok(await query(A, "zadarma.destinations", { country: "ES" }));
    const bcn = dest.find((d: any) => d.id === "3002");
    expect(bcn).toMatchObject({ monthlyFee: 3, setupFee: 3, currency: "EUR" });
    const avail = ok(await query(A, "zadarma.availableNumbers", { directionId: "3002" }));
    expect(avail.map((n: any) => n.e164)).toContain(NUM_A);
    const req = ok(await query(A, "zadarma.docRequirements", { country: "ES", directionId: "3002" }));
    expect(req).toMatchObject({ required: true });
    expect(req.upload.length).toBeGreaterThan(0);
    // Sin documentos no se puede pedir
    expect(fail(await mutate(A, "zadarma.orderNumber", { directionId: "3002", numberId: `sim-34930000021`, e164: NUM_A, module: "whatsapp" })).message).toMatch(/exige documentación/);
    const g = ok(await mutate(A, "zadarma.createDocGroup", { directionId: "3002", holder: DOC_HOLDER("a") }));
    groupA = g.id;
    expect(g.state).toBe("draft");
    ok(await mutate(A, "zadarma.uploadDoc", { id: groupA, type: "passport", fileName: "dni.png", dataBase64: PNG_B64 }));
    const g2 = ok(await mutate(A, "zadarma.uploadDoc", { id: groupA, type: "receipt", fileName: "recibo.png", dataBase64: PNG_B64 }));
    expect(g2.state).toBe("in_review");
    const r = ok(await mutate(A, "zadarma.orderNumber", { directionId: "3002", numberId: "sim-34930000021", e164: NUM_A, module: "whatsapp", docGroupId: groupA }));
    expect(r.outcome).toBe("ordered");
    // «Recarga»: todo sale de la base de datos
    const step = ok(await query(A, "zadarma.whatsappStep"));
    expect(step.selected).toMatchObject({ e164: NUM_A, status: "pending_activation" });
    expect(step.canConnect).toBe(false);
    expect(step.order).toMatchObject({ state: "submitted", docGroup: { id: groupA, state: "in_review" } });
    expect(JSON.stringify(step)).not.toMatch(/providerGroupId/);
    // Zadarma aprueba; la empresa consulta y el número pasa a activo y elegible para Meta
    (await sim(A)).reviewGroup(String((await dbs[A].query<mysql.RowDataPacket[]>("SELECT provider_group_id FROM zadarma_doc_groups"))[0][0].provider_group_id), "approve");
    expect(ok(await mutate(A, "zadarma.refreshDocGroup", { id: groupA })).state).toBe("approved");
    // Sin llamar a syncNumbers: comprobar los documentos ya refleja el estado del número (antes quedaba desfasado en «documentos pendientes»)
    const done = ok(await query(A, "zadarma.whatsappStep"));
    expect(done.canConnect).toBe(true);
    expect(done.selected.assignments.map((a: any) => a.module)).toEqual(["whatsapp"]);
  });

  it("pedido repetido: una sola fila de pedido y una sola compra", async () => {
    for (let i = 0; i < 3; i++) await mutate(A, "zadarma.orderNumber", { directionId: "3002", numberId: "sim-34930000021", e164: NUM_A, module: "whatsapp", docGroupId: groupA });
    const [rows] = await dbs[A].query<mysql.RowDataPacket[]>("SELECT * FROM zadarma_orders");
    expect(rows).toHaveLength(1);
    expect((await sim(A)).ledger.filter((l) => l.op === "order")).toHaveLength(1);
    const racers = await Promise.all([1, 2, 3].map(() => mutate(A, "zadarma.orderNumber", { directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", module: "voice" })));
    expect(racers.filter((r) => r.status === 200).length).toBeGreaterThan(0);
    expect((await sim(A)).ledger.filter((l) => l.op === "order")).toHaveLength(2);
    expect((await dbs[A].query<mysql.RowDataPacket[]>("SELECT * FROM zadarma_orders"))[0]).toHaveLength(2);
  });

  it("aislamiento: B no ve los números, grupos ni pedidos de A y no puede usarlos; B sin voz no puede asignar a voz", async () => {
    const nb = ok(await query(B, "zadarma.numbers"));
    expect(nb).toEqual([]);
    expect(ok(await query(B, "zadarma.docGroups"))).toEqual([]);
    expect(fail(await mutate(B, "zadarma.refreshDocGroup", { id: groupA })).status).toBe(404);
    expect(fail(await mutate(B, "zadarma.uploadDoc", { id: groupA, type: "passport", fileName: "x.png", dataBase64: PNG_B64 })).status).toBe(404);
    expect(fail(await mutate(B, "zadarma.orderNumber", { directionId: "3002", numberId: "sim-34930000022", e164: "+34930000022", docGroupId: groupA })).status).toBe(404);
    expect(fail(await mutate(B, "zadarma.assign", { numberId: 1, module: "whatsapp" })).status).toBe(404);
    // B tiene WhatsApp pero no voz: nombrar el módulo voz se rechaza aunque el número fuera suyo
    const own = ok(await mutate(B, "zadarma.orderNumber", { directionId: "3001", numberId: "sim-34910000012", e164: "+34910000012", module: "whatsapp" }));
    expect(own.outcome).toBe("ordered");
    expect(fail(await mutate(B, "zadarma.assign", { numberId: own.number.id, module: "voice" })).status).toBe(403);
    expect(fail(await mutate(B, "zadarma.orderNumber", { directionId: "3001", numberId: "sim-34910000013", e164: "+34910000013", module: "pbx" })).status).toBe(403);
    // Cada empresa solo tiene lo suyo en su propia base
    expect((await dbs[B].query<mysql.RowDataPacket[]>("SELECT e164 FROM zadarma_numbers"))[0].map((r) => r.e164)).toEqual(["+34910000012"]);
    expect((await dbs[A].query<mysql.RowDataPacket[]>("SELECT e164 FROM zadarma_numbers"))[0].map((r) => r.e164).sort()).toEqual(["+34910000011", NUM_A]);
  });

  it("centralita: dos extensiones, un grupo y destino si nadie contesta; aplicar dos veces no duplica nada", async () => {
    const cfg = {
      mainNumber: "+34910000011", greeting: { text: "Hola" },
      extensions: [{ number: "101", name: "Ana" }, { number: "102", name: "Luis" }],
      groups: [{ id: "g1", name: "Atención", members: ["101", "102"], strategy: "roundrobin", ringSeconds: 20 }],
      fallback: { type: "voicemail", destination: null }, voiceTransfer: { destination: "101", message: "Te paso con una persona" },
    };
    ok(await mutate(A, "zadarma.savePbx", cfg));
    const first = ok(await mutate(A, "zadarma.applyPbx", undefined));
    const second = ok(await mutate(A, "zadarma.applyPbx", undefined));
    const ledger = (await sim(A)).ledger;
    expect(ledger.filter((l) => l.op === "ivr")).toHaveLength(1);
    expect(ledger.filter((l) => l.op === "scenario")).toHaveLength(1);
    expect(ledger.filter((l) => l.op === "extension")).toHaveLength(2);
    expect(first.filter((x: any) => x.state === "simulated").length).toBeGreaterThan(0);
    expect(second.filter((x: any) => x.state === "simulated")).toEqual([]);
    expect(second.filter((x: any) => x.state === "pending_validation").length).toBeGreaterThan(0);
    const [[row]] = (await dbs[A].query<mysql.RowDataPacket[]>("SELECT refs, applied_hash FROM zadarma_pbx_config")) as unknown as [[any]];
    expect(JSON.parse(row.refs).scenarios.g1.id).toBeTruthy();
    expect(row.applied_hash).toMatch(/^[0-9a-f]{40}$/);
    // Voice: el destino humano queda guardado junto al número del agente
    const nid = ok(await query(A, "zadarma.numbers")).find((n: any) => n.e164 === "+34910000011").id;
    // Cambiar la ruta de entrada de un número ya asignado a la centralita exige confirmación expresa
    expect(fail(await mutate(A, "zadarma.assign", { numberId: nid, module: "voice" })).status).toBe(409);
    ok(await mutate(A, "zadarma.assign", { numberId: nid, module: "voice", confirmReplace: true }));
    expect(ok(await query(A, "zadarma.pbx")).config.voiceTransfer.destination).toBe("101");
  });

  const webhook = async (t: string, event: Record<string, unknown>, secret?: string) => {
    const { webhookSignatures } = await import("./signing");
    const sec = secret ?? (await secretOf(t));
    const body = new URLSearchParams(event as Record<string, string>).toString();
    return call(t, "POST", "/api/zadarma/webhook", body, { signature: webhookSignatures(String(event.event), event, sec)[0] });
  };
  const secretOf = async (t: string) => {
    const [[a]] = (await dbs[t].query<mysql.RowDataPacket[]>("SELECT provider_user_id FROM zadarma_account")) as unknown as [[any]];
    return `sim-secret-${a.provider_user_id}`;
  };
  const DID = "34910000011";
  const usageSeconds = async (t: string, k: string) => Number((await dbs[t].query<mysql.RowDataPacket[]>("SELECT seconds FROM zadarma_call_usage WHERE call_key = ?", [k]))[0][0]?.seconds);
  const ev = (event: string, id: string, extra: Record<string, string> = {}) => ({ event, pbx_call_id: id, call_start: "2026-12-12 10:00:00", ...extra });
  const callRows = async (t: string) => (await dbs[t].query<mysql.RowDataPacket[]>("SELECT * FROM zadarma_calls ORDER BY id"))[0];

  it("avisos firmados por HTTP: firma de otra empresa rechazada; duplicados, desorden, varias extensiones y grabación tardía en un solo registro", async () => {
    expect((await webhook(A, ev("NOTIFY_START", "w0", { caller_id: "34699000111", called_did: DID }), await secretOf(B))).status).toBe(401);
    expect(await callRows(A)).toHaveLength(0);
    const seq = [
      ev("NOTIFY_END", "w1", { caller_id: "34699000111", called_did: DID, internal: "102", duration: "30", disposition: "answered" }),
      ev("NOTIFY_INTERNAL", "w1", { caller_id: "34699000111", called_did: DID, internal: "101" }),
      ev("NOTIFY_START", "w1", { caller_id: "34699000111", called_did: DID }),
      ev("NOTIFY_START", "w1", { caller_id: "34699000111", called_did: DID }),
      ev("NOTIFY_INTERNAL", "w1", { caller_id: "34699000111", called_did: DID, internal: "102" }),
      ev("NOTIFY_RECORD", "w1", { call_id_with_rec: "rec-77" }),
    ];
    for (const e of seq) expect((await webhook(A, e)).status).toBe(200);
    const rows = await callRows(A);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ call_key: "w1", direction: "in", state: "ended", duration_s: 30, recording_ref: "rec-77" });
    expect(String(rows[0].extensions).split(",").sort()).toEqual(["101", "102"]);
    // Llamada perdida
    await webhook(A, ev("NOTIFY_START", "w2", { caller_id: "34699000222", called_did: DID }));
    await webhook(A, ev("NOTIFY_END", "w2", { caller_id: "34699000222", called_did: DID, duration: "0", disposition: "no answer" }));
    const missed = ok(await query(A, "zadarma.calls", { limit: 10, missedOnly: true }));
    expect(missed.map((c: any) => c.key)).toEqual(["w2"]);
    // B no ve nada de A
    expect(fail(await query(B, "zadarma.calls", { limit: 10, missedOnly: false })).status).toBe(403); // B no tiene voz ni centralita
    expect(await callRows(B)).toEqual([]);
    // Aviso de un número que no es de la empresa: se ignora
    expect((await webhook(B, ev("NOTIFY_START", "wx", { caller_id: "34699000111", called_did: DID }))).json.outcome).toBe("foreign");
    expect(await callRows(B)).toHaveLength(0);
  });

  it("Phone: avisos CONCURRENTES y desordenados de una llamada con dos extensiones: una sola fila, contestada, con intentos y sin pendiente", async () => {
    const C1 = { caller_id: "34699000444", called_did: DID, call_start: "2026-12-12 10:00:00" };
    const batch = [
      ev("NOTIFY_END", "cc1", { ...C1, internal: "100", duration: "0", disposition: "no answer" }),
      ev("NOTIFY_ANSWER", "cc1", { ...C1, internal: "101", destination: DID }),
      ev("NOTIFY_INTERNAL", "cc1", { ...C1, internal: "100" }),
      ev("NOTIFY_END", "cc1", { ...C1, internal: "101", duration: "41", disposition: "answered" }),
      ev("NOTIFY_START", "cc1", C1),
      ev("NOTIFY_INTERNAL", "cc1", { ...C1, internal: "101" }),
      ev("NOTIFY_END", "cc1", { ...C1, internal: "100", duration: "0", disposition: "cancel" }),
    ];
    const rs = await Promise.all(batch.map((e) => webhook(A, e)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    // El mismo lote otra vez (reintento del proveedor): todo duplicado
    expect((await Promise.all(batch.map((e) => webhook(A, e)))).every((r) => r.json.outcome === "duplicate")).toBe(true);
    const rows = (await callRows(A)).filter((r) => r.call_key === "cc1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ direction: "in", state: "ended", disposition: "answered", duration_s: 41, answered_by: "101" });
    const [att] = await dbs[A].query<mysql.RowDataPacket[]>("SELECT extension, outcome FROM zadarma_call_attempts WHERE call_key = 'cc1' ORDER BY extension");
    expect(att.map((a) => a.extension)).toEqual(["100", "101"]);
    expect(att.find((a) => a.extension === "101")!.outcome).toBe("answered");
    const [fu] = await dbs[A].query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM zadarma_call_followups WHERE call_key = 'cc1' AND state = 'pending'");
    expect(Number(fu[0].n)).toBe(0);
    const missed = ok(await query(A, "zadarma.calls", { limit: 50, missedOnly: true }));
    expect(missed.map((c: any) => c.key)).not.toContain("cc1");
    // Pantalla de trabajo: una llamada atendida, sin pendiente
    const hist = ok(await query(A, "zadarma.deskHistory", { limit: 50 }));
    expect(hist.rows.filter((c: any) => c.key === "cc1")).toHaveLength(1);
  });

  it("si guardar falla en la base, el aviso no queda marcado como procesado y el reintento se aplica", async () => {
    const e = ev("NOTIFY_START", "w3", { caller_id: "34699000333", called_did: DID });
    await dbs[A].query("RENAME TABLE zadarma_calls TO zadarma_calls_x");
    try {
      expect((await webhook(A, e)).status).toBe(500);
    } finally {
      await dbs[A].query("RENAME TABLE zadarma_calls_x TO zadarma_calls");
    }
    const [h] = await dbs[A].query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM zadarma_events");
    const before = Number(h[0].n);
    expect((await webhook(A, e)).json.outcome).toBe("applied");
    expect((await webhook(A, e)).json.outcome).toBe("duplicate");
    expect(Number((await dbs[A].query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM zadarma_events"))[0][0].n)).toBe(before + 1);
    expect((await callRows(A)).filter((r) => r.call_key === "w3")).toHaveLength(1);
  });

  it("medición de llamadas sobre MySQL real: simultáneos, 60 y 120 s, desorden e interrupción con reintento", async () => {
    const { InMemoryMeterSink, setMeterSink } = await import("../_core/metering");
    const { TELEPHONY_METRICS } = await import("./usageMeter");
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    const totals = () => sink.events.filter((e) => e.tenantId === A).reduce<Record<string, number>>((t, e) => ({ ...t, [e.metric]: (t[e.metric] ?? 0) + e.quantity }), {});
    const end = (id: string, d: number) => ev("NOTIFY_END", id, { caller_id: "34699000444", called_did: DID, duration: String(d), disposition: "answered" });
    try {
      // 1) Seis avisos idénticos a la vez: una sola vez
      const six = await Promise.all(Array.from({ length: 6 }, () => webhook(A, end("m1", 60))));
      expect(six.filter((r) => r.json.outcome === "applied")).toHaveLength(1);
      expect(six.filter((r) => r.json.outcome === "duplicate")).toHaveLength(5);
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(1);
      expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(1, 5);
      // 2) 60 y 120 s a la vez SIN versión del proveedor: la llamada cuenta una vez y se conserva la cifra que entró primero (60 o 120 s);
      //    la otra queda como conflicto para revisión (ver la prueba «consumo de llamadas sobre MySQL real»)
      await Promise.all([webhook(A, end("m2", 60)), webhook(A, end("m2", 120))]);
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(2);
      const afterM2 = totals()[TELEPHONY_METRICS.MINUTES_IN];
      expect([2, 3].some((m) => Math.abs(afterM2 - m) < 1e-5)).toBe(true);
      expect((await callRows(A)).filter((r) => r.call_key === "m2")).toHaveLength(1);
      // 3) Fuera de orden: fin, inicio, inicio repetido
      await webhook(A, end("m3", 90));
      await webhook(A, ev("NOTIFY_START", "m3", { caller_id: "34699000444", called_did: DID }));
      await webhook(A, ev("NOTIFY_START", "m3", { caller_id: "34699000444", called_did: DID }));
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(3);
      expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(afterM2 + 1.5, 5);
      // 4) Interrupción: si falla el guardado no se mide nada; el reintento mide una sola vez
      const before = { ...totals() };
      await dbs[A].query("RENAME TABLE zadarma_calls TO zadarma_calls_x");
      try {
        expect((await webhook(A, end("m4", 30))).status).toBe(500);
      } finally {
        await dbs[A].query("RENAME TABLE zadarma_calls_x TO zadarma_calls");
      }
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(before[TELEPHONY_METRICS.CALLS_IN]);
      expect((await webhook(A, end("m4", 30))).json.outcome).toBe("applied");
      expect((await webhook(A, end("m4", 30))).json.outcome).toBe("duplicate");
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(4);
      expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(afterM2 + 2, 5);
    } finally {
      setMeterSink(null);
    }
  });

  it("consumo de llamadas sobre MySQL real: caída, simultáneos, versiones, conflicto, aislamiento, reconciliación e idempotencia", async () => {
    const { runWithTenant } = await import("../_core/tenant");
    const { TenantDbZadarmaStore } = await import("./store");
    const { CallUsageService } = await import("./callUsage");
    const st = new TenantDbZadarmaStore();
    const usage = new CallUsageService({ store: st });
    const inA = <T,>(f: () => Promise<T>) => runWithTenant(A, f);
    const inB = <T,>(f: () => Promise<T>) => runWithTenant(B, f);
    const end = (id: string, d: number) => ev("NOTIFY_END", id, { caller_id: "34699000555", called_did: DID, duration: String(d), disposition: "answered" });
    const usageRow = async (t: string, k: string) => (await dbs[t].query<mysql.RowDataPacket[]>("SELECT * FROM zadarma_call_usage WHERE call_key = ?", [k]))[0][0];
    const logOf = async (t: string, k: string) => (await dbs[t].query<mysql.RowDataPacket[]>("SELECT outcome, delta_seconds, delta_calls, source FROM zadarma_call_usage_log WHERE call_key = ? ORDER BY id", [k]))[0];
    const obs = (seconds: number, version: number | null) => ({ seconds, version });
    const endPatch = (d: number) => ({ state: "ended" as const, durationSeconds: d, disposition: "answered" });

    // 1) Caída entre la llamada y su consumo: la transacción lo deshace todo (llamada, huella y consumo) y el reintento se aplica una sola vez
    await dbs[A].query("RENAME TABLE zadarma_call_usage TO zadarma_call_usage_x");
    try {
      expect((await webhook(A, end("q1", 60))).status).toBe(500);
    } finally {
      await dbs[A].query("RENAME TABLE zadarma_call_usage_x TO zadarma_call_usage");
    }
    expect((await callRows(A)).filter((r) => r.call_key === "q1")).toHaveLength(0);
    expect(await usageRow(A, "q1")).toBeUndefined();
    expect((await webhook(A, end("q1", 60))).json.outcome).toBe("applied");
    expect((await webhook(A, end("q1", 60))).json.outcome).toBe("duplicate");
    expect((await usageRow(A, "q1")).seconds).toBe(60);
    expect(await logOf(A, "q1")).toEqual([{ outcome: "first", delta_seconds: 60, delta_calls: 1, source: "webhook" }]);

    // 2) Seis avisos idénticos a la vez: una cifra y un solo apunte
    await Promise.all(Array.from({ length: 6 }, () => webhook(A, end("q2", 90))));
    expect((await logOf(A, "q2")).map((l) => l.outcome)).toEqual(["first"]);

    // 3) 60 y 120 s a la vez sin versión: un solo registro, la cifra que entró primero y el conflicto abierto con la otra
    await Promise.all([webhook(A, end("q3", 60)), webhook(A, end("q3", 120))]);
    const q3 = await usageRow(A, "q3");
    expect(q3.status).toBe("conflict");
    expect([60, 120]).toContain(q3.seconds);
    expect([60, 120]).toContain(q3.conflict_seconds);
    expect(q3.seconds).not.toBe(q3.conflict_seconds);
    expect((await logOf(A, "q3")).map((l) => l.outcome).sort()).toEqual(["conflict", "first"]);
    // La revisión lo cierra con quién decidió
    const [v3] = (await inA(() => usage.conflicts())).filter((c) => c.callKey === "q3");
    await inA(() => usage.resolve({ callKey: "q3", choose: "candidate", reason: "Revisado con el extracto", expectedRevision: v3.revision, by: { id: 5, name: "Revisora" } }));
    expect((await usageRow(A, "q3"))).toMatchObject({ status: "ok", seconds: q3.conflict_seconds });
    expect((await logOf(A, "q3")).at(-1)).toMatchObject({ outcome: "resolved", source: "review" });

    // 4) Correcciones con versión fiable: al alza, a la baja, versión antigua tarde y duplicado exacto
    const step = (h: string, k: string, s: number, v: number | null) => inA(() => st.processCallEvent(h, k, "in", endPatch(s), obs(s, v)));
    await step("v-a", "q4", 60, 1);
    await step("v-b", "q4", 120, 2);
    await step("v-c", "q4", 45, 3);
    await step("v-d", "q4", 999, 2);
    expect((await step("v-c", "q4", 45, 3)).fresh).toBe(false);
    expect(await usageRow(A, "q4")).toMatchObject({ seconds: 45, provider_version: 3, status: "ok" });
    expect((await logOf(A, "q4")).map((l) => [l.outcome, l.delta_seconds])).toEqual([["first", 60], ["raised", 60], ["lowered", -75], ["stale", 0]]);

    // 5) Versiones 1..6 a la vez en desorden: gana la 6 sea cual sea el orden de llegada, sin conflicto
    const order = [4, 1, 6, 3, 2, 5];
    await Promise.all(order.map((v) => step(`v6-${v}`, "q5", v * 10, v)));
    expect(await usageRow(A, "q5")).toMatchObject({ seconds: 60, provider_version: 6, status: "ok" });
    expect((await inA(() => usage.reconcile())).integrity).toEqual([]);

    // 6) Aislamiento: el mismo identificador en otra empresa es otro consumo
    await inB(() => st.processCallEvent("iso-b", "q1", "in", endPatch(777), obs(777, null)));
    expect((await usageRow(B, "q1")).seconds).toBe(777);
    expect((await usageRow(A, "q1")).seconds).toBe(60);
    expect((await dbs[B].query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM zadarma_call_usage WHERE call_key IN ('q2','q3','q4','q5')"))[0][0].n).toBe(0);

    // 7) Reconciliación: rellena lo anterior (solo una llamada terminada sin registro), es idempotente y detecta una cifra manipulada
    await dbs[A].query("INSERT INTO zadarma_calls (call_key, direction, state, duration_s, disposition, started_at) VALUES ('old1','in','ended',75,'answered','2026-12-12 10:00:00')");
    await dbs[A].query("INSERT INTO zadarma_calls (call_key, direction, state, duration_s, disposition) VALUES ('old2','in','ringing',NULL,NULL)");
    const r1 = await inA(() => usage.reconcile());
    expect(r1.backfilled).toBe(1);
    expect(await usageRow(A, "old1")).toMatchObject({ seconds: 75, status: "ok" });
    expect(await usageRow(A, "old2")).toBeUndefined();
    const r2 = await inA(() => usage.reconcile());
    expect(r2.backfilled).toBe(0);
    expect(r2.totals).toEqual(r1.totals);
    expect(r2.integrity).toEqual([]);
    await dbs[A].query("UPDATE zadarma_call_usage SET seconds = 1 WHERE call_key = 'old1'");
    expect((await inA(() => usage.reconcile())).integrity).toEqual([{ callKey: "old1", rowSeconds: 1, logSeconds: 75, callsLogged: 1 }]);
    await dbs[A].query("UPDATE zadarma_call_usage SET seconds = 75 WHERE call_key = 'old1'");
    expect((await inA(() => usage.reconcile())).integrity).toEqual([]);
  }, 60_000);

  it("revisión de discrepancias por los routers reales: permisos, aislamiento por empresa, motivo, doble resolución simultánea y rastro", async () => {
    const end = (id: string, d: number) => ev("NOTIFY_END", id, { caller_id: "34699000666", called_did: DID, duration: String(d), disposition: "answered" });
    // Dos lecturas distintas de la misma llamada, sin versión del proveedor: conflicto abierto
    await webhook(A, end("rev1", 60));
    await webhook(A, end("rev1", 125));
    await webhook(A, end("rev2", 30));
    await webhook(A, end("rev2", 45));
    const list = ok(await query(A, "zadarma.usageConflicts")) as Array<{ callKey: string; revision: number; accepted: { seconds: number; source: string; noticeRef: string }; candidate: { seconds: number } }>;
    const r1 = list.find((c) => c.callKey === "rev1")!;
    expect(r1).toMatchObject({ accepted: { seconds: 60, source: "webhook" }, candidate: { seconds: 125 } });
    expect(r1.accepted.noticeRef).toMatch(/^[0-9a-f]{10}$/);
    // Permisos: la persona sin permisos de administración y la empresa sin el módulo no ven ni resuelven nada
    expect([401, 403]).toContain(fail(await query(A, "zadarma.usageConflicts", undefined, "sinperm")).status);
    expect([401, 403]).toContain(fail(await mutate(A, "zadarma.usageResolve", { callKey: "rev1", choose: "candidate", reason: "motivo suficiente", expectedRevision: r1.revision }, "sinperm")).status);
    expect(fail(await query(B, "zadarma.usageConflicts")).status).toBe(403);
    expect(fail(await mutate(B, "zadarma.usageResolve", { callKey: "rev1", choose: "candidate", reason: "motivo suficiente", expectedRevision: r1.revision })).status).toBe(403);
    // Aislamiento: aunque B tuviera el módulo, el conflicto es de la base de A (se comprueba contra la base de B)
    expect((await dbs[B].query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM zadarma_call_usage WHERE call_key IN ('rev1','rev2')"))[0][0].n).toBe(0);
    // Motivo obligatorio: sin él, 400 y no cambia nada
    expect(fail(await mutate(A, "zadarma.usageResolve", { callKey: "rev1", choose: "candidate", reason: "corto", expectedRevision: r1.revision })).status).toBe(400);
    expect(fail(await mutate(A, "zadarma.usageResolve", { callKey: "rev1", choose: "candidate", reason: "", expectedRevision: r1.revision })).status).toBe(400);
    expect((await usageSeconds(A, "rev1"))).toBe(60);
    // Doble resolución simultánea: solo una gana; la otra recibe «ya resuelto» (409)
    const both = await Promise.all([
      mutate(A, "zadarma.usageResolve", { callKey: "rev1", choose: "candidate", reason: "Confirmado con el extracto A", expectedRevision: r1.revision }),
      mutate(A, "zadarma.usageResolve", { callKey: "rev1", choose: "accepted", reason: "Confirmado con el extracto B", expectedRevision: r1.revision }),
    ]);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect(both.filter((r) => r.status === 409)).toHaveLength(1);
    expect(((await dbs[A].query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS n FROM zadarma_call_usage_log WHERE call_key = 'rev1' AND source = 'review'"))[0][0]).n).toBe(1);
    // Resolver con una vista antigua (el conflicto cambió): 409 «cambió»
    const r2 = (ok(await query(A, "zadarma.usageConflicts")) as Array<{ callKey: string; revision: number }>).find((c) => c.callKey === "rev2")!;
    await webhook(A, end("rev2", 99));
    const stale = await mutate(A, "zadarma.usageResolve", { callKey: "rev2", choose: "candidate", reason: "motivo suficiente", expectedRevision: r2.revision });
    expect(fail(stale)).toMatchObject({ status: 409, message: expect.stringContaining("cambió") });
    // Guardar y reabrir: la lista de pendientes ya no incluye rev1 y el rastro conserva quién, qué y por qué
    const after = ok(await query(A, "zadarma.usageConflicts")) as Array<{ callKey: string }>;
    expect(after.map((c) => c.callKey).filter((k) => k.startsWith("rev"))).toEqual(["rev2"]);
    const reviews = (ok(await query(A, "zadarma.usageReviews")) as Array<{ callKey: string; actorName: string; reason: string; deltaSeconds: number }>).filter((r) => r.callKey.startsWith("rev"));
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ callKey: "rev1", actorName: expect.any(String) });
    expect(reviews[0].reason).toMatch(/^Confirmado con el extracto [AB]$/);
    expect([0, 65]).toContain(reviews[0].deltaSeconds);
    // El consumo informado tras resolver y tras «reiniciar» (almacén y servicio nuevos, sin estado en memoria) coincide con el registro persistido
    const persisted = async () => { const [row] = (await dbs[A].query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS c, COALESCE(SUM(seconds), 0) AS s FROM zadarma_call_usage"))[0]; return { calls: Number(row.c), seconds: Number(row.s) }; };
    const shown = ok(await query(A, "zadarma.usageReport", { period: "all" })) as { calls: number; seconds: number };
    expect({ calls: shown.calls, seconds: shown.seconds }).toEqual(await persisted());
    const { runWithTenant } = await import("../_core/tenant");
    const { TenantDbZadarmaStore } = await import("./store");
    const { CallUsageService } = await import("./callUsage");
    const fresh = await runWithTenant(A, () => new CallUsageService({ store: new TenantDbZadarmaStore() }).report());
    expect({ calls: fresh.totals.calls, seconds: fresh.totals.seconds }).toEqual(await persisted());
    expect(fail(await query(B, "zadarma.usageReport")).status).toBe(403);
    // B no ve las resoluciones de A
    expect(fail(await query(B, "zadarma.usageReviews")).status).toBe(403);
  }, 60_000);

  it("minutos medidos = registro persistido tras resolver discrepancias al alza y a la baja (routers reales, MySQL)", async () => {
    const { InMemoryMeterSink, setMeterSink } = await import("../_core/metering");
    const { TELEPHONY_METRICS } = await import("./usageMeter");
    const sink = new InMemoryMeterSink();
    setMeterSink(sink);
    try {
      const reg = async () => ok(await query(A, "zadarma.usageReport", { period: "all" })) as { inbound: { seconds: number }; outbound: { seconds: number } };
      const minutes = (m: string) => sink.events.filter((e) => e.tenantId === A && e.metric === m).reduce((a, e) => a + e.quantity, 0);
      const base = { reg: await reg(), inn: minutes(TELEPHONY_METRICS.MINUTES_IN), out: minutes(TELEPHONY_METRICS.MINUTES_OUT) };
      const endIn = (id: string, d: number) => ev("NOTIFY_END", id, { caller_id: "34699000444", called_did: DID, duration: String(d), disposition: "answered" });
      // Entrante 60 vs 125 (se adopta la mayor: +65 s) y duplicado exacto
      await webhook(A, endIn("mm1", 60));
      await webhook(A, endIn("mm1", 60));
      await webhook(A, endIn("mm1", 125));
      // Entrante 100 vs 40 (se adopta la menor: −60 s)
      await webhook(A, endIn("mm2", 100));
      await webhook(A, endIn("mm2", 40));
      const open = (ok(await query(A, "zadarma.usageConflicts")) as Array<{ callKey: string; revision: number }>).filter((c) => c.callKey.startsWith("mm"));
      expect(open.map((c) => c.callKey).sort()).toEqual(["mm1", "mm2"]);
      const check = async () => {
        const r = await reg();
        expect(minutes(TELEPHONY_METRICS.MINUTES_IN) - base.inn).toBeCloseTo((r.inbound.seconds - base.reg.inbound.seconds) / 60, 6);
        expect(minutes(TELEPHONY_METRICS.MINUTES_OUT) - base.out).toBeCloseTo((r.outbound.seconds - base.reg.outbound.seconds) / 60, 6);
      };
      await check(); // conflicto abierto: ni registro ni medición cambian por la cifra discrepante
      for (const c of open) ok(await mutate(A, "zadarma.usageResolve", { callKey: c.callKey, choose: "candidate", reason: "Confirmado con el extracto de prueba", expectedRevision: c.revision }));
      await check();
      const r = await reg();
      expect(r.inbound.seconds - base.reg.inbound.seconds).toBe(125 + 40);
      // Repetir la resolución no mueve nada
      expect(fail(await mutate(A, "zadarma.usageResolve", { callKey: "mm1", choose: "candidate", reason: "Repetida por error", expectedRevision: open[0].revision })).status).toBe(409);
      await check();
    } finally {
      setMeterSink(null);
    }
  }, 60_000);

  it("reinicio SOLO de la aplicación con el mismo MySQL: sin restaurar ni resembrar, se conservan resoluciones, totales, medición y aislamiento", async () => {
    const { UsageAggregator, MysqlUsageStore } = await import("../_core/erm/usage");
    const { setMeterSink } = await import("../_core/metering");
    const ddl = fs.readFileSync(path.resolve(__dirname, "../../db/erm/0000_usage.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const st of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await admin.query(st).catch(() => undefined);
    await license(B, "voice-ai", "active"); // B tiene telefonía solo durante esta prueba
    const hash = (t: string, k: string, x: string) => crypto.createHash("sha1").update(`${run}-${t}-${k}-${x}`).digest("hex");
    const seedRows: Record<string, Array<[string, string, string, number, number | null]>> = {
      [A]: [["rs-dup", "in", "2 HOUR", 60, 125], ["rs-mid", "in", "20 DAY", 90, null], ["rs-old", "out", "45 DAY", 50, null]],
      [B]: [["rs-dup", "in", "2 HOUR", 300, 200], ["rs-mid", "in", "21 DAY", 110, null], ["rs-old", "out", "40 DAY", 70, null]],
    };
    for (const t of [A, B]) {
      for (const [key, dir, ago, secs, cand] of seedRows[t]) {
        const at = `UTC_TIMESTAMP(3) - INTERVAL ${ago}`;
        await dbs[t].query(`INSERT INTO zadarma_call_usage (call_key, direction, occurred_at, seconds, status, conflict_seconds, revision) VALUES ('${key}','${dir}',${at},${secs},'${cand ? "conflict" : "ok"}',${cand ?? "NULL"},${cand ? 1 : 0})`);
        await dbs[t].query(`INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, delta_seconds, delta_calls, source, created_at) VALUES ('${key}','${hash(t, key, "a")}','first',${secs},${secs},1,'webhook',${at})`);
        if (cand) await dbs[t].query(`INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, delta_seconds, delta_calls, source, created_at) VALUES ('${key}','${hash(t, key, "b")}','conflict',${cand},0,0,'webhook',${at} + INTERVAL 1 MINUTE)`);
      }
    }
    const periods = ["month", "last30", "all"] as const;
    const figures = async (t: string) => Object.fromEntries(await Promise.all(periods.map(async (p) => [p, ok(await query(t, "zadarma.usageReport", { period: p }))]))) as Record<string, unknown>;
    const metrics = async (t: string) => Object.fromEntries((await admin.query<mysql.RowDataPacket[]>("SELECT metric, SUM(quantity) AS q FROM usage_hourly WHERE tenant_id = ? AND metric IN ('telephony.minutes.in','telephony.minutes.out') GROUP BY metric", [t]))[0].map((r) => [String(r.metric), Number(r.q)]));
    const reviewsOf = async (t: string) => (ok(await query(t, "zadarma.usageReviews")) as Array<{ callKey: string; deltaSeconds: number; reason: string; actorName: string }>).filter((x) => x.callKey.startsWith("rs-")).map((x) => ({ callKey: x.callKey, deltaSeconds: x.deltaSeconds, reason: x.reason, actorName: x.actorName }));
    const agg = new UsageAggregator(new MysqlUsageStore(admin), { flushMs: 3_600_000 });
    setMeterSink(agg);
    try {
      // Antes: resolver la MISMA llamada (rs-dup) en las dos empresas, A al alza (+65 s) y B a la baja (−100 s), a la vez
      const rev = async (t: string) => ((ok(await query(t, "zadarma.usageConflicts")) as Array<{ callKey: string; revision: number }>).find((c) => c.callKey === "rs-dup")!).revision;
      const [ra, rb] = [await rev(A), await rev(B)];
      const res = await Promise.all([
        mutate(A, "zadarma.usageResolve", { callKey: "rs-dup", choose: "candidate", reason: "Confirmado con el extracto de A", expectedRevision: ra }),
        mutate(B, "zadarma.usageResolve", { callKey: "rs-dup", choose: "candidate", reason: "Confirmado con el extracto de B", expectedRevision: rb }),
      ]);
      expect(res.map((x) => x.status)).toEqual([200, 200]);
      await agg.flush(); // «tras el volcado»
    } finally {
      setMeterSink(null);
    }
    const before = { A: await figures(A), B: await figures(B), rA: await reviewsOf(A), rB: await reviewsOf(B), mA: await metrics(A), mB: await metrics(B) };
    expect(before.rA).toEqual([{ callKey: "rs-dup", deltaSeconds: 65, reason: "Confirmado con el extracto de A", actorName: expect.any(String) }]);
    expect(before.rB).toEqual([{ callKey: "rs-dup", deltaSeconds: -100, reason: "Confirmado con el extracto de B", actorName: expect.any(String) }]);
    expect(before.mA["telephony.minutes.in"]).toBeCloseTo(65 / 60, 6);
    expect(before.mB["telephony.minutes.in"]).toBeCloseTo(-100 / 60, 6);
    // REINICIO de la aplicación: se cierran servidor, resolutor y pools de empresa y se arrancan otros nuevos sobre el MISMO MySQL.
    // No se restaura, no se resiembra y no se reinyecta ningún registro.
    const oldPort = port;
    await closeAll();
    await startApp();
    expect(port).not.toBe(oldPort); // servidor nuevo, no el anterior
    for (const T of [A, B]) expect((await call(T, "POST", "/api/auth/login", { email: `admin@${T}.example`, password: PASS })).status).toBe(200);
    const after = { A: await figures(A), B: await figures(B), rA: await reviewsOf(A), rB: await reviewsOf(B), mA: await metrics(A), mB: await metrics(B) };
    expect(after).toEqual(before);
    // Aislamiento con identificadores coincidentes: cada empresa conserva su cifra y no ve las resoluciones de la otra
    expect(await usageSeconds(A, "rs-dup")).toBe(125);
    expect(await usageSeconds(B, "rs-dup")).toBe(200);
    expect(JSON.stringify(after.rA)).not.toContain("extracto de B");
    expect(JSON.stringify(after.rB)).not.toContain("extracto de A");
    expect((ok(await query(A, "zadarma.usageConflicts")) as Array<{ callKey: string }>).filter((c) => c.callKey.startsWith("rs-"))).toEqual([]);
    // Los tres periodos siguen siendo distintos (mes, últimos 30 días y todo el registro) y la resolución repetida sigue rechazada
    const allA = after.A.all as { calls: number }, l30 = after.A.last30 as { calls: number }, mo = after.A.month as { calls: number };
    expect(allA.calls).toBeGreaterThan(l30.calls);
    expect(l30.calls).toBeGreaterThanOrEqual(mo.calls);
    expect(fail(await mutate(A, "zadarma.usageResolve", { callKey: "rs-dup", choose: "accepted", reason: "Repetida tras reiniciar", expectedRevision: 1 })).status).toBe(409);
    await license(B, "voice-ai", "suspended");
  }, 120_000);

  it("permisos corporativos: revocar y volver a entrar con Phone y Voice reabre lo que toca y nada más; las capacidades de Mi Big Elephant no conceden ni quitan telefonía", async () => {
    const { SignJWT } = await import("jose");
    const secret = "secreto-corporativo-de-prueba-" + run + "-0123456789";
    const prev = process.env.CORPORATE_ACCESS_SECRET;
    process.env.CORPORATE_ACCESS_SECRET = secret;
    // Cookie de capacidades de Mi Big Elephant, con las mismas notas que firma el acceso corporativo (tipo, audiencia, empresa y correo)
    const capsCookie = async (tid: string, email: string, caps: string[]) =>
      `es_corp_caps=${await new SignJWT({ typ: "es_corporate_caps", tid, email: email.toLowerCase(), caps }).setProtectedHeader({ alg: "HS256" }).setAudience("corporate-access").setIssuedAt().setExpirationTime("600s").sign(new TextEncoder().encode(secret))}`;
    const withCaps = (t: string, cookie: string | null, who = t) => (cookie ? { cookie: `${cookies[who]}; ${cookie}` } : {});
    const report = (t: string, cookie: string | null, who = t) => call(t, "GET", `/api/trpc/zadarma.usageReport`, undefined, withCaps(t, cookie, who), who);
    const access = async (t: string, cookie: string | null) => {
      const r = await call(t, "GET", `/api/trpc/zadarma.overview`, undefined, withCaps(t, cookie), t);
      return (ok(r).access ?? {}) as Record<string, { allowed: boolean }>;
    };
    try {
      const adminEmail = `admin@${B}.example`;
      // Mismo empleado, cuatro «entradas»: sin cookie, con todas las capacidades, con una sola (solo lectura) y con la cookie de otra empresa o de otra persona
      const full = await capsCookie(B, adminEmail, ["modules.view", "modules.manage", "credentials.manage", "usage.view", "cost.authorize"]);
      const minimal = await capsCookie(B, adminEmail, ["modules.view"]);
      const other = await capsCookie(A, adminEmail, ["modules.view"]);
      const stranger = await capsCookie(B, "otra.persona@example.org", []);
      const cookiesSet: Array<[string, string | null]> = [["sin cookie", null], ["todas", full], ["solo modules.view", minimal], ["de otra empresa", other], ["de otra persona", stranger]];
      const allSame = async (want: { report: number; voice: boolean; pbx: boolean; sms: boolean }, label: string) => {
        for (const [name, c] of cookiesSet) {
          expect((await report(B, c)).status, `${label} · ${name} · usageReport`).toBe(want.report);
          const a = await access(B, c);
          expect({ voice: a.voice?.allowed, pbx: a.pbx?.allowed, sms: a.sms?.allowed }, `${label} · ${name} · acceso`).toEqual({ voice: want.voice, pbx: want.pbx, sms: want.sms });
        }
      };
      const states = async (phone: string, voice: string) => { await license(B, "phone", phone); await license(B, "voice-ai", voice); };

      // 0 · Sin Phone ni Voice (solo WhatsApp): la telefonía está cerrada, tenga la cookie que tenga
      await states("suspended", "suspended");
      await allSame({ report: 403, voice: false, pbx: false, sms: false }, "sin licencias");
      // 1 · Entra Phone: centralita y SMS abiertos, voz con IA no
      await license(B, "phone", "active");
      await allSame({ report: 200, voice: false, pbx: true, sms: true }, "Phone");
      expect(fail(await call(B, "POST", "/api/trpc/zadarma.saveVoiceTransfer", { json: { destination: null, message: null } }, withCaps(B, full), B)).status).toBe(403);
      // 2 · Revocación de Phone: se cierra al instante (sin esperar a que caduque la cookie de capacidades) y la reentrada lo reabre
      await license(B, "phone", "suspended");
      await allSame({ report: 403, voice: false, pbx: false, sms: false }, "Phone revocado");
      await license(B, "phone", "active");
      await allSame({ report: 200, voice: false, pbx: true, sms: true }, "Phone reentrado");
      // 3 · Voice incluye la telefonía: con Voice y Phone revocado sigue la centralita; al revocar Voice con Phone vigente se pierde solo la voz con IA
      await states("suspended", "active");
      await allSame({ report: 200, voice: true, pbx: true, sms: true }, "Voice sin Phone");
      await license(B, "phone", "active");
      await license(B, "voice-ai", "suspended");
      await allSame({ report: 200, voice: false, pbx: true, sms: true }, "Voice revocado, Phone vigente");
      // 4 · Ambas revocadas y reentrada solo de Voice: reabre todo lo que Voice incluye
      await states("suspended", "suspended");
      await allSame({ report: 403, voice: false, pbx: false, sms: false }, "ambas revocadas");
      await license(B, "voice-ai", "active");
      await allSame({ report: 200, voice: true, pbx: true, sms: true }, "reentrada solo de Voice");
      expect(fail(await call(B, "POST", "/api/trpc/zadarma.saveVoiceTransfer", { json: { destination: null, message: null } }, withCaps(B, minimal), B)).status).not.toBe(403);

      // 4b · Control de que la cookie SÍ se lee: con una sola capacidad, el catálogo (que sí se rige por ella) se cierra; sin cookie no
      const del = (c: string | null) => call(B, "POST", "/api/trpc/products.hardDelete", { json: { id: 999999 } }, withCaps(B, c), B);
      // La guarda del catálogo llega con la integración (catalogPermissions.ts): sobre una base anterior no hay nada que controlar
      if (fs.existsSync(path.resolve(__dirname, "../internalTenants/catalogPermissions.ts"))) {
        const sinCookie = await del(null), conMinima = await del(minimal);
        expect(conMinima.status).toBe(403);
        expect(JSON.stringify(conMinima.json)).toContain("CATALOG_CAPABILITY_REQUIRED");
        expect(JSON.stringify(sinCookie.json)).not.toContain("CATALOG_CAPABILITY_REQUIRED");
      }
      // 5 · Las capacidades corporativas no elevan: una persona sin permisos de panel con TODAS las capacidades sigue sin entrar (empresa A, con Voice activo)
      const fullA = await capsCookie(A, `sinperm@${A}.example`, ["modules.view", "modules.manage", "credentials.manage", "usage.view", "cost.authorize", "studio.admin", "catalog.admin"]);
      expect([401, 403]).toContain((await report(A, fullA, "sinperm")).status);
      expect((await report(A, null)).status).toBe(200);
      // 6 · Y la licencia de otra empresa no se filtra: A (Voice activo) no cambia por lo que se haga en B
      await states("suspended", "suspended");
      expect((await report(A, null)).status).toBe(200);
    } finally {
      await license(B, "phone", "suspended");
      await license(B, "voice-ai", "suspended");
      if (prev === undefined) delete process.env.CORPORATE_ACCESS_SECRET; else process.env.CORPORATE_ACCESS_SECRET = prev;
    }
  }, 120_000);

  it("SMS: sin numeración compatible no hay remitente ni bandeja; con un móvil con recepción se envía (aceptado ≠ entregado) y entra el SMS", async () => {
    expect(fail(await query(B, "zadarma.smsSenders")).status).toBe(403); // B no tiene la licencia de voz/SMS
    expect(ok(await query(A, "zadarma.smsSenders"))).toEqual([]); // A solo tiene fijos: sin remitente
    expect(ok(await query(A, "zadarma.smsInbox")).availability).toMatchObject({ available: false });
    // A contrata un móvil con SMS (exige documentos)
    const g = ok(await mutate(A, "zadarma.createDocGroup", { directionId: "3003", holder: DOC_HOLDER("a") }));
    ok(await mutate(A, "zadarma.uploadDoc", { id: g.id, type: "passport", fileName: "dni.png", dataBase64: PNG_B64 }));
    ok(await mutate(A, "zadarma.orderNumber", { directionId: "3003", numberId: "sim-34600000031", e164: "+34600000031", receiveSms: true, docGroupId: g.id, module: "sms" }));
    const pg = String((await dbs[A].query<mysql.RowDataPacket[]>("SELECT provider_group_id FROM zadarma_doc_groups WHERE id = ?", [g.id]))[0][0].provider_group_id);
    (await sim(A)).reviewGroup(pg, "approve");
    ok(await mutate(A, "zadarma.refreshDocGroup", { id: g.id }));
    ok(await mutate(A, "zadarma.syncNumbers", undefined));
    const senders = ok(await query(A, "zadarma.smsSenders"));
    expect(senders.map((s: any) => s.value)).toEqual(["+34600000031"]);
    const sent = ok(await mutate(A, "zadarma.sendSms", { sender: "+34600000031", recipients: ["+34699111222"], text: "Hola, tu cita es mañana" }));
    expect(sent[0].status).toBe("sent");
    expect(sent.some((m: any) => m.status === "delivered")).toBe(false);
    // Zadarma rechaza un destino en la propia petición
    (await sim(A)).scenario.smsDenied.add("34699000000");
    const denied = ok(await mutate(A, "zadarma.sendSms", { sender: "+34600000031", recipients: ["+34699000000"], text: "x" }));
    expect(denied[0]).toMatchObject({ status: "failed" });
    // Entrante, repetido: una sola fila
    const inbound = { event: "SMS", result: JSON.stringify({ caller_id: "34699111222", caller_did: "34600000031", text: "Confirmo" }) };
    expect((await webhook(A, inbound)).json.outcome).toBe("applied");
    expect((await webhook(A, inbound)).json.outcome).toBe("duplicate");
    const inbox = ok(await query(A, "zadarma.smsInbox"));
    expect(inbox.availability.available).toBe(true);
    expect(inbox.messages.map((m: any) => m.body)).toEqual(["Confirmo"]);
  });

  describe("«Conectar mi cuenta» (cuenta de Zadarma que la empresa ya tenía)", () => {
    const accountRow = async (t: string) => ((await dbs[t].query<mysql.RowDataPacket[]>("SELECT state, provider_user_id FROM zadarma_account"))[0] as any[])[0] ?? null;
    it("una empresa conecta su cuenta, recupera el estado al recargar y no guarda claves en la base", async () => {
      await license(C, "voice-ai", "active");
      await license(C, "whatsapp-ai", "active");
      expect(ok(await query(C, "zadarma.overview")).account.state).toBe("none");
      const k = FAKE("c");
      expect(ok(await mutate(C, "zadarma.connectExistingAccount", k))).toMatchObject({ state: "active" });
      // «Recargar»: una consulta nueva lee el estado de la base de la empresa
      expect(ok(await query(C, "zadarma.overview")).account.state).toBe("active");
      const row = await accountRow(C);
      expect(row.state).toBe("active");
      expect(String(row.provider_user_id)).toMatch(/^key-[0-9a-f]{40}$/);
      expect(JSON.stringify((await dbs[C].query("SELECT * FROM zadarma_account"))[0])).not.toContain(k.userSecret);
      expect(JSON.stringify((await dbs[C].query("SELECT * FROM zadarma_account"))[0])).not.toContain(k.userKey);
      // Repetir no duplica nada
      expect(fail(await mutate(C, "zadarma.connectExistingAccount", k)).status).toBe(409);
      expect(((await dbs[C].query("SELECT COUNT(*) AS n FROM zadarma_account"))[0] as any[])[0].n).toBe(1);
    });

    it("desconectar desde Telefonía: la cuenta deja de verse activa, Integraciones no puede borrarla y se reconecta con la misma clave", async () => {
      const k = FAKE("c");
      // El borrado genérico de Integraciones no gestiona las claves de Zadarma (dejaría la cuenta «activa» sin claves)
      expect(fail(await mutate(C, "integrations.clear", { provider: "zadarma" })).status).toBe(400);
      expect((await accountRow(C)).state).toBe("active");
      expect(ok(await mutate(C, "zadarma.disconnectAccount"))).toMatchObject({ state: "disconnected" });
      expect(ok(await query(C, "zadarma.overview")).account.state).toBe("disconnected"); // «recargar»
      expect((await accountRow(C)).state).toBe("disconnected");
      expect(String((await accountRow(C)).provider_user_id)).toMatch(/^key-[0-9a-f]{40}$/); // la reserva se conserva
      expect(fail(await mutate(C, "zadarma.refreshBalance")).status).toBeGreaterThanOrEqual(400);
      expect(fail(await mutate(C, "zadarma.connectExistingAccount", FAKE("otra"))).status).toBe(409);
      expect(ok(await mutate(C, "zadarma.connectExistingAccount", k))).toMatchObject({ state: "active" });
      expect(ok(await query(C, "zadarma.overview")).account.state).toBe("active");
    });

    it("dos empresas intentan vincular a la vez la misma cuenta: solo una guarda credenciales y la otra queda sin cuenta", async () => {
      await license(D, "whatsapp-ai", "active");
      await license(E, "whatsapp-ai", "active");
      const k = FAKE("carrera");
      const [rd, re] = await Promise.all([mutate(D, "zadarma.connectExistingAccount", k), mutate(E, "zadarma.connectExistingAccount", k)]);
      const wins = [rd, re].filter((r) => r.status === 200);
      const losses = [rd, re].filter((r) => r.status !== 200);
      expect(wins).toHaveLength(1);
      expect(losses).toHaveLength(1);
      expect(fail(losses[0]).status).toBe(409);
      expect(fail(losses[0]).message).toMatch(/otra empresa/);
      const rows = [await accountRow(D), await accountRow(E)];
      expect(rows.filter((r) => r?.state === "active")).toHaveLength(1);
      // La perdedora sigue sin cuenta: el panel le ofrece el alta, no un estado engañoso
      const loser = rd.status === 200 ? E : D;
      expect(ok(await query(loser, "zadarma.overview")).account.state).not.toBe("active");
    });

    it("una cuenta dada de alta por el distribuidor y otra conectada con claves respetan la misma regla: una cuenta por empresa", async () => {
      // C ya tiene una cuenta conectada con claves; se simula que pierde su estado local y la dan de alta por el distribuidor
      await dbs[C].query("DELETE FROM zadarma_account");
      (await sim(C)).scenario.registration = "created";
      const r = await mutate(C, "zadarma.registerAccount", HOLDER(C));
      expect(fail(r).status).toBe(409);
      expect((await accountRow(C))?.state).not.toBe("active");
      // y a la inversa: B (alta por distribuidor) no puede conectar además unas claves
      await dbs[B].query("UPDATE zadarma_account SET state = 'none', provider_user_id = NULL");
      expect(fail(await mutate(B, "zadarma.connectExistingAccount", FAKE("b"))).status).toBe(409);
      expect((await accountRow(B))?.state).toBe("none");

    });
  });

  it("la migración 0102 se revierte y se reaplica con las sentencias reales del carril; sin ella, error claro y el resto del panel sigue", async () => {
    const all = loadMigrations(MIGRATIONS_DIR).migrations;
    const m = all.find((x) => x.id.endsWith("_zadarma_numeracion"))!;
    const u = all.find((x) => x.id.endsWith("_zadarma_call_usage"))!;
    const s = all.find((x) => x.id.endsWith("_zadarma_socios"))!;
    const ph = all.find((x) => x.id.endsWith("_zadarma_phone_llamadas"))!;
    expect(ph.down).toBeTruthy();
    expect(m.down).toBeTruthy();
    expect(u.down).toBeTruthy();
    expect(s.down).toBeTruthy();
    // Se revierte en orden inverso: primero Phone (llamadas consolidadas), luego los socios (0107), el consumo de llamadas (0103) y la numeración (0102)
    for (const st of splitStatements(ph.down!)) await dbs[B].query(st);
    await dbs[B].query("DELETE FROM __elephant_migrations WHERE id = ?", [ph.id]);
    for (const st of splitStatements(s.down!)) await dbs[B].query(st);
    await dbs[B].query("DELETE FROM __elephant_migrations WHERE id = ?", [s.id]);
    for (const st of splitStatements(u.down!)) await dbs[B].query(st);
    await dbs[B].query("DELETE FROM __elephant_migrations WHERE id = ?", [u.id]);
    for (const st of splitStatements(m.down!)) await dbs[B].query(st);
    await dbs[B].query("DELETE FROM __elephant_migrations WHERE id = ?", [m.id]);
    expect(await tables(B)).toEqual([]);
    expect(fail(await query(B, "zadarma.numbers")).status).toBe(412);
    expect((await query(B, "products.getAll")).status).toBe(200);
    for (const st of splitStatements(m.up)) await dbs[B].query(st);
    await dbs[B].query("INSERT INTO __elephant_migrations (id, checksum) VALUES (?, ?)", [m.id, m.checksum]);
    for (const st of splitStatements(u.up)) await dbs[B].query(st);
    await dbs[B].query("INSERT INTO __elephant_migrations (id, checksum) VALUES (?, ?)", [u.id, u.checksum]);
    for (const st of splitStatements(s.up)) await dbs[B].query(st);
    await dbs[B].query("INSERT INTO __elephant_migrations (id, checksum) VALUES (?, ?)", [s.id, s.checksum]);
    for (const st of splitStatements(ph.up)) await dbs[B].query(st);
    await dbs[B].query("INSERT INTO __elephant_migrations (id, checksum) VALUES (?, ?)", [ph.id, ph.checksum]);
    expect((await tables(B)).length).toBe(18);
    expect(ok(await query(B, "zadarma.numbers"))).toEqual([]);
  }, 60_000);
});
