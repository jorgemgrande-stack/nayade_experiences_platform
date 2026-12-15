/** Administración central de telefonía: permisos, límites del entorno, lista de empresas y economía. Datos ficticios. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createControlPlaneApp } from "./api";
import { hashToken } from "./auth";
import { OperatorAuthService } from "./operatorAuth";
import { MemoryOperatorStore } from "./operatorStore";
import { MemoryTenantRegistryStore } from "../_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "../_core/tenantRegistry/service";
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { parseCentralConfig } from "../zadarma/centralConfig";
import { MemoryTelephonyStore } from "./telephonyStore";
import { companyRow, inferModality, mysqlTelephonyProbe, type TenantTelephony } from "./telephonyCompanies";

const ORIGIN = "https://crm.example.test";
const SERVICE = "service-token-bbbbbbbbbbbbbbbbbbbbbbbb";
const PW = { root: "Raiz-Segura-Prado-2026!", ventas: "Ventas-Luna-Sol-4821", soporte: "Monte-Gestion-Roble-7731" };
const SECRET = "valor-ficticio-que-no-debe-salir-0000000000";
const PROBE: TenantTelephony = { installed: true, mode: "simulated", linkState: "active", confirmation: "code", lastSyncAt: 1, numbers: [{ status: "active", country: "PT", count: 2 }, { status: "released", country: "PT", count: 1 }], assignments: [{ module: "voice", count: 1 }], orders: [{ state: "failed", count: 1 }], documents: [] };

let base: string;
let server: http.Server;
const store = new MemoryTelephonyStore();
const registryStore = new MemoryTenantRegistryStore();
const sessions: Record<string, { cookie: string; csrf: string }> = {};

async function call(method: string, path: string, o: { as?: string; bearer?: string; body?: unknown; csrf?: boolean } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (o.body !== undefined) headers["content-type"] = "application/json";
  const s = o.as ? sessions[o.as] : undefined;
  if (s) {
    headers.cookie = s.cookie;
    if (o.csrf !== false) headers["x-csrf-token"] = s.csrf;
  }
  if (o.bearer) headers.authorization = `Bearer ${o.bearer}`;
  const r = await fetch(`${base}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null, text };
}

beforeAll(async () => {
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const registry = new TenantRegistryService(registryStore, () => ring);
  for (const id of ["empresa-a", "empresa-b", "empresa-c"]) await registry.createTenant({ id, displayName: `Ficticia ${id}` }, { type: "operator", id: "test" });
  // Solo las empresas activas se consultan
  for (const id of ["empresa-a", "empresa-b", "empresa-c"]) await registryStore.transaction(async (tx) => void (await tx.updateTenant(id, 1, { status: "active" })));
  const operators = new OperatorAuthService(new MemoryOperatorStore());
  await operators.bootstrap({ username: "root", displayName: "Raíz", password: PW.root });
  const root = { id: 1, username: "root", role: "superadmin" as const };
  await operators.create(root, { username: "vera", displayName: "Vera Ventas", role: "sales", password: PW.ventas });
  await operators.create(root, { username: "sol", displayName: "Sol Soporte", role: "support", password: PW.soporte });
  const app = createControlPlaneApp({
    tokens: [{ id: "crm-main", sha256: hashToken(SERVICE), scopes: ["tenants:read", "ops:read", "ops:write", "margins:read", "billing:write"] }],
    registry,
    reader: registryStore,
    entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
    quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
    platformTarget: "",
    perMinute: 10_000,
    allowedOrigins: [ORIGIN],
    operators,
    cookieSecure: false,
    telephony: {
      store,
      env: { ZADARMA_MODE: "simulated", ZADARMA_ORDER_COUNTRIES: "PT,ES", ZADARMA_MODALITIES: "existing_account", ZADARMA_PARTNER_KEY: SECRET, ZADARMA_PARTNER_SECRET: SECRET, SUPPORT_JWT_SECRET: SECRET } as NodeJS.ProcessEnv,
      probe: async (id) => {
        if (id === "empresa-c") throw new Error("sin conexión con clave " + SECRET);
        return id === "empresa-a" ? PROBE : { ...PROBE, installed: false };
      },
    },
  });
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1`;
  for (const [u, p] of [["root", PW.root], ["vera", PW.ventas], ["sol", PW.soporte]] as const) {
    const r = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ username: u, password: p }) });
    const body = (await r.json()) as { csrfToken: string };
    sessions[u] = { cookie: r.headers.get("set-cookie")!.split(";")[0]!, csrf: body.csrfToken };
  }
}, 60_000);
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

const config = (over: Record<string, unknown> = {}) => ({ mode: "live", collaboration: "reseller", modalities: ["existing_account", "partner_link"], orderingCountries: ["PT", "FR"], partnerPublicUrl: "https://zadarma.com/es/", pilotTenants: ["empresa-a"], expectedUpdatedAt: null, ...over });

describe("proveedor", () => {
  it("sin sesión no se ve nada y sin permiso no se cambia", async () => {
    expect((await call("GET", "/telephony/provider")).status).toBe(401);
    expect((await call("GET", "/telephony/provider", { as: "vera" })).status).toBe(403);
    expect((await call("GET", "/telephony/provider", { as: "sol" })).status).toBe(200);
    expect((await call("PUT", "/telephony/provider/config", { as: "sol", body: config() })).status).toBe(403);
    // Un token de servicio con el permiso tampoco: hace falta una persona
    expect((await call("PUT", "/telephony/provider/config", { bearer: SERVICE, body: config() })).body.error).toBe("operator_session_required");
    expect((await call("PUT", "/telephony/provider/config", { as: "root", body: config(), csrf: false })).body.error).toBe("csrf_failed");
  });

  it("España no se puede habilitar ni la página privada del proveedor", async () => {
    expect((await call("PUT", "/telephony/provider/config", { as: "root", body: config({ orderingCountries: ["ES"] }) })).status).toBe(400);
    expect((await call("PUT", "/telephony/provider/config", { as: "root", body: config({ partnerPublicUrl: "https://my.zadarma.com/x" }) })).status).toBe(400);
    expect((await call("PUT", "/telephony/provider/config", { as: "root", body: config({ pilotTenants: ["no-existe"] }) })).status).toBe(404);
  });

  it("lo elegido nunca supera los límites del entorno; la forma la entiende el Core; queda auditado", async () => {
    const r = await call("PUT", "/telephony/provider/config", { as: "root", body: config() });
    expect(r.status).toBe(200);
    expect(r.body.chosen.mode).toBe("live");
    expect(r.body.effective).toMatchObject({ mode: "simulated", modalities: ["existing_account"], orderingCountries: ["PT"], realActions: false, realActionTenants: [] });
    expect(r.body.countries.find((c: any) => c.code === "ES")).toMatchObject({ envAllows: false, effective: false });
    expect(r.body.countries.find((c: any) => c.code === "ES").lockedReason).toBeTruthy();
    expect(r.body.credentials.find((c: any) => c.id === "partner").configured).toBe(true);
    expect(r.text).not.toContain(SECRET);
    expect(r.body.history[0]).toMatchObject({ actor: "operator:root", action: "telephony.config.update" });
    const saved = (await store.getConfig())!;
    expect(parseCentralConfig(JSON.stringify(saved.config))).toEqual({ mode: "live", modalities: ["existing_account", "partner_link"], orderingCountries: ["FR", "PT"], partnerPublicUrl: "https://zadarma.com/es/", pilotTenants: ["empresa-a"] });
    // Editar una versión antigua no pisa la nueva
    expect((await call("PUT", "/telephony/provider/config", { as: "root", body: config({ mode: "off" }) })).status).toBe(409);
  });
});

describe("empresas", () => {
  it("solo recuentos y estados; tolera empresas sin las tablas o sin conexión", async () => {
    const r = await call("GET", "/telephony/companies", { as: "sol" });
    expect(r.status).toBe(200);
    const by = Object.fromEntries(r.body.companies.map((c: any) => [c.tenantId, c]));
    expect(by["empresa-a"]).toMatchObject({ data: "ok", linkState: "active", modality: "reseller_api", numberCount: 2, services: ["voice"], attribution: "unconfirmed", pilot: true });
    expect(by["empresa-a"].incidents).toEqual([{ code: "orders_failed", label: "Pedidos fallidos", count: 1 }]);
    expect(by["empresa-b"]).toMatchObject({ data: "not_installed", numberCount: null, services: [] });
    expect(by["empresa-c"]).toMatchObject({ data: "unavailable" });
    expect(r.text).not.toContain(SECRET);
    const one = await call("GET", "/telephony/companies/empresa-a", { as: "sol" });
    expect(one.body.detail.numbers[0]).toEqual({ status: "active", country: "PT", count: 2 });
    expect((await call("GET", "/telephony/companies/no-existe", { as: "sol" })).status).toBe(404);
  });

  it("la sonda trabaja en solo lectura, no pide teléfonos ni titulares y entiende la falta de tablas", async () => {
    const sql: string[] = [];
    let ended = 0;
    const probe = mysqlTelephonyProbe(async () => "mysql://x", async () => ({
      query: async (q) => {
        sql.push(q);
        if (q.startsWith("SELECT")) throw Object.assign(new Error("no table"), { code: "ER_NO_SUCH_TABLE" });
        return [[], null];
      },
      end: async () => void ended++,
    }));
    expect(await probe("x")).toMatchObject({ installed: false });
    expect(sql[0]).toBe("SET SESSION TRANSACTION READ ONLY");
    expect(ended).toBe(1);
    expect(inferModality({ linkState: "active", confirmation: "unknown", accountPath: "create" })).toBe("partner_link");
    expect(sql.join(" ")).not.toMatch(/e164|holder|balance|provider_user_id|zadarma_calls|zadarma_sms|email/i);
    expect(companyRow({ id: "x", displayName: "X", status: "active" }, null, null)).toMatchObject({ data: "unavailable", licensed: null });
  });
});

describe("economía", () => {
  const topup = { kind: "topup", tenantId: "empresa-a", date: "2026-11-10", amountMinor: 10_000, currency: "EUR", reference: "REC-1" };

  it("solo administración: ventas no la ve y soporte tampoco", async () => {
    expect((await call("GET", "/telephony/economics", { as: "vera" })).status).toBe(403);
    expect((await call("GET", "/telephony/economics", { as: "sol" })).status).toBe(403);
    expect((await call("POST", "/telephony/entries", { bearer: SERVICE, body: topup })).status).toBe(403);
  });

  it("no hay comisión estimada sin atribución confirmada, y la estimación nunca es un ingreso confirmado", async () => {
    expect((await call("POST", "/telephony/rates", { as: "root", body: { rateBps: 800, validFrom: "2026-01-01" } })).status).toBe(200);
    expect((await call("POST", "/telephony/rates", { as: "root", body: { rateBps: 500, validFrom: "2026-06-01" } })).status).toBe(409);
    expect((await call("POST", "/telephony/entries", { as: "root", body: topup })).status).toBe(200);
    let r = await call("GET", "/telephony/economics", { as: "root" });
    expect(r.body.totals).toEqual([expect.objectContaining({ currency: "EUR", topupsMinor: 10_000, unattributedTopupsMinor: 10_000, estimatedMinor: 0, confirmedMinor: 0, receivedMinor: 0 })]);
    expect(r.body.attributions.find((a: any) => a.tenantId === "empresa-b").state).toBe("unconfirmed");
    expect((await call("PUT", "/telephony/attribution/empresa-a", { as: "root", body: { state: "confirmed" } })).status).toBe(400);
    expect((await call("PUT", "/telephony/attribution/empresa-a", { as: "root", body: { state: "confirmed", attributedFrom: "2026-11-01", note: "Extracto ficticio" } })).status).toBe(200);
    r = await call("GET", "/telephony/economics", { as: "root" });
    expect(r.body.totals[0]).toMatchObject({ estimatedMinor: 800, confirmedMinor: 0, receivedMinor: 0, pendingMinor: 0 });
    expect((await registryStore.listEvents("empresa-a", 20)).some((e: any) => e.action === "telephony.attribution")).toBe(true);
  });

  it("importar liquidaciones: valida todo antes, no duplica al reimportar y avisa de conflictos", async () => {
    const csv = "fecha_liquidacion;periodo;importe;moneda;referencia;empresa\n2026-12-01;2026-11;6,00;EUR;LIQ-1;\n2026-12-15;2026-11;2,50;EUR;LIQ-2;empresa-a";
    const imp = (body: unknown) => call("POST", "/telephony/settlements/import", { as: "root", body });
    expect((await imp({ csv: `${csv}\n2026-02-30;2026-11;1;EUR;LIQ-3;` })).body).toMatchObject({ applied: false, inserted: 0, errors: [{ line: 4 }] });
    expect((await imp({ csv: `${csv}\n2026-12-15;2026-11;1;EUR;LIQ-4;no-existe` })).body.applied).toBe(false);
    expect((await imp({ csv, dryRun: true })).body).toMatchObject({ applied: false, inserted: 2, duplicates: 0 });
    expect((await imp({ csv })).body).toMatchObject({ applied: true, inserted: 2, duplicates: 0 });
    expect((await imp({ csv })).body).toMatchObject({ applied: true, inserted: 0, duplicates: 2 });
    expect((await imp({ csv: csv.replace("6,00", "7,00") })).body).toMatchObject({ applied: false, errors: [{ line: 2 }] });
    const r = await call("GET", "/telephony/economics?from=2026-11&to=2026-11", { as: "root" });
    expect(r.body.periods).toEqual([expect.objectContaining({ period: "2026-11", receivedMinor: 850, confirmedMinor: 0, pendingMinor: -850 })]);
    expect(r.body.history.map((h: any) => h.action)).toContain("telephony.economics.settlements_import");
  });

  it("anular libera el movimiento para corregirlo", async () => {
    const list = (await call("GET", "/telephony/economics", { as: "root" })).body.entries;
    const id = list.find((e: any) => e.reference === "LIQ-1").id;
    expect((await call("POST", `/telephony/entries/${id}/void`, { as: "root", body: { reason: "Importe erróneo" } })).status).toBe(200);
    expect((await call("POST", `/telephony/entries/${id}/void`, { as: "root", body: { reason: "Importe erróneo" } })).status).toBe(404);
    expect((await call("POST", "/telephony/entries", { as: "root", body: { kind: "settlement", period: "2026-11", date: "2026-12-01", amountMinor: 700, currency: "EUR", reference: "LIQ-1" } })).status).toBe(200);
  });
});
