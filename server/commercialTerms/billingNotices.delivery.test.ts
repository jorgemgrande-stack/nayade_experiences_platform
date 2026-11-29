/**
 * Entrega del aviso administrativo de cobro de suscripciones SaaS, de extremo a extremo y sin red: notificador real
 * (`createBillingNotifier`) → `PlatformMailer.billingNotice` → bandeja en memoria → proveedor simulado. Reloj
 * controlado para el límite por hora y los reintentos. Datos sintéticos; no se envía nada real.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLogSink } from "../_core/ops/log";
import { PlatformMailer } from "../mail/platform";
import { mailPolicyFromEnv } from "../mail/policy";
import { memoryProvider } from "../mail/providers";
import { MailService, RATE_DEFERRED } from "../mail/service";
import { MemoryMailStore } from "../mail/store";
import { MailProviderError } from "../mail/types";
import { createBillingNotifier, type BillingNoticeEvent } from "./billingNotices";

const HOUR = 3_600_000;
const ENV = { MAIL_MODE: "live", MAIL_LIVE_AUTHORIZED: "1", MAIL_SENDING_DOMAIN: "bigelephant.example", ELEPHANT_SUPPORT_EMAIL: "soporte@bigelephant.example", MAIL_RATE_RECIPIENT_PER_HOUR: "3" };
const paidAt = Date.UTC(2026, 10, 28, 21, 55);
const inv = (id: string, over: Record<string, unknown> = {}) => ({ id, number: `LV-${id}`, subtotalCents: 5200, taxCents: 1092, totalCents: 6292, amountPaidCents: 6292, currency: "eur", paidAt, ...over });

let clock: number;
function setup(o: { failWith?: MailProviderError | null } = {}) {
  const store = new MemoryMailStore();
  const provider = memoryProvider({ failWith: o.failWith ?? null });
  const policy = mailPolicyFromEnv(ENV as unknown as NodeJS.ProcessEnv);
  const mailer = new PlatformMailer(new MailService({ lane: "platform", store, provider, policy, now: () => clock }), policy);
  const companies: Record<number, Record<string, unknown>> = {
    14: { id: 14, name: "Quantum Soulrise", legalName: "Quantum Soulrise Coaching S.L.", taxId: "B12345674", tenantId: "t14" },
    15: { id: 15, name: "Several", legalName: "Several Hotels S.L.", taxId: "B76543210", tenantId: "t15" },
  };
  const notify = createBillingNotifier({
    subscriptions: { get: async (id: number) => ({ id, reference: `SUB-${id}`, companyId: id + 6, tenantId: `t${id + 6}`, contractId: null, status: "active", interval: "month" }) },
    crmStore: { get: async (_e: string, id: number) => companies[id] ?? null },
    billing: { plan: async () => ({ subscriptionId: 8, termsId: 9, currency: "EUR", items: [{ key: "a", name: "Elephant Core Business", product: { kind: "catalog", productKey: "business" }, amountCents: 5200, interval: "month", taxRateBp: 2100 }], oneOffs: [], recurringNetCents: 5200 }) as never },
    send: (k, t, l) => mailer.billingNotice(k, t, l),
    crmUrl: "https://admin.example.test/",
  });
  const charge = (n: number, id: string, kind: BillingNoticeEvent["kind"] = "first_charge", over: Record<string, unknown> = {}) =>
    notify({ kind, key: `invoice:${id}`, subscriptionId: n, at: clock, stripeStatus: "active", invoice: inv(id, over) });
  return { store, provider, mailer, notify, charge };
}
const subjects = (p: ReturnType<typeof setup>["provider"]) => p.sent.map((m) => m.subject);

beforeEach(() => {
  clock = Date.UTC(2026, 10, 28, 22, 0);
  setLogSink(() => undefined);
});
afterEach(() => setLogSink(null));

describe("aviso administrativo de cobro: entrega por la bandeja", () => {
  it("pago confirmado: un solo correo a administracion@ con todos los campos", async () => {
    const { charge, mailer, provider } = setup();
    await charge(8, "in_1");
    await mailer.service.drain(5);
    expect(provider.sent).toHaveLength(1);
    const m = provider.sent[0];
    expect(m.to).toBe("administracion@bigelephant.es");
    const body = `${m.subject}\n${m.text ?? ""}\n${m.html ?? ""}`;
    for (const re of [/Quantum Soulrise/, /Quantum Soulrise Coaching S\.L\./, /B12345674/, /LV-in_1/, /SUB-8/, /Elephant Core Business/, /Base imponible: 52,00/, /Total cobrado: 62,92/, /Fecha y hora del cobro/, /pagada \(confirmado por Stripe\)/, /admin\.example\.test\/#\/comercial\/suscripciones\/8/]) expect(body).toMatch(re);
  });

  it("webhook duplicado: el mismo hecho no genera otro correo", async () => {
    const { charge, mailer, provider } = setup();
    await charge(8, "in_1");
    await charge(8, "in_1");
    await charge(8, "in_1");
    await mailer.service.drain(10);
    expect(provider.sent).toHaveLength(1);
  });

  it("factura de 0 € o sin importe cobrado (pendiente, borrador): ningún aviso de cobro", async () => {
    const { charge, mailer, provider } = setup();
    await charge(8, "in_0", "first_charge", { amountPaidCents: 0, totalCents: 0, subtotalCents: 0, taxCents: 0 });
    await charge(8, "in_p", "first_charge", { amountPaidCents: 0 });
    await mailer.service.drain(5);
    expect(provider.sent).toHaveLength(0);
  });

  it("renovación mensual: otro aviso con clave distinta; los dos salen", async () => {
    const { charge, mailer, provider } = setup();
    await charge(8, "in_1", "first_charge");
    clock += 30 * 24 * HOUR;
    await charge(8, "in_2", "recurring_charge");
    await mailer.service.drain(10);
    expect(provider.sent).toHaveLength(2);
    expect(subjects(provider)[0]).toMatch(/Primer cobro real confirmado/);
    expect(subjects(provider)[1]).toMatch(/Cobro recurrente confirmado/);
  });

  it("varias empresas: cada una recibe su propio aviso", async () => {
    const { charge, mailer, provider } = setup();
    await charge(8, "in_a");
    await charge(9, "in_b");
    await mailer.service.drain(10);
    expect(provider.sent).toHaveLength(2);
    expect(subjects(provider).filter((s) => s.includes("Quantum Soulrise"))).toHaveLength(1);
    expect(subjects(provider).filter((s) => s.includes("Several"))).toHaveLength(1);
  });

  it("fallo temporal del proveedor: el aviso se reintenta y acaba enviado una sola vez", async () => {
    const { charge, mailer, provider } = setup({ failWith: new MailProviderError("provider_down", true) });
    await charge(8, "in_1");
    expect(provider.sent).toHaveLength(0);
    provider.failWith = null;
    clock += 10 * 60_000; // pasa el retroceso
    await mailer.service.drain(5);
    await mailer.service.drain(5);
    await charge(8, "in_1"); // el webhook repetido tampoco añade otro
    expect(provider.sent).toHaveLength(1);
  });

  it("límite por hora alcanzado: el aviso se retiene (no se descarta) y sale en la franja siguiente, una sola vez", async () => {
    const { charge, mailer, provider, store } = setup();
    for (const k of ["a", "b", "c"]) await mailer.billingNotice(`relleno:${k}`, "Relleno", ["x"]); // 3 = límite de la hora
    expect(provider.sent).toHaveLength(3);
    await charge(8, "in_1");
    expect(provider.sent).toHaveLength(3);
    expect((await store.due(null, clock + 2 * HOUR, 10)).length).toBe(1); // retenido, no `skipped`
    await mailer.service.drain(5);
    expect(provider.sent).toHaveLength(3); // todavía dentro de la hora: sigue retenido
    clock += 2 * HOUR;
    await mailer.service.drain(5);
    await mailer.service.drain(5);
    expect(provider.sent).toHaveLength(4);
    expect(provider.sent[3].subject).toMatch(/Primer cobro real confirmado/);
    expect(RATE_DEFERRED).toBe("rate_limited_deferred");
  });

  it("un fallo del correo nunca lanza ni frena el procesamiento del cobro", async () => {
    const { notify, mailer } = setup();
    mailer.billingNotice = async () => {
      throw new Error("bandeja caída");
    };
    await expect(notify({ kind: "first_charge", key: "invoice:in_9", subscriptionId: 8, at: clock, invoice: inv("in_9") })).resolves.toBeUndefined();
  });
});
