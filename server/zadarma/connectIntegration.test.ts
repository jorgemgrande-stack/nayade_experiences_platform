/**
 * Integración del Core con el registro central de solicitudes de Connect y con las variables del socio. Sin red (cliente HTTP
 * con `fetch` simulado), sin proveedor, sin correo, claves ficticias:
 *  - canal firmado: firma, verificación y reglas de cada respuesta del plano de control;
 *  - «solicitar Connect» desde el panel de una empresa (sin duplicar; otra empresa no ve la solicitud);
 *  - lo leído del proveedor se comunica al registro central sin romper la lectura si el canal falla;
 *  - variables del socio (ZADARMA_PARTNER_*) separadas de las credenciales de cada empresa.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sin base de datos: el RBAC cae a la regla de siempre (rol de administración)
vi.mock("../db", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), getDb: async () => null }));
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import { loadCentralConfig, setCentralReader } from "./centralConfig";
import type { TrpcContext } from "../_core/context";
import { zadarmaRouter } from "./router";
import { connectChannel, partnerCredentials, partnerOperatorTenant, partnerRegistrationOpen, zadarmaDeps } from "./runtime";
import { ConnectChannelUnavailable, MemoryConnectRequestChannel, httpConnectRequestChannel, parseApiFacts, signConnectOp, verifyConnectOp } from "./connectChannel";
import { MemoryPartnerClientStore, PartnerService, requestConnect, tenantSpainJourney } from "./partnerClients";
import { SimDirectory, SimulatedZadarmaClient } from "./simulated";
import { MemoryZadarmaStore } from "./store";

const env = { ...process.env };
const actor = { type: "operator", id: "test" } as never;
const SECRET = "valor-ficticio-que-no-debe-salir-0000000000";

const ctx = (user: { id: number; role: string } | null): TrpcContext =>
  ({ user, req: { protocol: "https", headers: {}, socket: {} }, res: { clearCookie: () => {}, cookie: () => {} } }) as unknown as TrpcContext;
const caller = (user: { id: number; role: string } | null) => zadarmaRouter.createCaller(ctx(user));
async function licence(tenants: string[]) {
  const store = new MemoryCapabilityStore();
  for (const t of tenants) await store.apply(t, [{ capabilityId: "voice-ai", siteId: "", status: "active", validUntil: null, source: "courtesy:1" }], { actor, now: 1 } as never);
  configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
}

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  process.env.ZADARMA_MODE = "simulated";
  setCentralReader(async () => null);
});
afterEach(() => {
  _resetCapabilityAccessForTests();
  setCentralReader(null);
  process.env = { ...env };
});

describe("canal firmado (cliente del Core)", () => {
  const reply = (status: number, body: unknown = {}): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  const i = { tenantId: "empresa-a", service: "telephony" as const, locale: "de" as const, name: "Ana", email: "ana@example.test" };

  it("firma y verifica; un secreto corto, otro secreto o hechos mal formados no pasan", async () => {
    const t = await signConnectOp(SECRET, { op: "submit", tid: "empresa-a", service: "telephony", locale: "es", name: "Ana", email: "Ana@Example.test" });
    expect(await verifyConnectOp(t, SECRET)).toMatchObject({ op: "submit", tid: "empresa-a", email: "ana@example.test", locale: "es" });
    expect(await verifyConnectOp(t, "otro-secreto-de-al-menos-32-caracteres-ficticio")).toBeNull();
    expect(await verifyConnectOp(t, "corto")).toBeNull();
    expect(parseApiFacts({ confirmed: true, funded: null, extra: 1 })).toEqual({ confirmed: true, funded: null });
    expect(parseApiFacts({ confirmed: "yes" })).toBeNull();
    expect(parseApiFacts([true])).toBeNull();
  });

  it("interpreta 201 como creada, 200 como ya abierta y falla cerrado ante cualquier otra cosa", async () => {
    const mk = (f: typeof fetch) => httpConnectRequestChannel({ url: "http://cp.test/x", secret: SECRET, fetchImpl: f });
    expect(await mk(reply(201, { id: 5, status: "requested", created: true })).submit(i)).toEqual({ id: 5, status: "requested", created: true });
    expect(await mk(reply(200, { id: 5, status: "in_progress", created: false })).submit(i)).toEqual({ id: 5, status: "in_progress", created: false });
    for (const f of [reply(500), reply(401), reply(404), reply(200, { nope: 1 }), (async () => { throw new Error("red"); }) as unknown as typeof fetch]) {
      await expect(mk(f).submit(i)).rejects.toBeInstanceOf(ConnectChannelUnavailable);
    }
    await expect(httpConnectRequestChannel({ secret: "corto", fetchImpl: reply(201) }).submit(i)).rejects.toBeInstanceOf(ConnectChannelUnavailable);
    expect(await mk(reply(404)).sync({ tenantId: "x", service: "telephony", by: "big-elephant", facts: {} })).toBe(false);
    expect(await mk(reply(200, { ok: true })).sync({ tenantId: "x", service: "telephony", by: "big-elephant", facts: {} })).toBe(true);
    await expect(mk(reply(403)).sync({ tenantId: "x", service: "telephony", by: "otra", facts: {} })).rejects.toBeInstanceOf(ConnectChannelUnavailable);
  });

  it("la petición lleva el token firmado y nada más (sin claves ni datos del proveedor)", async () => {
    let body = "";
    const f = (async (_u: unknown, init: RequestInit) => { body = String(init.body); return new Response(JSON.stringify({ id: 1, status: "requested" }), { status: 201 }); }) as unknown as typeof fetch;
    await httpConnectRequestChannel({ url: "http://cp.test/x", secret: SECRET, fetchImpl: f }).submit(i);
    expect(Object.keys(JSON.parse(body))).toEqual(["token"]);
    expect(body).not.toContain(SECRET);
  });
});

describe("solicitar Connect desde el panel de una empresa", () => {
  it("anota la solicitud, no duplica y no se mezcla con otra empresa", async () => {
    const channel = new MemoryConnectRequestChannel();
    const storeA = new MemoryZadarmaStore();
    const storeB = new MemoryZadarmaStore();
    const user = { name: "Ana", email: "ana@example.test" };
    expect((await tenantSpainJourney({ store: storeA })).steps[0].state).not.toBe("done");
    const a = await requestConnect({ store: storeA, tenantId: () => "emp-a" }, channel, user, "de");
    expect(a.created).toBe(true);
    expect(await requestConnect({ store: storeA, tenantId: () => "emp-a" }, channel, user, "es")).toMatchObject({ id: a.id, created: false });
    // Otra empresa tiene su propia solicitud y su recorrido sigue sin empezar
    expect((await tenantSpainJourney({ store: storeB })).steps[0].state).not.toBe("done");
    const b = await requestConnect({ store: storeB, tenantId: () => "emp-b" }, channel, user, "es");
    expect(b.created).toBe(true);
    expect(b.id).not.toBe(a.id);
    const ja = await tenantSpainJourney({ store: storeA });
    expect(ja.steps[0]).toMatchObject({ id: "request", state: "done", verification: "client" });
    expect(ja.steps.map((s) => s.verification)).toEqual(["client", "api", "api", "api", "client", "operator", "api", "client"]);
  });

  it("lo que la empresa ve en su numeración se comunica una vez y solo cuando cambia", async () => {
    const store = new MemoryZadarmaStore();
    const reported: unknown[] = [];
    const report = async (f: unknown) => void reported.push(f);
    await tenantSpainJourney({ store }, report);
    expect(reported).toEqual([]);
    await requestConnect({ store, tenantId: () => "emp-a" }, new MemoryConnectRequestChannel(), {}, "es");
    // Sin numeración conocida no hay nada que comunicar
    await tenantSpainJourney({ store }, report);
    expect(reported).toEqual([]);
    await store.saveAccount({ state: "active" });
    await tenantSpainJourney({ store }, report);
    await tenantSpainJourney({ store }, report);
    expect(reported).toEqual([{ numberOrdered: false, numberActive: false }]);
    // Si el canal falla, no se da por comunicado y se reintenta en la siguiente lectura
    const store2 = new MemoryZadarmaStore();
    await requestConnect({ store: store2, tenantId: () => "emp-b" }, new MemoryConnectRequestChannel(), {}, "es");
    await store2.saveAccount({ state: "active" });
    await tenantSpainJourney({ store: store2 }, async () => { throw new Error("caído"); });
    const again: unknown[] = [];
    await tenantSpainJourney({ store: store2 }, async (f) => void again.push(f));
    expect(again).toHaveLength(1);
  });

  it("sin sesión de administración no se puede solicitar", async () => {
    await licence(["emp-a"]);
    const e = await runWithTenant("emp-a", () => caller(null).requestConnect()).then(() => null, (x) => x);
    expect(e?.code).toMatch(/UNAUTHORIZED|FORBIDDEN/);
  });

  it("si el registro central no responde, la solicitud no se da por hecha y se puede repetir", async () => {
    const store = new MemoryZadarmaStore();
    const down = { submit: async () => { throw new ConnectChannelUnavailable(); }, sync: async () => false };
    await expect(requestConnect({ store, tenantId: () => "emp-a" }, down, { name: "Ana", email: "ana@example.test" }, "es")).rejects.toMatchObject({ code: "unavailable" });
    expect((await tenantSpainJourney({ store })).steps[0].state).not.toBe("done");
    const ok = new MemoryConnectRequestChannel();
    await requestConnect({ store, tenantId: () => "emp-a" }, ok, { name: "Ana", email: "ana@example.test" }, "es");
    expect((await tenantSpainJourney({ store })).steps[0].state).toBe("done");
  });
});

describe("lo leído del proveedor se comunica al registro central", () => {
  function setup(report: (t: string, f: unknown) => Promise<void>) {
    const sim = new SimulatedZadarmaClient(undefined, new SimDirectory());
    const store = new MemoryPartnerClientStore();
    const svc = new PartnerService({ store, partnerApi: async () => sim, mode: () => "simulated", realActionsOpen: () => false, registrationSwitch: () => false, now: () => new Date("2026-12-23T10:00:00Z"), report });
    return { svc, sim };
  }
  it("tras registrar y refrescar envía solo hechos true/false/null y nunca datos personales", async () => {
    const seen: Array<[string, unknown]> = [];
    const { svc } = setup(async (t, f) => void seen.push([t, f]));
    await svc.register({ tenantSlug: "empresa-uno", email: "cliente@uno.example", firstName: "Ana" }, { confirm: true, by: 1 });
    await svc.refresh("empresa-uno");
    expect(seen.length).toBeGreaterThanOrEqual(1);
    for (const [t, f] of seen) {
      expect(t).toBe("empresa-uno");
      for (const v of Object.values(f as Record<string, unknown>)) expect(v === null || typeof v === "boolean").toBe(true);
      expect(JSON.stringify(f)).not.toMatch(/example|Ana/);
    }
    expect(seen[0][1]).toMatchObject({ registrationFiled: true });
  });
  it("si el canal falla, el registro y la lectura siguen funcionando", async () => {
    const { svc } = setup(async () => { throw new Error("canal caído"); });
    const row = await svc.register({ tenantSlug: "empresa-dos", email: "cliente@dos.example", firstName: "Eva" }, { confirm: true, by: 1 });
    expect(row.tenantSlug).toBe("empresa-dos");
    await expect(svc.refresh("empresa-dos")).resolves.toBeTruthy();
  });
});

describe("variables del socio y separación de credenciales", () => {
  it("ZADARMA_PARTNER_KEY y _SECRET: ambas o ninguna", () => {
    delete process.env.ZADARMA_PARTNER_KEY;
    delete process.env.ZADARMA_PARTNER_SECRET;
    expect(partnerCredentials()).toBeNull();
    process.env.ZADARMA_PARTNER_KEY = "clave-ficticia";
    expect(partnerCredentials()).toBeNull();
    process.env.ZADARMA_PARTNER_SECRET = "secreto-ficticio";
    expect(partnerCredentials()).toEqual({ userKey: "clave-ficticia", userSecret: "secreto-ficticio" });
  });

  it("ZADARMA_PARTNER_TENANT identifica la empresa operadora (por defecto, big-elephant)", () => {
    delete process.env.ZADARMA_PARTNER_TENANT;
    expect(partnerOperatorTenant()).toBe("big-elephant");
    process.env.ZADARMA_PARTNER_TENANT = " Big-Elephant ";
    expect(partnerOperatorTenant()).toBe("big-elephant");
  });

  it("ZADARMA_PARTNER_REGISTRATION: solo «1» abre el registro real; «0» o ausente lo dejan cerrado", () => {
    delete process.env.ZADARMA_PARTNER_REGISTRATION;
    expect(partnerRegistrationOpen()).toBe(false);
    for (const v of ["0", "", "true", "yes", "2"]) { process.env.ZADARMA_PARTNER_REGISTRATION = v; expect(partnerRegistrationOpen()).toBe(false); }
    process.env.ZADARMA_PARTNER_REGISTRATION = "1";
    expect(partnerRegistrationOpen()).toBe(true);
  });

  it("las claves del socio NO sirven como credenciales de una empresa ni de consulta de catálogo", async () => {
    process.env.ZADARMA_MODE = "live";
    process.env.ZADARMA_PILOT_TENANTS = "emp-a";
    await loadCentralConfig();
    process.env.ZADARMA_PARTNER_KEY = "clave-socio-ficticia";
    process.env.ZADARMA_PARTNER_SECRET = "secreto-socio-ficticio";
    delete process.env.ZADARMA_CATALOG_KEY;
    delete process.env.ZADARMA_CATALOG_SECRET;
    await runWithTenant("emp-a", async () => {
      const d = zadarmaDeps();
      // La empresa no tiene sus claves en su bóveda: no se le presta la cuenta del socio
      expect(await d.hasCredentials()).toBe(false);
      await expect(d.api()).rejects.toMatchObject({ kind: "no_credentials" });
      expect(await d.catalogApi()).toBeNull();
      // El socio sí tiene su propio acceso, aparte
      expect(await d.partnerApi()).not.toBeNull();
    });
    delete process.env.ZADARMA_PARTNER_KEY;
    await runWithTenant("emp-a", async () => expect(await zadarmaDeps().partnerApi()).toBeNull());
  });

  it("el canal con el registro central es en memoria salvo en modo real (nada sale en simulación)", async () => {
    await runWithTenant("emp-a", async () => {
      process.env.ZADARMA_MODE = "simulated";
      expect(connectChannel()).toBe(connectChannel());
      expect(connectChannel()).toBeInstanceOf(MemoryConnectRequestChannel);
      process.env.ZADARMA_MODE = "live";
      process.env.ZADARMA_PILOT_TENANTS = "emp-a";
      await loadCentralConfig();
      expect(connectChannel()).not.toBeInstanceOf(MemoryConnectRequestChannel);
    });
  });
});

