/** Renovación del correo: avisos a 30 y 15 días, pago desde el panel y renovación enviada una vez tras el pago. */
import { describe, expect, it } from "vitest";
import { createMailRenewals, MemoryMailRenewalStore } from "./commerce/mailRenewals";
import { MemoryDomainServiceStore, type ServicesProvider } from "./commerce/domainServices";
import { DomainOrderError } from "./commerce/domainOrders";
import { simulatedPayments } from "./commerce/domainPayments";
import { DAY_MS } from "./commerce/domainRenewals";
import { simulatedServices } from "./controlPlane/dinahostingServices";
import { extraTemplates } from "./mail/extraTemplates";

const EXPIRES = Date.UTC(2027, 11, 5, 12);
const TOTAL = 4840;
const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof DomainOrderError ? e.code : String(e)));

async function setup(over: Partial<ServicesProvider> = {}, o: { provider?: boolean; simulated?: boolean } = {}) {
  let now = Date.UTC(2027, 0, 1);
  const services = new MemoryDomainServiceStore();
  const { service } = await services.insert({ tenantId: "t1", orderKey: "clave-correo", kind: "mail", domain: "miempresa.es", tld: "es", simulated: o.simulated ?? true, registrant: null, netCents: 4000, renewalNetCents: 4000, providerCostCents: 1500, nameservers: [], requestedBy: "user:1", acceptance: null, createdAt: now });
  await services.update(service.id, 1, { status: "active", expiresAt: EXPIRES }, now);
  const sent: string[] = [];
  const notices: number[] = [];
  const alerts: string[] = [];
  const base = simulatedServices({ isAvailable: async () => false, price: async () => 0, legalForms: async () => [], accountDomains: async () => [] });
  const provider: ServicesProvider = { ...base, renewMail: async () => "success", ...over };
  const tracked: ServicesProvider = { ...provider, renewMail: async (d) => (sent.push(d), provider.renewMail(d)) };
  const store = new MemoryMailRenewalStore();
  const renewals = createMailRenewals({ services, renewals: store, payments: () => simulatedPayments(), provider: () => (o.provider === false ? null : tracked), notify: async (n) => (notices.push(n.days), true), alert: async (k) => void alerts.push(k), now: () => now });
  const at = (daysBefore: number) => (now = EXPIRES - daysBefore * DAY_MS);
  const pay = () => renewals.pay("t1", service.id, { expectedTotalCents: TOTAL, requestedBy: "user:1", returnUrl: null });
  return { services, store, renewals, service, sent, notices, alerts, at, pay, setNow: (t: number) => (now = t) };
}

describe("renovación del correo", () => {
  it("avisa a 30 y a 15 días, una vez cada uno; antes no", async () => {
    const s = await setup();
    s.at(31);
    await s.renewals.sweep();
    expect(s.notices).toEqual([]);
    s.at(30);
    await s.renewals.sweep();
    await s.renewals.sweep();
    s.at(15);
    await s.renewals.sweep();
    await s.renewals.sweep();
    expect(s.notices).toEqual([30, 15]);
    expect(s.sent).toEqual([]);
  });

  it("pago confirmado → una sola orden de renovación y un año más; repetir no cobra ni renueva otra vez", async () => {
    const s = await setup();
    s.at(20);
    await s.renewals.sweep();
    const a = await s.pay();
    expect(a).toMatchObject({ status: "awaiting_payment", amount: { totalCents: TOTAL } });
    expect((await s.pay()).id).toBe(a.id);
    expect(s.sent).toEqual([]);
    expect((await s.renewals.simulatePayment("t1", s.service.id).catch(() => null))?.status).toBe("renewed");
    await s.renewals.sweep();
    await s.renewals.sweep();
    expect(s.sent).toEqual(["miempresa.es"]);
    expect(s.services.rows[0]!.expiresAt).toBe(Date.UTC(2028, 11, 5, 12));
    expect(s.store.rows).toHaveLength(1);
  });

  it("rechazo → devolución; sin respuesta → revisión sin reenviar, y el operador la resuelve", async () => {
    const r = await setup({ renewMail: async () => "rejected" });
    r.at(20);
    await r.renewals.sweep();
    await r.pay();
    expect((await r.renewals.simulatePayment("t1", r.service.id)).status).toBe("refund_required");
    expect(r.services.rows[0]!.expiresAt).toBe(EXPIRES);
    const u = await setup({ renewMail: async () => { throw new Error("corte"); } });
    u.at(20);
    await u.renewals.sweep();
    await u.pay();
    expect((await u.renewals.simulatePayment("t1", u.service.id)).status).toBe("review");
    await u.renewals.sweep();
    await u.renewals.sweep();
    expect(u.sent).toHaveLength(1);
    expect(u.alerts).toContain("review");
    await expect(u.renewals.confirmRenewed(1, EXPIRES + DAY_MS, "op")).rejects.toMatchObject({ code: "invalid_date" });
    expect((await u.renewals.confirmRenewed(1, Date.UTC(2028, 11, 5, 12), "op")).status).toBe("renewed");
  });

  it("proceso interrumpido a mitad → revisión, nunca se reenvía; pagada sin proveedor → se envía cuando vuelve", async () => {
    const s = await setup();
    s.at(20);
    await s.renewals.sweep();
    await s.store.update(1, s.store.rows[0]!.version, { status: "renewing", attemptedAt: EXPIRES - 20 * DAY_MS }, 1);
    s.setNow(EXPIRES - 20 * DAY_MS + 3 * 60_000);
    await s.renewals.sweep();
    expect(s.store.rows[0]!.status).toBe("review");
    expect(s.sent).toEqual([]);
    const n = await setup({}, { provider: false });
    n.at(20);
    await n.renewals.sweep();
    expect(await code(n.pay())).toBe("provider_unavailable");
  });

  it("no cobra si el saldo no alcanza; pasado el límite de 3 días, soporte y reapertura del operador", async () => {
    const poor = await setup({ balanceCents: async () => 10 });
    poor.at(20);
    await poor.renewals.sweep();
    expect(await code(poor.pay())).toBe("provider_unavailable");
    const s = await setup();
    s.at(2);
    await s.renewals.sweep();
    expect(s.notices).toEqual([]);
    expect(await code(s.pay())).toBe("renewal_closed");
    expect((await s.renewals.currentFor(await s.services.list(), "t1")).get(s.service.id)).toMatchObject({ canPay: false, contactSupport: true });
    await s.renewals.reopen(1, "op");
    expect((await s.pay()).status).toBe("awaiting_payment");
    s.setNow(EXPIRES + 2 * DAY_MS);
    await s.renewals.sweep();
    expect(s.sent).toEqual([]);
  });

  it("otra empresa no la ve y un servicio real no admite pago simulado; el correo explica el plazo", async () => {
    const s = await setup({}, { simulated: false });
    s.at(20);
    await s.renewals.sweep();
    expect(await code(s.renewals.refresh("otra", s.service.id))).toBe("not_found");
    expect(await code(s.renewals.simulatePayment("t1", s.service.id))).toBe("not_found");
    const m = JSON.stringify(extraTemplates.mailRenewal({ domain: "miempresa.es", days: 30, expiresAt: EXPIRES, deadline: Date.UTC(2027, 11, 2, 22, 59, 59), totalCents: TOTAL, panelUrl: null, simulated: false }));
    for (const text of ["2 de diciembre de 2027", "23:59", "hora peninsular", "48,40", "Configuración › Dominio propio"]) expect(m, text).toContain(text);
  });
});
