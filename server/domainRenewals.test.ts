/**
 * Renovación de dominios: avisos a 30 y 15 días, pago, renovación manual anotada por el operador y sin duplicados.
 * Con pago simulado y sin red.
 */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, describe, expect, it } from "vitest";
import { authenticate, type Scope } from "./controlPlane/auth";
import { createDomainOrders, DomainOrderError, MemoryDomainOrderStore, oneYearAfter, type OrderRegistrar, type PaymentRequest } from "./commerce/domainOrders";
import { createDomainOrdersOperatorRouter, createDomainOrdersRouter } from "./commerce/domainOrdersApi";
import { createDomainRenewals, DAY_MS, deadlineOf, MemoryDomainRenewalStore, validUntil, type RenewalAlert, type RenewalNotice } from "./commerce/domainRenewals";
import { simulatedPayments } from "./commerce/domainPayments";
import { domainPurchaseFromEnv } from "./commerce/domainPurchaseConfig";
import { createDinahostingClient } from "./controlPlane/dinahostingClient";
import { extraTemplates } from "./mail/extraTemplates";
import { withVat, type Registrant } from "../shared/domainOrders";

const PERSON: Registrant = { holderType: "person", firstName: "Ana", lastName: "Prueba", idNumber: "12345678Z", email: "ana@example.test", phone: "+34 600 000 000", address: "Calle 1", city: "Madrid", province: "Madrid", postalCode: "28001", country: "ES" };
const TOTAL = withVat(1900).totalCents;

async function setup(o: { deliver?: boolean } = {}) {
  let now = Date.UTC(2026, 11, 4);
  const notices: RenewalNotice[] = [];
  const alerts: RenewalAlert[] = [];
  const charges: PaymentRequest[] = [];
  const registrar: OrderRegistrar = { isAvailable: async () => true, price: async () => 975, balanceCents: async () => 10_000, legalForms: async () => [], register: async () => "success", resolve: async () => "unknown" };
  const base = simulatedPayments();
  const payments = { ...base, start: async (p: PaymentRequest, back: string | null) => (charges.push(p), base.start(p, back)) };
  const store = new MemoryDomainOrderStore();
  const renewalStore = new MemoryDomainRenewalStore();
  let deliver = o.deliver ?? true;
  const renewals = createDomainRenewals({ orders: store, renewals: renewalStore, payments: () => payments, notify: async (n) => (deliver ? (notices.push(n), true) : false), alert: async (k) => void alerts.push(k), now: () => now });
  const orders = createDomainOrders({ mode: "simulated", tenants: new Set(["*"]), store, registrar, payments, prices: { es: { firstCents: 1900, renewCents: 1900 } }, tenantExists: async () => true, renewalsOf: renewals.currentFor, now: () => now });
  const created = await orders.create("t1-uno", { orderKey: "clave-0001", domain: "miempresa.es", expectedTotalCents: TOTAL, registrant: PERSON, requestedBy: "user:1", returnUrl: null });
  await orders.simulatePayment("t1-uno", created.id);
  const order = (await store.get(created.id))!;
  const at = (daysBefore: number) => (now = order.expiresAt! - daysBefore * DAY_MS);
  const view = async () => (await orders.state("t1-uno")).orders[0]!;
  const setNow = (ms: number) => (now = ms);
  /** Las mismas tablas, con las altas apagadas (sin registrador ni precios) y los cobros reales de mentira. */
  const off = () => {
    const reals: PaymentRequest[] = [];
    const real = { precheck: async () => undefined, start: async (p: PaymentRequest) => (reals.push(p), { ref: "charge:1", url: "https://checkout.stripe.com/x" }), state: async () => "pending" as const };
    const ren = createDomainRenewals({ orders: store, renewals: renewalStore, payments: (isSimulated) => (isSimulated ? payments : real), notify: async (n) => (notices.push(n), true), alert: async (k) => void alerts.push(k), now: () => now });
    const ord = createDomainOrders({ mode: "off", tenants: new Set(), store, registrar: null, payments, prices: {}, tenantExists: async () => true, renewalsOf: ren.currentFor, now: () => now });
    return { renewals: ren, orders: ord, reals };
  };
  return { off, orders, renewals, store, renewalStore, order, at, setNow, view, notices, alerts, charges, setDeliver: (v: boolean) => (deliver = v), now: () => now };
}
const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof DomainOrderError ? e.code : String(e)));
const pay = (s: Awaited<ReturnType<typeof setup>>, total = TOTAL) => s.renewals.pay("t1-uno", s.order.id, { expectedTotalCents: total, requestedBy: "user:1", returnUrl: null });

