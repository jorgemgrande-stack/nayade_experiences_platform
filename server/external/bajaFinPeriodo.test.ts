/**
 * Baja asistida de un servicio externo que ya cobra en Stripe (decisión de Dirección 01/12, P2): programada al final
 * del periodo pagado (`cancel_at_period_end`, sin prorrateo), sin reembolso automático; la cancelación efectiva la
 * confirma el webhook. Doble de Stripe (`FakeStripeGateway`): nunca se toca Stripe real. Datos sintéticos.
 */
import { describe, it, expect } from "vitest";
import { CrmService } from "../crm/service";
import { MemoryCrmStore } from "../crm/store";
import type { GwSubscription } from "../stripe/gateway";
import { FakeStripeGateway } from "../stripe/testing";
import { ExternalService } from "./service";
import { MemoryExternalStore, type NewExternal } from "./store";
import type { ExternalStatus } from "./types";

const T = Date.UTC(2027, 0, 10, 8);
const PERIOD_END = Math.floor(Date.UTC(2027, 1, 1, 7) / 1000);
const urls = { acceptance: "https://admin.example/a", setupSuccess: "https://admin.example/ok", setupCancel: "https://admin.example/ko", portalReturn: "https://admin.example" };

async function world(status: ExternalStatus = "active", stripeSubscriptionId: string | null = "sub_x") {
  const crmStore = new MemoryCrmStore();
  const crm = new CrmService({ store: crmStore, now: () => T });
  const company = await crm.createCompany({ name: "Externa Baja SL" }, "operator:test");
  const contract = await crm.createContract({ companyId: company.id, amountCents: 100_000, currency: "EUR", billingInterval: "month" }, "operator:test");
  await crmStore.update("contracts", contract.id, { status: "active" });
  const store = new MemoryExternalStore();
  const gw = new FakeStripeGateway();
  const svc = new ExternalService({ store, crm, crmStore, gateway: gw, mode: "test", namespace: "local", urls, now: () => T });
  const base: NewExternal = {
    contractId: contract.id, companyId: company.id, serviceKey: "skinet", serviceName: "SkiNet", amountCents: 100_000, currency: "EUR", taxRateBp: 2100, interval: "month", intervalCount: 1,
    durationPeriods: null, endsAt: null, baseAmountCents: null, adjustment: null, billingDay: 1, billingHour: 8, timezone: "Europe/Madrid", graceDays: 5, firstChargeAt: Date.UTC(2026, 10, 1, 7),
    externalRef: "sintetico:baja", status, stripeCustomerId: "cus_x", stripeSetupSessionId: null, stripePaymentMethodId: "pm_x", stripeSubscriptionId, stripeTestClockId: null,
    lastInvoiceId: null, lastInvoiceStatus: null, currentPeriodStart: Date.UTC(2027, 0, 1, 7), currentPeriodEnd: PERIOD_END * 1000, graceUntil: null, decisionReason: null, createdBy: "operator:test", createdAt: T,
  };
  const x = await store.insert(base);
  const gwSub: GwSubscription = { id: "sub_x", customerId: "cus_x", status: "active", cancelAt: null, cancelAtPeriodEnd: false, currentPeriodEnd: PERIOD_END, latestInvoiceId: null, priceIds: [], metadata: { es_external_id: String(x.id), es_env: "local" } };
  gw.subscriptions.set("sub_x", gwSub);
  const row = async () => (await store.get(x.id))!;
  const kinds = async () => (await store.events(x.id)).map((e) => e.kind);
  const contractStatus = async () => (await crmStore.get("contracts", contract.id))!.status;
  const notes = async () => (await crmStore.list("activities", { entityType: "contract", entityId: contract.id })).map((a) => a.summary);
  return { svc, store, gw, x, gwSub, row, kinds, contractStatus, notes };
}

