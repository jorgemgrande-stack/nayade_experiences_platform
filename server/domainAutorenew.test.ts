import { describe, expect, it } from "vitest";
import { autorenewState, createDinahostingAutorenew } from "./controlPlane/dinahostingAutorenew";
import { AUTORENEW_ACTOR, AUTORENEW_RETRY_MS, createDomainRenewals, MemoryDomainRenewalStore } from "./commerce/domainRenewals";
import { MemoryDomainOrderStore } from "./commerce/domainOrders";
import { simulatedPayments } from "./commerce/domainPayments";

/** Registrador de mentira: devuelve lo que se le diga y anota las órdenes recibidas. */
function registrar(lists: unknown[], setOffCode = 1000) {
  const sent: Record<string, string>[] = [];
  const fetch = (async (_url: string, init: { body: URLSearchParams }) => {
    const params = Object.fromEntries(init.body);
    sent.push(params);
    const body = params.command === "Billing_Autorenew_GetAll" ? { responseCode: 1000, data: lists.length > 1 ? lists.shift() : lists[0] } : { responseCode: setOffCode };
    return { status: 200, json: async () => body };
  }) as unknown as typeof globalThis.fetch;
  return { sent, client: createDinahostingAutorenew({ username: "usuario", password: "x", fetch }) };
}
const entry = (autorenew: unknown, domain = "miempresa.es") => ({ id: 7, domain, autorenew });

describe("desactivar la autorrenovación en el registrador", () => {
  it("consulta, apaga por el id del servicio, relee y solo entonces la da por desactivada", async () => {
    const r = registrar([[entry(true)], [entry(false)]]);
    expect(await r.client.ensureOff("miempresa.es")).toBe("off");
    expect(r.sent.map((x) => x.command)).toEqual(["Billing_Autorenew_GetAll", "Billing_Autorenew_SetOff", "Billing_Autorenew_GetAll"]);
    expect(r.sent[0]!.domain).toBe("miempresa.es");
    expect(r.sent[1]!.id).toBe("7");
    expect(r.sent.some((x) => /Buy|Renew_/.test(x.command!))).toBe(false);
  });

  it("sigue activada, no reconocible, sin listar o rechazada: sin verificar", async () => {
    expect(await registrar([[entry(true)]]).client.ensureOff("miempresa.es")).toBe("unverified");
    expect(await registrar([[{ id: 7, domain: "miempresa.es", estado: "ok" }]]).client.ensureOff("miempresa.es")).toBe("unverified");
    expect(await registrar([[]]).client.ensureOff("miempresa.es")).toBe("unverified");
    expect(await registrar([[entry(false)]], 2303).client.ensureOff("miempresa.es")).toBe("unverified");
  });

  it("no toca servicios que no sean exactamente ese dominio", async () => {
    const r = registrar([[entry(true, "otra-miempresa.es")]]);
    expect(await r.client.ensureOff("miempresa.es")).toBe("unverified");
    expect(r.sent.map((x) => x.command)).toEqual(["Billing_Autorenew_GetAll"]);
  });

  it("lee el estado solo si el valor es inequívoco", () => {
    for (const v of [false, 0, "0", "OFF"]) expect(autorenewState({ autorenew: v })).toBe(false);
    for (const v of [true, 1, "on"]) expect(autorenewState({ autoRenovation: v })).toBe(true);
    expect(autorenewState({ autorenew: "tal vez" })).toBeNull();
    expect(autorenewState({ autorenewPrice: 0 })).toBeNull();
  });
});

describe("después de cada alta real", () => {
  async function setup(results: Array<"off" | "unverified">, simulated = false) {
    const orders = new MemoryDomainOrderStore();
    let now = Date.UTC(2026, 11, 4, 12);
    const { order } = await orders.insert({ tenantId: "t1-uno", orderKey: "clave-0001", domain: "miempresa.es", tld: "es", simulated, registrant: { holderType: "person", firstName: "Ana", lastName: "Prueba", email: "ana@example.test", phone: "+34.600000000", address: "Calle 1", city: "Madrid", province: "Madrid", postalCode: "28001", country: "ES" }, netCents: 1900, renewalNetCents: 1900, providerCostCents: 975, requestedBy: "user:1", createdAt: now });
    await orders.update(order.id, order.version, { status: "registered", expiresAt: Date.UTC(2027, 11, 4, 12) }, now);
    const asked: string[] = [];
    const pending: string[] = [];
    const renewals = createDomainRenewals({ orders, renewals: new MemoryDomainRenewalStore(), payments: () => simulatedPayments(), notify: async () => true, alert: async () => undefined, autorenew: { ensureOff: async (domain) => (asked.push(domain), results.shift() ?? "unverified") }, autorenewPending: async (o) => void pending.push(o.domain), now: () => now });
    return { renewals, orders, asked, pending, later: (ms: number) => (now += ms) };
  }

  it("queda anotada como desactivada y no se vuelve a pedir", async () => {
    const s = await setup(["off"]);
    await s.renewals.sweep();
    expect(s.orders.rows[0]).toMatchObject({ autorenewOffBy: AUTORENEW_ACTOR });
    s.later(AUTORENEW_RETRY_MS * 2);
    await s.renewals.sweep();
    expect(s.asked).toHaveLength(1);
    expect(s.pending).toEqual([]);
  });

  it("sin verificar: avisa al operador, reintenta pasado el margen y no la marca", async () => {
    const s = await setup(["unverified", "off"]);
    await s.renewals.sweep();
    await s.renewals.sweep();
    expect(s.asked).toHaveLength(1);
    expect(s.pending).toEqual(["miempresa.es"]);
    expect(s.orders.rows[0]!.autorenewOffAt).toBeNull();
    s.later(AUTORENEW_RETRY_MS);
    await s.renewals.sweep();
    expect(s.orders.rows[0]!.autorenewOffAt).not.toBeNull();
  });

  it("un dominio simulado nunca llega al registrador", async () => {
    const s = await setup(["off"], true);
    await s.renewals.sweep();
    expect(s.asked).toEqual([]);
  });
});