describe("avisos", () => {
  it("caducidad al año del alta; nada antes de 30 días; un aviso a 30 y otro a 15, sin repetir", async () => {
    const s = await setup();
    expect(s.order.expiresAt).toBe(oneYearAfter(Date.UTC(2026, 11, 4)));
    s.at(31);
    await s.renewals.sweep();
    expect(s.notices).toEqual([]);
    expect((await s.view()).due).toBeNull();
    for (const d of [30, 29, 20]) {
      s.at(d);
      await s.renewals.sweep();
    }
    expect(s.notices.map((n) => n.days)).toEqual([30]);
    for (const d of [15, 14, 5]) {
      s.at(d);
      await s.renewals.sweep();
    }
    expect(s.notices.map((n) => n.days)).toEqual([30, 15]);
    expect(s.notices[1]).toMatchObject({ domain: "miempresa.es", totalCents: TOTAL, deadline: deadlineOf(s.order.expiresAt!) });
  });

  it("si no se puede entregar, avisa al equipo y reintenta; si llega tarde, solo el de 15", async () => {
    const s = await setup({ deliver: false });
    s.at(12);
    await s.renewals.sweep();
    expect(s.alerts).toEqual(["renewal_no_notice"]);
    s.setDeliver(true);
    await s.renewals.sweep();
    await s.renewals.sweep();
    expect(s.notices.map((n) => n.days)).toEqual([15]);
  });

  it("fecha límite exacta: 23:59 de Madrid, 3 días de calendario antes, con horario de verano e invierno", () => {
    expect(new Date(deadlineOf(Date.UTC(2027, 11, 4, 12))).toISOString()).toBe("2027-12-01T22:59:59.000Z");
    expect(new Date(deadlineOf(Date.UTC(2027, 6, 4, 12))).toISOString()).toBe("2027-07-01T21:59:59.000Z");
    expect(new Date(validUntil(Date.UTC(2027, 11, 4, 12))).toISOString()).toBe("2027-12-04T22:59:59.000Z");
    // Cambio de hora entre medias (31/10/2027)
    expect(new Date(deadlineOf(Date.UTC(2027, 10, 2, 12))).toISOString()).toBe("2027-10-30T21:59:59.000Z");
  });

  it("justo en el límite se puede pagar; un segundo después, soporte y sin aviso de pago", async () => {
    const s = await setup();
    s.at(20);
    await s.renewals.sweep();
    s.setNow(deadlineOf(s.order.expiresAt!));
    expect((await s.view()).due).toMatchObject({ canPay: true, contactSupport: false });
    s.setNow(deadlineOf(s.order.expiresAt!) + 1000);
    expect((await s.view()).due).toMatchObject({ canPay: false, contactSupport: true, paymentUrl: null, status: "upcoming" });
    expect(await code(pay(s))).toBe("renewal_closed");
    const sent = s.notices.length;
    await s.renewals.sweep();
    expect(s.notices).toHaveLength(sent);
    expect((await s.renewals.operatorList())[0]).toMatchObject({ closed: true, late: false });
  });

  it("el operador reabre el pago solo con el plazo cerrado y el dominio vigente", async () => {
    const s = await setup();
    s.at(20);
    await s.renewals.sweep();
    expect(await code(s.renewals.reopen(1, "operador:ana"))).toBe("invalid_state");
    s.setNow(deadlineOf(s.order.expiresAt!) + 1000);
    await s.renewals.reopen(1, "operador:ana");
    expect((await s.view()).due).toMatchObject({ canPay: true, contactSupport: false, deadline: validUntil(s.order.expiresAt!) });
    await pay(s);
    expect(await s.renewals.simulatePayment("t1-uno", s.order.id)).toMatchObject({ status: "paid", late: false });
    const t = await setup();
    t.at(20);
    await t.renewals.sweep();
    t.setNow(validUntil(t.order.expiresAt!) + 1000);
    expect(await code(t.renewals.reopen(1, "operador:ana"))).toBe("invalid_state");
  });

  it("un pago confirmado fuera de plazo queda marcado y manda a soporte", async () => {
    const s = await setup();
    s.at(5);
    await s.renewals.sweep();
    await pay(s);
    s.setNow(deadlineOf(s.order.expiresAt!) + 1000);
    expect(await s.renewals.simulatePayment("t1-uno", s.order.id).catch(() => null)).not.toBeNull();
    expect((await s.view()).due).toMatchObject({ status: "paid", late: true, contactSupport: true });
  });

  it("el correo explica la renovación y que sin pago el dominio caduca", () => {
    for (const days of [30, 15]) {
      const m = JSON.stringify(extraTemplates.domainRenewal({ domain: "miempresa.es", days, expiresAt: Date.UTC(2027, 11, 4, 12), deadline: deadlineOf(Date.UTC(2027, 11, 4, 12)), totalCents: TOTAL, panelUrl: null, simulated: false }));
      for (const text of ["1 de diciembre de 2027", "23:59", "hora peninsular", "Configuración › Dominio propio"]) expect(m, `${days} ${text}`).toContain(text);
    }
    const mail = extraTemplates.domainRenewal({ domain: "miempresa.es", days: 30, expiresAt: Date.UTC(2027, 11, 4), deadline: Date.UTC(2027, 11, 1), totalCents: TOTAL, panelUrl: "https://empresa.example/admin/configuracion/dominios", simulated: true });
    const all = JSON.stringify(mail);
    for (const text of ["[Prueba] Renueva miempresa.es", "si no pagas a tiempo, el dominio caducará", "22,99 €"]) expect(all, text).toContain(text);
  });
});

