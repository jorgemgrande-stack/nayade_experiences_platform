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
    const want = ["zadarma_account", "zadarma_assignments", "zadarma_calls", "zadarma_doc_files", "zadarma_doc_groups", "zadarma_events", "zadarma_numbers", "zadarma_orders", "zadarma_pbx_config", "zadarma_settings", "zadarma_sms", "zadarma_sms_templates"];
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
      // 2) 60 y 120 s a la vez: la llamada cuenta una vez y los minutos suman 2 (120 s) sea cual sea el orden
      await Promise.all([webhook(A, end("m2", 60)), webhook(A, end("m2", 120))]);
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(2);
      expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(3, 5);
      expect((await callRows(A)).filter((r) => r.call_key === "m2")).toHaveLength(1);
      // 3) Fuera de orden: fin, inicio, inicio repetido
      await webhook(A, end("m3", 90));
      await webhook(A, ev("NOTIFY_START", "m3", { caller_id: "34699000444", called_did: DID }));
      await webhook(A, ev("NOTIFY_START", "m3", { caller_id: "34699000444", called_did: DID }));
      expect(totals()[TELEPHONY_METRICS.CALLS_IN]).toBe(3);
      expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(4.5, 5);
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
      expect(totals()[TELEPHONY_METRICS.MINUTES_IN]).toBeCloseTo(5, 5);
    } finally {
      setMeterSink(null);
    }
  });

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
    const m = loadMigrations(MIGRATIONS_DIR).migrations.find((x) => x.id.endsWith("_zadarma_numeracion"))!;
    expect(m.down).toBeTruthy();
    for (const st of splitStatements(m.down!)) await dbs[B].query(st);
    await dbs[B].query("DELETE FROM __elephant_migrations WHERE id = ?", [m.id]);
    expect(await tables(B)).toEqual([]);
    expect(fail(await query(B, "zadarma.numbers")).status).toBe(412);
    expect((await query(B, "products.getAll")).status).toBe(200);
    for (const st of splitStatements(m.up)) await dbs[B].query(st);
    await dbs[B].query("INSERT INTO __elephant_migrations (id, checksum) VALUES (?, ?)", [m.id, m.checksum]);
    expect((await tables(B)).length).toBe(12);
    expect(ok(await query(B, "zadarma.numbers"))).toEqual([]);
  }, 60_000);
});
