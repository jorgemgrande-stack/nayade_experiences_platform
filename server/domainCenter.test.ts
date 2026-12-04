/** Centro de dominios: vistas desde los pedidos originales, cola de incidencias, saldo y avisos. Todo simulado. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe, expect, it } from "vitest";
import { createDomainCenter, MemoryCenterStateStore, type DomainCenterDeps, type PaymentFacts, type ProviderSnapshot } from "./domainCenter/service";
import { createCenterNotices } from "./domainCenter/notices";
import { createDomainCenterRouter } from "./domainCenter/api";
import { parseDomains } from "./domainCenter/io";
import { authenticate, type Scope } from "./controlPlane/auth";
import { createDomainOrders, MemoryDomainOrderStore, providerDebit, type OrderRegistrar } from "./commerce/domainOrders";
import { MemoryDomainRenewalStore } from "./commerce/domainRenewals";
import type { AlertFacts } from "./adminAlerts/catalog";
import type { Registrant } from "../shared/domainOrders";

const PERSON: Registrant = { holderType: "person", firstName: "Ana", lastName: "Prueba", email: "ana@example.test", phone: "+34.600000000", address: "Calle 1", city: "Madrid", province: "Madrid", postalCode: "28001", country: "ES" };
const T = "t12-quantum";
const BOUGHT = Date.UTC(2026, 11, 4, 20, 10);

async function setup(over: Partial<DomainCenterDeps> = {}) {
  let now = BOUGHT + 3_600_000 * 2;
  const orders = new MemoryDomainOrderStore();
  const renewals = new MemoryDomainRenewalStore();
  const state = new MemoryCenterStateStore();
  const payments = new Map<string, PaymentFacts>();
  const connections: Array<{ domain: string; status: string; createdAt: number; activatedAt: number | null }> = [];
  let balanceCents = 6049;
  let snapshot: ProviderSnapshot["domains"] = [{ domain: "quantum-soulrise.com", expiresAt: Date.UTC(2027, 11, 4, 12), autorenew: false }];
  let down = false;
  const add = async (domain: string, patch: Parameters<MemoryDomainOrderStore["update"]>[2], o: { tenantId?: string; key?: string; paid?: boolean } = {}) => {
    const { order } = await orders.insert({ tenantId: o.tenantId ?? T, orderKey: o.key ?? `k-${domain}`, domain, tld: "com", simulated: false, registrant: PERSON, netCents: 2400, renewalNetCents: 2400, providerCostCents: 1199, requestedBy: "user:1", createdAt: BOUGHT });
    await orders.update(order.id, 1, { paymentRef: `charge:${order.id}`, ...patch }, BOUGHT + 60_000);
    payments.set(`charge:${order.id}`, { chargeId: order.id, invoiceId: 100 + order.id, paid: o.paid ?? true, paidAt: o.paid === false ? null : BOUGHT + 30_000, totalCents: 2904 });
    return order.id;
  };
  const center = createDomainCenter({
    orders,
    renewals,
    services: null,
    mailRenewals: null,
    state,
    provider: {
      balance: async () => {
        if (down) throw new Error("caído");
        return { totalCents: balanceCents, creditCents: balanceCents, vouchersCents: 0 };
      },
      domains: async () => {
        if (down) throw new Error("caído");
        return snapshot;
      },
    },
    payment: async (ref) => payments.get(ref ?? "") ?? null,
    company: async (t) => (t === T ? { id: 14, name: "Quantum Soulrise" } : t === "vacia" ? { id: 20, name: "Sin dominios" } : null),
    tenants: async () => [T, "vacia"],
    connections: async (t) => (t === T ? connections : []),
    now: () => now,
    ...over,
  });
  const real = () => add("quantum-soulrise.com", { status: "registered", registeredAt: BOUGHT + 90_000, expiresAt: Date.UTC(2027, 11, 4, 20, 10), autorenewOffAt: BOUGHT + 900_000 });
  return { center, orders, renewals, state, payments, connections, add, real, later: (ms: number) => (now += ms), now: () => now, setBalance: (c: number) => (balanceCents = c), setSnapshot: (s: ProviderSnapshot["domains"]) => (snapshot = s), setDown: (v: boolean) => (down = v) };
}

describe("visibilidad de una compra existente", () => {
  it("aparece en el listado, en la empresa (contador 1) y en su historial, con los importes y fechas del pedido", async () => {
    const s = await setup();
    await s.real();
    await s.center.refreshProvider();
    const [item] = await s.center.items({ search: "quantum" });
    expect(item).toMatchObject({ domain: "quantum-soulrise.com", company: "Quantum Soulrise", kind: "registration", status: "registered", payment: "paid", connection: "pending", invoiceId: 101, createdAt: BOUGHT, autorenewVerified: true, economy: { saleNetCents: 2400, vatCents: 504, chargedCents: 2904, resellerCostCents: 1199, marginCents: 1201 }, incidents: [] });
    expect(item!.expiresAt).toBe(Date.UTC(2027, 11, 4, 12));
    // La fecha real del registrador queda confirmada en el pedido original
    expect(s.orders.rows[0]).toMatchObject({ expiresAt: Date.UTC(2027, 11, 4, 12) });
    expect(s.orders.rows[0]!.expiryConfirmedAt).not.toBeNull();
    const company = await s.center.company(14);
    expect(company.domainCount).toBe(1);
    expect(company.history.map((h) => [h.stream, h.at, h.text])).toEqual([
      ["activity", BOUGHT + 90_000, "Registro de quantum-soulrise.com confirmado"],
      ["commercial", BOUGHT + 30_000, "Pago del dominio quantum-soulrise.com"],
      ["commercial", BOUGHT, "Compra del dominio quantum-soulrise.com"],
    ]);
    expect(await s.center.summary()).toEqual({ registrationsThisMonth: 1, expiringIn30Days: 0, incidentsOpen: 0 });
  });

  it("conectado solo con la conexión activa; el dominio y su www cuentan una vez; sin dominios, nada que mostrar", async () => {
    const s = await setup();
    await s.real();
    s.connections.push({ domain: "www.quantum-soulrise.com", status: "pending_verification", createdAt: BOUGHT, activatedAt: null });
    expect((await s.center.items())[0]!.connection).toBe("connecting");
    s.connections[0] = { ...s.connections[0]!, status: "active", activatedAt: BOUGHT + 200_000 };
    const company = await s.center.company(14);
    expect(company.items).toHaveLength(1);
    expect(company.items[0]!.connection).toBe("connected");
    expect(company.domainCount).toBe(1);
    expect(company.history.some((h) => h.text === "www.quantum-soulrise.com conectado por HTTPS")).toBe(true);
    expect(await s.center.company(20)).toMatchObject({ domainCount: 0, items: [], history: [] });
  });
});

describe("conexiones sin pedido", () => {
  it("la raíz y su www son una sola fila, la conectada", async () => {
    const s = await setup();
    s.connections.push({ domain: "externo.com", status: "pending_verification", createdAt: BOUGHT, activatedAt: null }, { domain: "www.externo.com", status: "active", createdAt: BOUGHT, activatedAt: BOUGHT });
    expect(await s.center.items()).toMatchObject([{ kind: "connection", domain: "www.externo.com", rootDomain: "externo.com", connection: "connected" }]);
    expect((await s.center.company(14)).domainCount).toBe(1);
  });
});

describe("cola «Requiere atención»", () => {
  it("cobro sin alta, rechazo, autorrenovación sin verificar y renovación pagada; resolver anota quién y cuándo", async () => {
    const s = await setup();
    await s.add("pagado.com", { status: "awaiting_payment" });
    await s.add("rechazado.com", { status: "refund_required", detail: "registrar_rejected" });
    const id = await s.add("sinverificar.com", { status: "registered", registeredAt: BOUGHT, expiresAt: Date.UTC(2027, 11, 4) });
    const r = await s.renewals.open({ orderId: id, tenantId: T, domain: "sinverificar.com", simulated: false, expiresAt: Date.UTC(2027, 11, 4), netCents: 2400, createdAt: BOUGHT });
    await s.renewals.update(r.id, 1, { status: "paid", paidAt: BOUGHT }, BOUGHT);
    const queue = await s.center.attention();
    expect(queue.map((i) => i.reason).sort()).toEqual(["autorenew_unverified", "paid_not_registered", "provider_rejected", "renewal_paid_pending"]);
    expect(queue.every((i) => i.responsible === "Administración" && i.action.length > 10)).toBe(true);
    expect(queue[0]!.severity).toBe("critical");
    expect(queue.find((i) => i.reason === "renewal_paid_pending")!.dueAt).toBe(Date.UTC(2027, 11, 4));
    const key = queue.find((i) => i.reason === "provider_rejected")!.key;
    expect(await s.center.resolve(key, "operador:ana", "devuelto")).toBe(true);
    await s.center.resolve(key, "otro", null);
    expect((await s.center.attention()).some((i) => i.key === key)).toBe(false);
    expect((await s.center.attention(true)).find((i) => i.key === key)).toMatchObject({ resolvedBy: "operador:ana", note: "devuelto" });
    // Aunque la causa desaparezca, la resolución sigue constando
    const row = s.orders.rows.find((o) => o.domain === "rechazado.com")!;
    await s.orders.update(row.id, row.version, { status: "refunded" }, s.now());
    expect((await s.center.attention(true)).find((i) => i.key === key)).toMatchObject({ resolvedBy: "operador:ana", domain: "rechazado.com" });
    expect((await s.center.company(14)).history.some((h) => h.text.startsWith("Incidencia resuelta por operador:ana"))).toBe(true);
    // Pendiente de conectar es seguimiento ordinario, no incidencia
    expect(queue.some((i) => /conect/i.test(i.title))).toBe(false);
  });

  it("discrepancias con el registrador y con la factura", async () => {
    const s = await setup();
    await s.real();
    s.payments.set("charge:1", { chargeId: 1, invoiceId: 101, paid: true, paidAt: BOUGHT, totalCents: 1000 });
    s.setSnapshot([{ domain: "quantum-soulrise.com", expiresAt: Date.UTC(2028, 2, 1), autorenew: true }, { domain: "sindueno.com", expiresAt: null, autorenew: null }]);
    await s.center.refreshProvider();
    expect((await s.center.attention()).map((i) => i.reason).sort()).toEqual(["amount_mismatch", "autorenew_unverified", "expiry_mismatch", "provider_without_company"]);
    s.setSnapshot([]);
    await s.center.refreshProvider();
    s.later(2 * 86_400_000);
    expect((await s.center.attention()).map((i) => i.reason)).toContain("missing_in_provider");
  });

  it("si el proveedor no responde se conserva el último dato válido y se anota el fallo", async () => {
    const s = await setup();
    await s.center.refreshProvider();
    const first = await s.center.balance();
    s.setDown(true);
    s.later(1000);
    expect(await s.center.refreshProvider()).toEqual({ balance: false, domains: false });
    expect(await s.center.balance()).toMatchObject({ totalCents: 6049, checkedAt: first.checkedAt, failedAt: s.now() });
  });
});

describe("saldo: cobrado sin saldo no se pierde ni se cobra dos veces", () => {
  it("el saldo debe cubrir la tarifa con IVA; sin él, el pedido espera y se tramita al recargar", async () => {
    expect(providerDebit(1199)).toBe(1451);
    let balance = 5000;
    const sent: string[] = [];
    let charges = 0;
    const registrar: OrderRegistrar = { isAvailable: async () => true, price: async () => 1199, balanceCents: async () => balance, legalForms: async () => [], register: async (o) => (sent.push(o.domain), "success"), resolve: async () => "unknown" };
    const store = new MemoryDomainOrderStore();
    const svc = createDomainOrders({ mode: "real", tenants: new Set(["*"]), prices: { com: { firstCents: 2400, renewCents: 2400 } }, store, registrar, payments: { precheck: async () => undefined, start: async () => (charges++, { ref: "charge:1", url: "https://checkout.stripe.com/x" }), state: async () => "paid" }, tenantExists: async () => true });
    const input = { orderKey: "clave-saldo-1", domain: "nuevo.com", expectedTotalCents: 2904, registrant: PERSON, requestedBy: "u", returnUrl: null };
    // 12 € cubren la tarifa sin IVA (11,99) pero no lo que se descuenta (14,51): no se abre el pago
    balance = 1200;
    await expect(svc.create(T, input)).rejects.toMatchObject({ code: "registrar_unavailable" });
    expect(charges).toBe(0);
    balance = 5000;
    const order = await svc.create(T, input);
    balance = 1200;
    expect(await svc.refresh(T, order.id)).toMatchObject({ status: "awaiting_payment", paymentReceived: true, paymentUrl: null });
    await svc.sweep();
    expect(sent).toEqual([]);
    expect(store.rows[0]!.detail).toBe("insufficient_balance");
    balance = 5000;
    await svc.sweep();
    expect(sent).toEqual(["nuevo.com"]);
    expect(charges).toBe(1);
    expect(store.rows[0]!.status).toBe("registered");
  });
});

describe("avisos a Administración", () => {
  it("uno por hecho, nada retroactivo, saldo al cruzar el umbral y resumen diario en plazo", async () => {
    const s = await setup();
    await s.real();
    const sent = new Map<string, { id: string; facts: AlertFacts }>();
    let calls = 0;
    const notices = createCenterNotices({ center: s.center, state: s.state, raise: async (id, facts) => (calls++, sent.has(facts.key) ? undefined : sent.set(facts.key, { id, facts })), now: s.now });
    // La compra anterior a la activación no genera correo
    await notices.run();
    expect(sent.size).toBe(0);
    s.later(60_000);
    await s.add("nuevo.com", { status: "registered", registeredAt: s.now(), expiresAt: s.now() + 20 * 86_400_000, autorenewOffAt: s.now() });
    s.setSnapshot([{ domain: "quantum-soulrise.com", expiresAt: Date.UTC(2027, 11, 4, 12), autorenew: false }, { domain: "nuevo.com", expiresAt: s.now() + 20 * 86_400_000, autorenew: false }]);
    s.setBalance(1000);
    await s.center.refreshProvider();
    await notices.run();
    await notices.run();
    const ids = () => Array.from(sent.values()).map((x) => x.id).sort();
    expect(ids()).toEqual(["admin.domain_balance_low", "admin.domain_expiring", "admin.domain_registered"]);
    const done = Array.from(sent.values()).find((x) => x.id === "admin.domain_registered")!.facts;
    expect(done).toMatchObject({ company: "Quantum Soulrise", reference: "nuevo.com", amount: { cents: 2904 } });
    expect(done.link).toContain("#/dominios?buscar=nuevo.com");
    // Sigue bajo: no se repite. Recarga y vuelve a cruzar: un aviso más
    s.setBalance(900);
    await s.center.refreshProvider();
    await notices.run();
    expect(ids().filter((x) => x === "admin.domain_balance_low")).toHaveLength(1);
    s.setBalance(9000);
    await s.center.refreshProvider();
    await notices.run();
    s.later(60_000);
    s.setBalance(500);
    await s.center.refreshProvider();
    await notices.run();
    expect(ids().filter((x) => x === "admin.domain_balance_low")).toHaveLength(2);
    expect(calls).toBeGreaterThanOrEqual(sent.size);
  });
});

describe("permisos y lectura del registrador", () => {
  it("todo exige margins:read; las acciones además billing:write", async () => {
    const s = await setup();
    const token = (id: string, scopes: Scope[]) => ({ id, sha256: crypto.createHash("sha256").update(id).digest("hex"), scopes });
    const ADMIN = "token-sintetico-admin-dominios", READER = "token-sintetico-lector-dominios", CORE = "token-sintetico-core-dominios";
    const app = express();
    app.use(express.json());
    app.use(authenticate([token(ADMIN, ["margins:read", "billing:write"]), token(READER, ["margins:read"]), token(CORE, ["commerce:domain-register", "ops:read"])]));
    app.use(createDomainCenterRouter(s.center));
    const server = http.createServer(app).listen(0);
    const call = async (who: string, method: string, url: string, body?: unknown) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) })).status;
    try {
      for (const url of ["/domain-center/summary", "/domain-center/items", "/domain-center/attention", "/domain-center/balance", "/domain-center/companies/14"]) {
        expect(await call(CORE, "GET", url), url).toBe(403);
        expect(await call(READER, "GET", url), url).toBe(200);
      }
      expect(await call(READER, "POST", "/domain-center/refresh", {})).toBe(403);
      expect(await call(ADMIN, "POST", "/domain-center/balance/threshold", { thresholdCents: 5000 })).toBe(200);
      expect(await call(ADMIN, "POST", "/domain-center/balance/threshold", { thresholdCents: -1 })).toBe(400);
      expect((await s.center.balance()).thresholdCents).toBe(5000);
    } finally {
      server.close();
    }
  });

  it("lee dominios y autorrenovación con la forma confirmada en el primer alta; lo raro se rechaza", () => {
    expect(parseDomains([{ domain: "Quantum-Soulrise.com", tld: "com", startDate: "2026-12-04", endDate: "2027-12-04" }], [{ type: "x", id: "1", service: "quantum-soulrise.com", serviceFamily: "DOM", autorenew: false, endDate: "2027-12-04" }])).toEqual([{ domain: "quantum-soulrise.com", expiresAt: Date.UTC(2027, 11, 4, 12), autorenew: false }]);
    expect(() => parseDomains("ok", [])).toThrow();
    expect(() => parseDomains([{ otra: 1 }], [])).toThrow();
  });
});