describe("pago y renovación manual", () => {
  it("pagar → pendiente de renovación; repetir no crea otro cargo; el operador anota la nueva fecha una sola vez", async () => {
    const s = await setup();
    s.at(30);
    await s.renewals.sweep();
    expect((await pay(s)).status).toBe("awaiting_payment");
    await pay(s);
    expect(new Set(s.charges.slice(1).map((c) => c.key))).toEqual(new Set([`renew:${s.order.id}:${s.order.expiresAt}`]));
    expect(s.charges[1]).toMatchObject({ netCents: 1900, billingRef: "domain:renewal:1" });
    const next = oneYearAfter(s.order.expiresAt!);
    expect(await code(s.renewals.markRenewed(1, next, "operador:ana"))).toBe("invalid_state");
    expect((await s.renewals.simulatePayment("t1-uno", s.order.id)).status).toBe("paid");
    expect(s.alerts).toEqual(["renewal_paid"]);
    expect((await s.view()).due).toMatchObject({ status: "paid", canPay: false });
    expect((await pay(s)).status).toBe("paid");
    expect(await code(s.renewals.markRenewed(1, s.order.expiresAt!, "operador:ana"))).toBe("invalid_date");
    expect(await s.renewals.markRenewed(1, next, "operador:ana")).toMatchObject({ status: "renewed", renewedBy: "operador:ana" });
    expect(await code(s.renewals.markRenewed(1, next, "operador:ana"))).toBe("invalid_state");
    expect((await s.store.get(s.order.id))!.expiresAt).toBe(next);
    // El ciclo siguiente empieza de cero, 30 días antes de la nueva fecha
    await s.renewals.sweep();
    expect(s.renewalStore.rows).toHaveLength(1);
  });

  it("precio distinto, plazo cerrado y vencido sin pago", async () => {
    const s = await setup();
    s.at(20);
    await s.renewals.sweep();
    expect(await code(pay(s, 1))).toBe("price_changed");
    s.at(2);
    expect(await code(pay(s))).toBe("renewal_closed");
    s.at(-1);
    await s.renewals.sweep();
    await s.renewals.sweep();
    expect(s.alerts.filter((a) => a === "renewal_lapsed")).toHaveLength(1);
    expect((await s.view()).due).toMatchObject({ status: "lapsed", canPay: false });
  });

  it("un pago confirmado tarde se reconoce y llega al operador", async () => {
    const s = await setup();
    s.at(5);
    await s.renewals.sweep();
    await pay(s);
    s.at(-1);
    await s.renewals.sweep();
    const row = (await s.renewalStore.get(1))!;
    await s.renewalStore.update(1, row.version, { paymentRef: "sim:paid:1" }, s.now());
    await s.renewals.sweep();
    expect((await s.renewalStore.get(1))!.status).toBe("paid");
    expect(s.alerts).toContain("renewal_paid");
  });

  it("antes de tiempo, pedido ajeno o inexistente: no hay nada que pagar", async () => {
    const s = await setup();
    expect(await code(pay(s))).toBe("invalid_state");
    expect(await code(s.renewals.pay("t2-dos", s.order.id, { expectedTotalCents: TOTAL, requestedBy: "u", returnUrl: null }))).toBe("not_found");
  });

  it("el operador confirma la caducidad real y la autorrenovación desactivada", async () => {
    const s = await setup();
    const real = s.order.expiresAt! - 10 * DAY_MS;
    await s.renewals.confirmExpiry(s.order.id, real);
    await s.renewals.confirmAutorenewOff(s.order.id, "operador:ana");
    expect(await s.store.get(s.order.id)).toMatchObject({ expiresAt: real, autorenewOffBy: "operador:ana" });
  });
});

