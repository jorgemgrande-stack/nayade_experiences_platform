/**
 * Compra y registro de dominios con pago y proveedor SIMULADOS: precio, titular, cobro, alta única, resultados dudosos,
 * devolución pendiente, permisos y configuración. Nada sale a la red.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, describe, expect, it } from "vitest";
import { authenticate, type Scope } from "./controlPlane/auth";
import { createDinahostingRegistration, registrationParams } from "./controlPlane/dinahostingRegistration";
import { createDinahostingClient } from "./controlPlane/dinahostingClient";
import {
  ATTEMPT_TIMEOUT_MS,
  createDomainOrders,
  DomainOrderError,
  MemoryDomainOrderStore,
  parseSalePrices,
  PAYMENT_TTL_MS,
  registrationPayment,
  UNREGISTERED_GRACE_MS,
  type DomainOrder,
  type DomainOrderDeps,
  type OrderRegistrar,
} from "./commerce/domainOrders";
import { createDomainOrdersOperatorRouter, createDomainOrdersRouter } from "./commerce/domainOrdersApi";
import { billingPayments, simulatedPayments } from "./commerce/domainPayments";
import { MemoryDomainRenewalStore } from "./commerce/domainRenewals";
import { domainPurchaseFromEnv } from "./commerce/domainPurchaseConfig";
import { simulatedRegistrar } from "./commerce/domainRegistrar";
import { normalizePhone, registrantProblems, registrantSchema, withVat, type Registrant } from "../shared/domainOrders";

const PERSON: Registrant = { holderType: "person", firstName: "Ana", lastName: "Ensayo Prueba", idNumber: "12345678Z", email: "ana@example.test", phone: "+34 600 000 000", address: "Calle de Prueba 1", city: "Madrid", province: "Madrid", postalCode: "28001", country: "ES" };
const COMPANY: Registrant = { ...PERSON, holderType: "company", organizationName: "Hotel Ensayo SL", legalForm: 47, idNumber: "B12345674", contactIdNumber: "12345678Z" };
const PRICES = { es: { firstCents: 1900, renewCents: 1900 }, com: { firstCents: 2200, renewCents: 2200 } };
const TOTAL_ES = withVat(1900).totalCents;

function setup(o: Partial<DomainOrderDeps> & { registrar?: Partial<OrderRegistrar> } = {}) {
  let now = 1_000_000;
  const calls: string[] = [];
  const registrar: OrderRegistrar = {
    isAvailable: async () => true,
    price: async (_tld, action) => (action === "create" ? 975 : 1400),
    balanceCents: async () => 10_000,
    legalForms: async () => [{ id: 47, name: "Asociación" }],
    register: async (r) => (calls.push(r.domain), "success"),
    resolve: async () => "unknown",
    ...o.registrar,
  };
  const store = new MemoryDomainOrderStore();
  const alerts: DomainOrder[] = [];
  const deps: DomainOrderDeps = { mode: "simulated", tenants: new Set(["*"]), store, payments: simulatedPayments(), prices: PRICES, tenantExists: async (t) => t !== "t9-nadie", alert: async (x) => void alerts.push(x), now: () => now, ...o, registrar };
  const svc = createDomainOrders(deps);
  const buy = (tenant = "t1-uno", domain = "miempresa.es", extra: Partial<Parameters<typeof svc.create>[1]> = {}) =>
    svc.create(tenant, { orderKey: `clave-${tenant}-${domain}`, domain, expectedTotalCents: TOTAL_ES, registrant: PERSON, requestedBy: "user:1", returnUrl: null, ...extra });
  return { svc, store, calls, alerts, buy, registrar, advanceTime: (ms: number) => (now += ms) };
}

const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof DomainOrderError ? e.code : String(e)));

describe("titular y precio", () => {
  it("reglas por extensión: .es exige documento y vínculo; la sociedad, razón social, forma y contacto", () => {
    expect(registrantProblems(registrantSchema.parse(PERSON), "es")).toEqual([]);
    expect(registrantProblems(registrantSchema.parse({ ...PERSON, idNumber: undefined }), "es")).toEqual(["idNumber"]);
    expect(registrantProblems(registrantSchema.parse({ ...PERSON, idNumber: undefined }), "com")).toEqual([]);
    expect(registrantProblems(registrantSchema.parse({ ...PERSON, country: "de" }), "es")).toEqual(["spainLink"]);
    expect(registrantProblems(registrantSchema.parse({ ...PERSON, country: "DE", spainLink: true }), "es")).toEqual([]);
    expect(registrantProblems(registrantSchema.parse({ ...PERSON, holderType: "company" }), "es").sort()).toEqual(["contactIdNumber", "legalForm", "organizationName"]);
    expect(registrantProblems(registrantSchema.parse(COMPANY), "es")).toEqual([]);
    expect(normalizePhone("+34 600 00 00 00")).toBe("+34.600000000");
    expect(normalizePhone("+49 30 1234567")).toBe("+49.301234567");
    for (const bad of ["600000000", "+34 123", "abc"]) expect(normalizePhone(bad), bad).toBeNull();
  });

  it("precio de venta con IVA y renovación; la tarifa del proveedor no sale", async () => {
    const q = await setup().svc.quote("t1-uno", "miempresa.es");
    expect(q.firstYear).toEqual({ netCents: 1900, vatCents: 399, totalCents: 2299 });
    expect(q.renewal.totalCents).toBe(2299);
    expect(JSON.stringify(q)).not.toMatch(/975|1400|provider|balance/);
  });

  it("no se vende por debajo de la tarifa sin promoción, ni sin precio configurado, ni un dominio ocupado", async () => {
    expect(await code(setup({ prices: { es: { firstCents: 1200, renewCents: 1900 } } }).svc.quote("t1-uno", "a.es"))).toBe("tld_not_for_sale");
    expect(await code(setup().svc.quote("t1-uno", "a.net"))).toBe("tld_not_for_sale");
    expect(await code(setup({ registrar: { isAvailable: async () => false } }).svc.quote("t1-uno", "a.es"))).toBe("domain_unavailable");
    expect(parseSalePrices('{"es":{"first":1900,"renew":2000},"com":{"first":-1,"renew":5},"dev":{"first":1,"renew":1}}')).toEqual({ es: { firstCents: 1900, renewCents: 2000 } });
    expect(parseSalePrices("no es json")).toEqual({});
  });
});

describe("recorrido de compra", () => {
  it("pagar → registrar → registrado a nombre del titular, sin documento ni coste en la vista", async () => {
    const s = setup();
    const created = await s.buy();
    expect(created).toMatchObject({ status: "awaiting_payment", holder: "Ana Ensayo Prueba", simulated: true });
    expect(s.calls).toEqual([]);
    const done = await s.svc.simulatePayment("t1-uno", created.id);
    expect(done.status).toBe("registered");
    expect(done.registeredAt).not.toBeNull();
    expect(s.calls).toEqual(["miempresa.es"]);
    expect(JSON.stringify(done)).not.toMatch(/12345678Z|providerCost|sim:/);
    expect((await s.svc.state("t1-uno")).orders).toHaveLength(1);
    expect((await s.svc.state("t2-dos")).orders).toEqual([]);
  });

  it("sin duplicados: misma clave = mismo pedido; mismo dominio desde otra empresa, rechazado; repetir no registra dos veces", async () => {
    const s = setup();
    const a = await s.buy();
    expect((await s.buy()).id).toBe(a.id);
    expect(await code(s.buy("t2-dos"))).toBe("domain_taken");
    await Promise.all([s.svc.simulatePayment("t1-uno", a.id), s.svc.simulatePayment("t1-uno", a.id).catch(() => null), s.svc.sweep(), s.svc.refresh("t1-uno", a.id)]);
    await s.svc.sweep();
    expect(s.calls).toEqual(["miempresa.es"]);
  });

  it("precio cambiado, titular incompleto o saldo insuficiente: no se crea pedido ni cobro", async () => {
    const s = setup();
    expect(await code(s.buy("t1-uno", "a.es", { expectedTotalCents: 100 }))).toBe("price_changed");
    expect(await code(s.buy("t1-uno", "a.es", { registrant: { ...PERSON, idNumber: undefined } }))).toBe("invalid_registrant");
    expect(await code(setup({ registrar: { balanceCents: async () => 0 } }).buy())).toBe("registrar_unavailable");
    expect(s.store.rows).toEqual([]);
  });

  it("ocupado entre el pago y el alta: no se envía el alta y queda devolución pendiente", async () => {
    let free = true;
    const s = setup({ registrar: { isAvailable: async () => free } });
    const a = await s.buy();
    free = false;
    expect((await s.svc.simulatePayment("t1-uno", a.id)).status).toBe("refund_required");
    expect(s.calls).toEqual([]);
  });

  it("rechazo del registrador: devolución pendiente, aviso y anotación por el operador", async () => {
    const s = setup({ registrar: { register: async () => "rejected" } });
    const a = await s.buy();
    expect((await s.svc.simulatePayment("t1-uno", a.id)).status).toBe("refund_required");
    expect(s.alerts.map((x) => x.status)).toEqual(["refund_required"]);
    expect((await s.svc.markRefunded(a.id, "re_prueba_1")).status).toBe("refunded");
    expect(await code(s.svc.markRefunded(a.id, "re_prueba_2"))).toBe("invalid_state");
    // El dominio vuelve a estar libre para pedirlo
    expect((await s.buy("t2-dos")).status).toBe("awaiting_payment");
  });

  it("resultado incierto: se consulta, nunca se reenvía; si aparece en la cuenta, registrado", async () => {
    let state: "unknown" | "in_account" = "unknown";
    let sent = 0;
    const s = setup({ registrar: { register: async () => (sent++, "uncertain"), resolve: async () => state } });
    const a = await s.buy();
    expect((await s.svc.simulatePayment("t1-uno", a.id)).status).toBe("review");
    s.advanceTime(UNREGISTERED_GRACE_MS * 2);
    expect((await s.svc.refresh("t1-uno", a.id)).status).toBe("review");
    state = "in_account";
    expect((await s.svc.refresh("t1-uno", a.id)).status).toBe("registered");
    expect(sent).toBe(1);
  });

  it("incierto y libre: solo pasado el plazo se da por no registrado; «pendiente» nunca por esa vía", async () => {
    const s = setup({ registrar: { register: async () => "uncertain", resolve: async () => "not_registered" } });
    const a = await s.buy();
    await s.svc.simulatePayment("t1-uno", a.id);
    expect((await s.svc.refresh("t1-uno", a.id)).status).toBe("review");
    s.advanceTime(UNREGISTERED_GRACE_MS + 1);
    expect((await s.svc.refresh("t1-uno", a.id)).status).toBe("refund_required");
    const p = setup({ registrar: { register: async () => "pending", resolve: async () => "not_registered" } });
    const b = await p.buy();
    await p.svc.simulatePayment("t1-uno", b.id);
    p.advanceTime(UNREGISTERED_GRACE_MS + 1);
    expect((await p.svc.refresh("t1-uno", b.id)).status).toBe("review");
  });

  it("proceso caído a mitad del alta: pasa a revisión sin volver a enviarla", async () => {
    let sent = 0;
    const s = setup({ registrar: { register: () => (sent++, new Promise(() => undefined)) } });
    const a = await s.buy();
    void s.svc.simulatePayment("t1-uno", a.id);
    await new Promise((r) => setTimeout(r, 20));
    s.advanceTime(ATTEMPT_TIMEOUT_MS + 1);
    await s.svc.sweep();
    expect((await s.store.get(a.id))!.status).toBe("review");
    expect(sent).toBe(1);
  });

  it("cancelar o dejar caducar no registra; un pago tardío queda para devolver; lo pagado no se cancela", async () => {
    const s = setup();
    const a = await s.buy();
    expect((await s.svc.cancel("t1-uno", a.id)).status).toBe("cancelled");
    const row = (await s.store.get(a.id))!;
    await s.store.update(a.id, row.version, { paymentRef: `sim:paid:${a.id}` }, 1_000_000);
    await s.svc.sweep();
    expect((await s.store.get(a.id))!.status).toBe("refund_required");
    expect(s.calls).toEqual([]);

    const b = await s.buy("t1-uno", "otro.es");
    s.advanceTime(PAYMENT_TTL_MS + 1);
    await s.svc.sweep();
    expect((await s.store.get(b.id))!.status).toBe("cancelled");

    let free = true;
    const p = setup({ registrar: { isAvailable: async () => (free ? true : Promise.reject(new Error("caído"))) } });
    const c = await p.buy();
    free = false;
    await p.svc.simulatePayment("t1-uno", c.id);
    expect(await code(p.svc.cancel("t1-uno", c.id))).toBe("invalid_state");
  });

  it("apagada, empresa no autorizada, inexistente o pedido ajeno", async () => {
    for (const off of [setup({ mode: "off" }), setup({ tenants: new Set(["t2-dos"]) }), setup({ prices: {} })]) {
      expect(await off.svc.state("t1-uno")).toMatchObject({ enabled: false, orders: [] });
      expect(await code(off.buy())).toBe("not_enabled");
    }
    expect(await code(setup().svc.quote("t9-nadie", "a.es"))).toBe("not_found");
    const s = setup();
    const a = await s.buy();
    expect(await code(s.svc.refresh("t2-dos", a.id))).toBe("not_found");
    expect(await code(s.svc.simulatePayment("t2-dos", a.id))).toBe("not_found");
  });

  it("el pago simulado no existe en modo real", async () => {
    const s = setup({ mode: "real" });
    const a = await s.buy();
    expect(await code(s.svc.simulatePayment("t1-uno", a.id))).toBe("not_found");
    expect(s.calls).toEqual([]);
  });
});

describe("registrador", () => {
  const fakeFetch = (answer: unknown) => {
    const sent: URLSearchParams[] = [];
    const f = (async (_u: string, init: RequestInit) => (sent.push(init.body as URLSearchParams), new Response(JSON.stringify(answer)))) as unknown as typeof fetch;
    return { sent, f };
  };

  it("el simulado consulta disponibilidad y tarifas, pero no envía ningún alta", async () => {
    const { sent, f } = fakeFetch({ responseCode: 1000, data: true });
    const r = simulatedRegistrar(createDinahostingClient({ username: "u", password: "p", fetch: f }));
    await r.isAvailable("a.es");
    expect(await r.register({ domain: "a.es", registrant: PERSON })).toBe("success");
    expect(await r.register({ domain: "rechazo-a.es", registrant: PERSON })).toBe("rejected");
    expect(sent.map((p) => p.get("command"))).toEqual(["Domain_CheckForRegister"]);
  });

  it("claves del alta: titular sociedad con forma jurídica; los demás contactos, la persona", () => {
    const p = registrationParams("hotel.es", COMPANY);
    expect(p).toMatchObject({ command: "Billing_Buy_Domain", domain: "hotel.es", period: "1", "contacts[RegistrantOrganizationName]": "Hotel Ensayo SL", "contacts[RegistrantLegalForm]": "47", "contacts[RegistrantIdentification]": "B12345674", "contacts[AdminIdentification]": "12345678Z", "contacts[TechPhone]": "+34.600000000" });
    expect(p["contacts[AdminOrganizationName]"]).toBeUndefined();
    expect(registrationParams("ana.es", PERSON)["contacts[RegistrantLegalForm]"]).toBeUndefined();
  });

  it("respuestas del alta: éxito, rechazo, en curso e incierto; una sola petición y sin credenciales en el cuerpo", async () => {
    for (const [answer, outcome] of [[{ responseCode: 1000 }, "success"], [{ responseCode: 1001 }, "pending"], [{ responseCode: 3608 }, "rejected"], [{ responseCode: 2500 }, "uncertain"], [{ raro: 1 }, "uncertain"]] as const) {
      const { sent, f } = fakeFetch(answer);
      expect(await createDinahostingRegistration({ username: "u", password: "clave-sintetica", fetch: f })("a.es", PERSON)).toBe(outcome);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.toString()).not.toContain("clave-sintetica");
    }
    const down = (async () => Promise.reject(new Error("red"))) as unknown as typeof fetch;
    expect(await createDinahostingRegistration({ username: "u", password: "p", fetch: down })("a.es", PERSON)).toBe("uncertain");
  });

  it("configuración: apagada por defecto; simulada solo con empresas y precios; real exige Stripe live", () => {
    const store = new MemoryDomainOrderStore();
    const client = createDinahostingClient({ username: "u", password: "p" });
    const env = { CP_DOMAIN_PURCHASE_TENANTS: "t1-uno", CP_DOMAIN_SALE_PRICES: '{"es":{"first":1900,"renew":1900}}', CP_DINAHOSTING_API_USER: "u", CP_DINAHOSTING_API_PASSWORD: "p" };
    const of = (e: Record<string, string>, o: Partial<Parameters<typeof domainPurchaseFromEnv>[1]> = {}) => domainPurchaseFromEnv(e, { client, store, stripeMode: "test", ...o });
    expect(of(env).mode).toBe("off");
    expect(of({ ...env, CP_DOMAIN_PURCHASE_MODE: "simulated" }).mode).toBe("simulated");
    expect(of({ ...env, CP_DOMAIN_PURCHASE_MODE: "simulated", CP_DOMAIN_PURCHASE_TENANTS: "" }).reason).toBe("no_tenants");
    expect(of({ ...env, CP_DOMAIN_PURCHASE_MODE: "simulated", CP_DOMAIN_SALE_PRICES: "" }).reason).toBe("no_sale_prices");
    expect(of({ ...env, CP_DOMAIN_PURCHASE_MODE: "simulated" }, { store: null }).reason).toBe("migration_0054_missing");
    expect(of({ ...env, CP_DOMAIN_PURCHASE_MODE: "real" }).reason).toBe("stripe_not_live");
    expect(of({ ...env, CP_DOMAIN_PURCHASE_MODE: "real", CP_DOMAIN_AUTORENEW_CHECKED: "1" }, { stripeMode: "live", renewals: new MemoryDomainRenewalStore() }).mode).toBe("real");
  });

  it("la orden de compra solo está en su fichero y solo se construye en modo real", () => {
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /(?<!\.test)\.ts$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const rel = (f: string) => path.relative(__dirname, f).replace(/\\/g, "/");
    expect(files(__dirname).filter((f) => fs.readFileSync(f, "utf8").includes("Billing_Buy_Domain")).map(rel)).toEqual(["controlPlane/dinahostingRegistration.ts"]);
    expect(files(__dirname).filter((f) => fs.readFileSync(f, "utf8").includes("createDinahostingRegistration(")).map(rel).sort()).toEqual(["commerce/domainPurchaseConfig.ts", "controlPlane/dinahostingRegistration.ts"]);
  }, 30_000);
});

describe("cobro real (con el circuito de cargos de mentira)", () => {
  const order = { ...registrationPayment({ id: 7, tenantId: "t1-uno", orderKey: "clave-0001", domain: "a.es", netCents: 1900, requestedBy: "user:1" } as DomainOrder), paymentRef: "charge:3" };
  const company = { name: "Hotel", legalName: "Hotel SL", taxId: "B12345674", address: "Calle 1", postalCode: "28001", city: "Madrid", country: "ES" };
  const make = (o: Partial<Parameters<typeof billingPayments>[0]> = {}) => {
    const seen: unknown[] = [];
    let paymentStatus = "pending";
    const p = billingPayments({
      charges: { create: async (i) => (seen.push(i), { charge: { id: 3 }, created: true }) as never, approve: async () => ({}) as never },
      links: { paymentLink: async (_id, _actor, opts) => (seen.push(opts), { url: "https://checkout.stripe.com/x" }) as never },
      invoiceOfCharge: async () => ({ paymentStatus }),
      companyOfTenant: async () => 5,
      company: async () => company,
      tenantDomains: async () => ["empresa.example"],
      now: () => Date.UTC(2026, 11, 4),
      ...o,
    });
    return { p, seen, pay: () => (paymentStatus = "paid") };
  };

  it("cargo extraordinario con clave propia, 21 % y vuelta al panel; pagado solo cuando lo está la factura", async () => {
    const { p, seen, pay } = make();
    expect(await p.start(order, "https://empresa.example/admin/configuracion/dominios")).toEqual({ ref: "charge:3", url: "https://checkout.stripe.com/x" });
    expect(seen[0]).toMatchObject({ idempotencyKey: "domain:t1-uno:clave-0001", companyId: 5, amountCents: 1900, taxRateBp: 2100, billingRef: "domain:7" });
    expect(seen[1]).toMatchObject({ successUrl: "https://empresa.example/admin/configuracion/dominios" });
    expect(await p.state(order)).toBe("pending");
    pay();
    expect(await p.state(order)).toBe("paid");
  });

  it("sin datos fiscales, fuera de España o con vuelta a otra web: no hay cargo", async () => {
    expect(await code(make({ company: async () => ({ ...company, taxId: null }) }).p.precheck("t1-uno"))).toBe("fiscal_data");
    expect(await code(make({ company: async () => ({ ...company, postalCode: "35001" }) }).p.precheck("t1-uno"))).toBe("fiscal_data");
    const { p, seen } = make();
    expect(await code(p.start(order, "https://otra.example/x"))).toBe("invalid_request");
    expect(await code(p.start(order, "http://empresa.example/x"))).toBe("invalid_request");
    expect(seen).toEqual([]);
  });
});

describe("permisos y cadena HTTP", () => {
  const token = (id: string, scopes: Scope[]) => ({ id, sha256: crypto.createHash("sha256").update(id).digest("hex"), scopes });
  const BUYER = "token-sintetico-comprador", OTHER = "token-sintetico-sin-compra", OPERATOR = "token-sintetico-operador";
  const s = setup();
  const app = express();
  app.use(express.json());
  app.use(authenticate([token(BUYER, ["commerce:domain-register"]), token(OTHER, ["commerce:domain-search", "commerce:support", "commerce:purchase"]), token(OPERATOR, ["margins:read", "billing:write"])]));
  app.use("/commerce", createDomainOrdersRouter(s.svc));
  app.use(createDomainOrdersOperatorRouter(s.svc));
  const server = http.createServer(app).listen(0);
  afterAll(() => void server.close());
  const call = async (who: string, method: string, url: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, text: await r.text() };
  };
  const body = { orderKey: "clave-http-0001", domain: "web.es", expectedTotalCents: TOTAL_ES, registrant: PERSON, acceptTerms: true, requestedBy: "user:1", returnUrl: null };

  it("solo el permiso de registro abre la compra; buscar, soporte y compras de módulos no", async () => {
    for (const [method, url, b] of [["GET", "/commerce/tenants/t1-uno/domain-orders"], ["POST", "/commerce/tenants/t1-uno/domain-quote", { domain: "web.es" }], ["POST", "/commerce/tenants/t1-uno/domain-orders", body], ["POST", "/commerce/tenants/t1-uno/domain-orders/1/simulate-payment", {}]] as const) {
      expect((await call(OTHER, method, url, b)).status, url).toBe(403);
    }
    expect((await call(BUYER, "GET", "/domain-orders")).status).toBe(403);
    expect(s.store.rows).toEqual([]);
  });

  it("compra completa por HTTP; sin aceptar las condiciones no hay pedido; el operador ve motivo y coste", async () => {
    expect((await call(BUYER, "POST", "/commerce/tenants/t1-uno/domain-orders", { ...body, acceptTerms: false })).status).toBe(400);
    const created = await call(BUYER, "POST", "/commerce/tenants/t1-uno/domain-orders", body);
    expect(created.status).toBe(200);
    const id = JSON.parse(created.text).order.id as number;
    const paid = await call(BUYER, "POST", `/commerce/tenants/t1-uno/domain-orders/${id}/simulate-payment`, {});
    expect(JSON.parse(paid.text).order.status).toBe("registered");
    expect(paid.text).not.toMatch(/providerCost|12345678Z/);
    expect((await call(OPERATOR, "GET", "/domain-orders")).text).toContain("providerCostCents");
  });
});
