import { describe, expect, it, vi } from "vitest";
import { createBillingNotifier, claimsCharge, type BillingNoticeEvent } from "./billingNotices";

const base = () => {
  const sent: Array<{ key: string; title: string; lines: string[] }> = [];
  const send = vi.fn(async (key: string, title: string, lines: string[]) => void sent.push({ key, title, lines }));
  const notify = createBillingNotifier({
    subscriptions: { get: async () => ({ id: 8, reference: "SUB-2026-000008", companyId: 14, tenantId: "t12", contractId: 12, status: "active", interval: "month" }) },
    crmStore: { get: async (e: string) => (e === "companies" ? { id: 14, name: "Quantum Soulrise", legalName: "Quantum Soulrise Coaching S.L.", taxId: "B12345674", tenantId: "t12" } : { id: 12, reference: "CT-2026-000012" }) },
    billing: { plan: async () => ({ subscriptionId: 8, termsId: 9, currency: "EUR", items: [{ key: "a", name: "Elephant Core Business", product: { kind: "catalog", productKey: "business" }, amountCents: 5200, interval: "month", taxRateBp: 2100 }], oneOffs: [], recurringNetCents: 5200 }) as never },
    send,
    crmUrl: "https://admin.example.test/",
  });
  return { sent, send, notify };
};
const at = Date.UTC(2026, 10, 24, 11, 30);
const paid = { id: "in_1", number: "LV-1", subtotalCents: 5200, taxCents: 1092, totalCents: 6292, amountPaidCents: 6292, currency: "eur" };

describe("avisos internos a Dirección", () => {
  it("un cobro solo se anuncia con factura pagada de importe mayor que cero", async () => {
    const { notify, send } = base();
    await notify({ kind: "first_charge", key: "invoice:in_0", subscriptionId: 8, at, invoice: { ...paid, id: "in_0", totalCents: 0, amountPaidCents: 0, subtotalCents: 0, taxCents: 0 } });
    await notify({ kind: "recurring_charge", key: "invoice:in_x", subscriptionId: 8, at, invoice: null });
    expect(send).not.toHaveBeenCalled();
    expect(claimsCharge("method_confirmed")).toBe(false);
  });

  it("el primer cobro identifica empresa, contrato, importes, estados y enlace al expediente", async () => {
    const { notify, sent } = base();
    await notify({ kind: "first_charge", key: "invoice:in_1", subscriptionId: 8, at, stripeStatus: "active", invoice: paid });
    expect(sent).toHaveLength(1);
    expect(sent[0].key).toBe("first_charge:invoice:in_1");
    const text = sent[0].lines.join("\n");
    expect(sent[0].title).toContain("Quantum Soulrise");
    expect(text).toMatch(/Primer cobro real confirmado/);
    expect(text).toMatch(/CT-2026-000012/);
    expect(text).toMatch(/SUB-2026-000008/);
    expect(text).toMatch(/Elephant Core Business/);
    expect(text).toMatch(/Importe efectivamente cobrado: 62,92/);
    expect(text).toMatch(/Estado de la suscripción: Activa y al corriente/);
    expect(text).toMatch(/Estado de la plataforma: activa \(t12\)/);
    expect(text).toMatch(/https:\/\/admin\.example\.test\/#\/comercial\/suscripciones\/8/);
  });

  it("el método de pago en prueba no menciona ningún importe cobrado y explica que aún no se cobra", async () => {
    const { notify, sent } = base();
    await notify({ kind: "method_confirmed", key: "stripe:sub_1", subscriptionId: 8, at, stripeStatus: "trialing", trialEnd: Date.UTC(2026, 10, 28, 20, 53) });
    const text = sent[0].lines.join("\n");
    expect(text).not.toMatch(/Importe efectivamente cobrado/);
    expect(text).toMatch(/En prueba gratuita/);
    expect(text).toMatch(/primer cobro previsto/);
  });

  it("un fallo del correo o de la lectura nunca lanza (no frena el procesamiento financiero)", async () => {
    const { send, notify } = base();
    send.mockRejectedValueOnce(new Error("proveedor caído"));
    await expect(notify({ kind: "payment_failed", key: "stripe:sub_1:past_due:in_9", subscriptionId: 8, at, stripeStatus: "past_due" } as BillingNoticeEvent)).resolves.toBeUndefined();
  });

  it("el cobro lleva razón social, CIF, fecha real del cobro, base, IVA, total, factura y estado, sin datos de tarjeta", async () => {
    const { notify, sent } = base();
    const paidAt = Date.UTC(2026, 10, 28, 21, 55, 30);
    await notify({ kind: "first_charge", key: "invoice:in_1", subscriptionId: 8, at, stripeStatus: "active", invoice: { ...paid, paidAt } });
    const text = sent[0].lines.join("\n");
    expect(text).toMatch(/Cliente \(nombre comercial\): Quantum Soulrise \(n\.º 14\)/);
    expect(text).toMatch(/Razón social: Quantum Soulrise Coaching S\.L\. · CIF\/NIF: B12345674/);
    expect(text).toMatch(/Fecha y hora del cobro \(España\): .*28 de noviembre de 2026.*22:55/);
    expect(text).not.toMatch(/Fecha y hora de registro/);
    expect(text).toMatch(/Base imponible: 52,00.*IVA: 10,92.*Total cobrado: 62,92/);
    expect(text).toMatch(/Factura: LV-1 \(id Stripe in_1\) · Estado del cobro: pagada \(confirmado por Stripe\)/);
    expect(text).toMatch(/SUB-2026-000008/);
    expect(text).not.toMatch(/tarjeta|\bcard\b|\b4242\b|sk_|whsec_|pm_/i);
  });

  it("sin fecha de pago de Stripe se dice que es la de registro; sin razón social ni CIF se dice que no constan", async () => {
    const sent: string[][] = [];
    const notify = createBillingNotifier({
      subscriptions: { get: async () => ({ id: 8, reference: "SUB-8", companyId: 14, tenantId: null, contractId: null, status: "active" }) },
      crmStore: { get: async () => ({ id: 14, name: "Sin Datos" }) },
      billing: { plan: async () => { throw new Error("sin plan"); } },
      send: async (_k, _t, l) => void sent.push(l),
    });
    await notify({ kind: "recurring_charge", key: "invoice:in_2", subscriptionId: 8, at, invoice: paid });
    const text = sent[0].join("\n");
    expect(text).toMatch(/Fecha y hora de registro \(España\): .*Stripe no informó la fecha exacta del cobro/);
    expect(text).toMatch(/Razón social: no consta en la ficha · CIF\/NIF: no consta en la ficha/);
  });

  it("una renovación usa su propia clave de factura (distinta del primer cobro)", async () => {
    const { notify, sent } = base();
    await notify({ kind: "first_charge", key: "invoice:in_1", subscriptionId: 8, at, invoice: paid });
    await notify({ kind: "recurring_charge", key: "invoice:in_2", subscriptionId: 8, at, invoice: { ...paid, id: "in_2", number: "LV-2" } });
    expect(sent.map((x) => x.key)).toEqual(["first_charge:invoice:in_1", "recurring_charge:invoice:in_2"]);
    expect(sent[1].title).toMatch(/Cobro recurrente confirmado/);
  });
});