describe("baja asistida de un servicio externo cobrado en Stripe", () => {
  it("programa el fin al final del periodo pagado sin prorrateo; no cancela nada todavía ni reembolsa; queda registrada", async () => {
    const w = await world();
    const r = await w.svc.requestCancellation(w.x.id, "El cliente no renueva el servicio gestionado", "operator:ana");
    expect(r).toMatchObject({ effectiveAt: PERIOD_END * 1000, repeated: false });
    // Stripe: cancel_at_period_end con proration_behavior=none y clave de idempotencia; ningún reembolso ni abono
    const calls = w.gw.calls.filter((c) => c.op.startsWith("subscriptions.update(cancel_at_period_end)"));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ key: `ext-cancel-local-${w.x.id}`, input: { subscriptionId: "sub_x", cancel: true, prorationBehavior: "none" } });
    expect(w.gw.subscriptions.get("sub_x")).toMatchObject({ status: "active", cancelAtPeriodEnd: true, cancelAt: PERIOD_END });
    expect(w.gw.calls.some((c) => /refund|credit/i.test(c.op))).toBe(false);
    // La contratación sigue activa hasta que Stripe confirme; el contrato del CRM no se toca aún
    expect((await w.row()).status).toBe("active");
    expect(await w.contractStatus()).toBe("active");
    expect(await w.kinds()).toEqual(["cancellation_requested"]);
    expect((await w.store.events(w.x.id))[0].detail).toMatchObject({ reason: "El cliente no renueva el servicio gestionado", effectiveAt: PERIOD_END * 1000, refund: false, proration: false });
    expect((await w.notes()).some((s) => /Baja del servicio externo SkiNet solicitada/.test(s) && /1\/2\/2027/.test(s) && /sin reembolso/.test(s))).toBe(true);
    // La ficha expone la baja pendiente
    expect((await w.svc.detail(w.x.id)).pendingCancellation).toMatchObject({ requestedAt: T, effectiveAt: PERIOD_END * 1000, reason: "El cliente no renueva el servicio gestionado", actor: "operator:ana" });
  });

  it("repetirla es idempotente: una sola llamada efectiva a Stripe y un solo registro", async () => {
    const w = await world();
    await w.svc.requestCancellation(w.x.id, "Motivo de la baja suficientemente largo", "operator:ana");
    const again = await w.svc.requestCancellation(w.x.id, "Otro motivo que llega después", "operator:bea");
    expect(again.repeated).toBe(true);
    expect(await w.kinds()).toEqual(["cancellation_requested"]);
    expect((await w.notes()).filter((s) => /Baja del servicio externo/.test(s))).toHaveLength(1);
  });

  it("el webhook de Stripe confirma el fin: la contratación queda cancelada, el contrato cerrado y la ficha sin baja pendiente", async () => {
    const w = await world();
    await w.svc.requestCancellation(w.x.id, "Motivo de la baja suficientemente largo", "operator:ana");
    // Fin de periodo: Stripe elimina la suscripción (customer.subscription.deleted)
    expect(await w.svc.handleSubscription({ ...w.gwSub, status: "canceled", cancelAtPeriodEnd: true, cancelAt: PERIOD_END })).toBe("active → canceled");
    expect((await w.row()).status).toBe("canceled");
    expect(await w.contractStatus()).toBe("cancelled");
    expect(await w.kinds()).toEqual(["cancellation_requested", "canceled"]);
    expect((await w.store.events(w.x.id))[1]).toMatchObject({ actor: "system:stripe", detail: { by: "stripe", requested: true, from: "active" } });
    expect((await w.svc.detail(w.x.id)).pendingCancellation).toBeNull();
    // El mismo webhook repetido no duplica nada
    expect(await w.svc.handleSubscription({ ...w.gwSub, status: "canceled" })).toMatch(/^Sin cambios/);
    expect(await w.kinds()).toEqual(["cancellation_requested", "canceled"]);
    // Y la baja de algo ya cancelado se rechaza
    await expect(w.svc.requestCancellation(w.x.id, "Motivo de la baja suficientemente largo", "operator:ana")).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("una cancelación hecha desde Stripe sin solicitud también se registra (requested: false)", async () => {
    const w = await world();
    await w.svc.handleSubscription({ ...w.gwSub, status: "canceled" });
    expect((await w.store.events(w.x.id))[0]).toMatchObject({ kind: "canceled", detail: { by: "stripe", requested: false } });
    expect(await w.contractStatus()).toBe("cancelled");
  });

  it("sin suscripción en Stripe no hay baja asistida (se cancela directamente); con ella, la cancelación directa sigue en 409", async () => {
    for (const st of ["draft", "awaiting_acceptance", "awaiting_payment_method"] as ExternalStatus[]) {
      const w = await world(st, null);
      await expect(w.svc.requestCancellation(w.x.id, "Motivo de la baja suficientemente largo", "operator:ana")).rejects.toMatchObject({ code: "invalid_state", message: expect.stringMatching(/todavía no cobra/) });
    }
    const w = await world("active");
    await expect(w.svc.cancel(w.x.id, "Motivo suficiente", "operator:ana")).rejects.toMatchObject({ code: "invalid_state", message: expect.stringMatching(/baja asistida/) });
    await expect(w.svc.requestCancellation(w.x.id, "ok", "operator:ana")).rejects.toMatchObject({ code: "invalid_input" });
    expect(w.gw.calls.filter((c) => c.op.startsWith("subscriptions.update(cancel_at_period_end)"))).toHaveLength(0);
  });

  it("sin pasarela de Stripe montada: no disponible, sin registrar nada", async () => {
    const crmStore = new MemoryCrmStore();
    const crm = new CrmService({ store: crmStore, now: () => T });
    const store = new MemoryExternalStore();
    const svc = new ExternalService({ store, crm, crmStore, mode: "test", namespace: "local", urls, now: () => T });
    const x = await store.insert({ ...(await world()).x, id: undefined as never, version: undefined as never, updatedAt: undefined as never } as unknown as NewExternal);
    await expect(svc.requestCancellation(x.id, "Motivo de la baja suficientemente largo", "operator:ana")).rejects.toMatchObject({ code: "unavailable" });
    expect(await store.events(x.id)).toEqual([]);
  });
});