describe("permisos y configuración", () => {
  it("la empresa paga con el permiso de registro; el operador anota con billing:write", async () => {
    const s = await setup();
    s.at(30);
    await s.renewals.sweep();
    const token = (id: string, scopes: Scope[]) => ({ id, sha256: crypto.createHash("sha256").update(id).digest("hex"), scopes });
    const BUYER = "token-sintetico-comprador", OPERATOR = "token-sintetico-operador", READER = "token-sintetico-lector";
    const app = express();
    app.use(express.json());
    app.use(authenticate([token(BUYER, ["commerce:domain-register"]), token(OPERATOR, ["margins:read", "billing:write"]), token(READER, ["margins:read"])]));
    app.use("/commerce", createDomainOrdersRouter(s.orders, undefined, s.renewals));
    app.use(createDomainOrdersOperatorRouter(s.orders, undefined, s.renewals));
    const server = http.createServer(app).listen(0);
    afterAll(() => void server.close());
    const call = async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, json: (await r.json()) as any };
    };
    const base = `/commerce/tenants/t1-uno/domain-orders/${s.order.id}/renewal`;
    expect((await call(OPERATOR, "POST", `${base}/pay`, {})).status).toBe(403);
    expect((await call(BUYER, "POST", `${base}/pay`, { expectedTotalCents: TOTAL, requestedBy: "user:1", returnUrl: null })).status).toBe(200);
    expect((await call(BUYER, "POST", `${base}/simulate-payment`, {})).json.renewal.status).toBe("paid");
    expect((await call(BUYER, "GET", "/domain-renewals")).status).toBe(403);
    const list = await call(OPERATOR, "GET", "/domain-renewals");
    expect(list.json.renewals[0].status).toBe("paid");
    expect(JSON.stringify(list.json)).not.toContain("12345678Z");
    const day = new Date(oneYearAfter(s.order.expiresAt!)).toISOString().slice(0, 10);
    expect((await call(READER, "POST", "/domain-renewals/1/renewed", { expiresOn: day })).status).toBe(403);
    expect((await call(OPERATOR, "POST", "/domain-renewals/1/renewed", { expiresOn: "2028-02-31" })).status).toBe(400);
    expect((await call(OPERATOR, "POST", "/domain-renewals/1/renewed", { expiresOn: day })).status).toBe(200);
    expect((await call(OPERATOR, "POST", "/domain-renewals/1/renewed", { expiresOn: day })).status).toBe(409);
    expect((await call(OPERATOR, "POST", `/domain-orders/${s.order.id}/autorenew-off`, {})).status).toBe(200);
  });

  it("el modo real no arranca sin la tabla de renovaciones ni sin confirmar la autorrenovación desactivada", () => {
    const env = { CP_DOMAIN_PURCHASE_MODE: "real", CP_DOMAIN_PURCHASE_TENANTS: "*", CP_DOMAIN_SALE_PRICES: '{"es":{"first":1900,"renew":1900}}', CP_DINAHOSTING_API_USER: "u", CP_DINAHOSTING_API_PASSWORD: "p" };
    const d = { client: createDinahostingClient({ username: "u", password: "p" }), store: new MemoryDomainOrderStore(), renewals: new MemoryDomainRenewalStore(), stripeMode: "live" as const };
    expect(domainPurchaseFromEnv(env, { ...d, renewals: null }).reason).toBe("migration_0055_missing");
    expect(domainPurchaseFromEnv(env, d).reason).toBe("autorenew_not_checked");
    expect(domainPurchaseFromEnv({ ...env, CP_DOMAIN_AUTORENEW_CHECKED: "1" }, d).mode).toBe("real");
  });
});

describe("altas apagadas: los dominios ya registrados se siguen renovando", () => {
  it("no se compra, pero llegan los avisos de 30 y 15, se paga y el operador anota la renovación (por HTTP)", async () => {
    const s = await setup();
    const off = s.off();
    expect(await off.orders.state("t1-uno")).toMatchObject({ enabled: false, orders: [{ domain: "miempresa.es", status: "registered" }] });
    expect(await code(off.orders.quote("t1-uno", "nuevo.es"))).toBe("not_enabled");
    expect(await code(off.orders.create("t1-uno", { orderKey: "clave-0009", domain: "nuevo.es", expectedTotalCents: TOTAL, registrant: PERSON, requestedBy: "u", returnUrl: null }))).toBe("not_enabled");
    for (const days of [30, 15]) {
      s.at(days);
      await off.renewals.sweep();
    }
    expect(s.notices.map((n) => n.days)).toEqual([30, 15]);

    const token = (id: string, scopes: Scope[]) => ({ id, sha256: crypto.createHash("sha256").update(id).digest("hex"), scopes });
    const BUYER = "token-sintetico-comprador", OPERATOR = "token-sintetico-operador";
    const app = express();
    app.use(express.json());
    app.use(authenticate([token(BUYER, ["commerce:domain-register"]), token(OPERATOR, ["margins:read", "billing:write"])]));
    app.use("/commerce", createDomainOrdersRouter(off.orders, undefined, off.renewals));
    app.use(createDomainOrdersOperatorRouter(off.orders, undefined, off.renewals));
    const server = http.createServer(app).listen(0);
    afterAll(() => void server.close());
    const call = async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, json: (await r.json()) as any };
    };
    const base = `/commerce/tenants/t1-uno/domain-orders/${s.order.id}/renewal`;
    expect((await call(BUYER, "GET", "/commerce/tenants/t1-uno/domain-orders")).json).toMatchObject({ enabled: false, orders: [{ due: { canPay: true } }] });
    expect((await call(BUYER, "POST", `${base}/pay`, { expectedTotalCents: TOTAL, requestedBy: "user:1", returnUrl: null })).status).toBe(200);
    expect((await call(BUYER, "POST", `${base}/simulate-payment`, {})).json.renewal.status).toBe("paid");
    const list = await call(OPERATOR, "GET", "/domain-renewals");
    expect(list.status).toBe(200);
    expect(list.json).toMatchObject({ mode: "off", renewals: [{ status: "paid" }], domains: [{ domain: "miempresa.es" }] });
    const day = new Date(oneYearAfter(s.order.expiresAt!)).toISOString().slice(0, 10);
    expect((await call(OPERATOR, "POST", "/domain-renewals/1/renewed", { expiresOn: day })).status).toBe(200);
    expect((await call(OPERATOR, "POST", `/domain-orders/${s.order.id}/autorenew-off`, {})).status).toBe(200);
    expect(off.reals).toEqual([]);
  });

  it("un dominio real se cobra por el circuito real y no admite el pago simulado", async () => {
    const s = await setup();
    const row = s.store.rows[0]!;
    row.simulated = false;
    const off = s.off();
    s.at(20);
    await off.renewals.sweep();
    expect(await off.renewals.pay("t1-uno", s.order.id, { expectedTotalCents: TOTAL, requestedBy: "user:1", returnUrl: "https://empresa.example/x" })).toMatchObject({ status: "awaiting_payment", paymentUrl: "https://checkout.stripe.com/x" });
    expect(off.reals).toHaveLength(1);
    expect(await code(off.renewals.simulatePayment("t1-uno", s.order.id))).toBe("not_found");
  });
});
