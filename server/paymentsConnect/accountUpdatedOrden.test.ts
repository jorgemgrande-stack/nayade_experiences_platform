/**
 * `account.updated` fuera de orden (fila 104). Stripe reintenta las entregas fallidas y puede entregar un evento antiguo
 * después de uno más nuevo (caso real del 24/11/2026). El Core no se fía de la foto del evento: relee la cuenta en Stripe.
 */
import { describe, expect, it } from "vitest";
import type { StripeAccountFacts } from "../../shared/paymentAccounts";
import type { ConnectConfig } from "./config";
import { connectAccount, handleConnectEvent, refreshAccount, setOnlineEnabled, type ConnectEvent, type PaymentsDeps } from "./service";
import { FakeConnectGateway, FakeQuotes, FakeShop, MemoryAccountIndex, MemoryPaymentStore } from "./testing";

const CONFIG: ConnectConfig = { mode: "test", apiKey: "rk_test_" + "b".repeat(24), webhookSecret: "whsec_" + "a".repeat(32) };
const ACCT = "acct_1TestQuantum0001";

const VERIFIED: StripeAccountFacts = { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: [], disabledReason: null };
const RESTRICTED: StripeAccountFacts = { chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: true, requirementsDue: ["individual.id_number", "individual.dob.day"], disabledReason: "requirements.past_due" };

/** Evento con la foto de la cuenta como la manda Stripe (`created` = marca de origen, en segundos). */
const updated = (id: string, created: number, facts: StripeAccountFacts): ConnectEvent => ({
  id, type: "account.updated", livemode: false, account: ACCT, created,
  data: {
    object: {
      id: ACCT, charges_enabled: facts.chargesEnabled, payouts_enabled: facts.payoutsEnabled, details_submitted: facts.detailsSubmitted,
      requirements: { currently_due: [], past_due: facts.requirementsDue, disabled_reason: facts.disabledReason },
    },
  },
});

// Origen real del caso: 23/11 14:41 (cuenta sin verificar) y 23/11 23:19 (cuenta habilitada)
const OLD_CREATED = Math.floor(Date.parse("2026-11-23T14:41:00Z") / 1000);
const NEW_CREATED = Math.floor(Date.parse("2026-11-23T23:19:00Z") / 1000);

async function setup() {
  const store = new MemoryPaymentStore();
  const gateway = new FakeConnectGateway(ACCT);
  const quotes = new FakeQuotes({ id: 1, token: "t".repeat(40), total: "10.00", status: "enviado", paidAt: null, validUntil: null, hasPaymentPlan: false, title: null, email: null, currency: "EUR" });
  const d: PaymentsDeps = { store, gateway, config: CONFIG, quotes, shop: new FakeShop(), index: new MemoryAccountIndex(), tenantId: "quantum", now: () => 1_700_000_000_000 };
  await connectAccount(d, { returnUrl: "https://x/r", refreshUrl: "https://x/f", by: "indira" });
  // Estado inicial: cuenta pendiente (como el 23/11 antes de la verificación)
  gateway.accountFacts = { chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false, requirementsDue: [], disabledReason: null };
  await refreshAccount(d, "indira");
  gateway.calls.length = 0;
  return { store, gateway, d };
}

describe("account.updated fuera de orden no pisa un estado más reciente", () => {
  it("el evento antiguo (reintento) llega después del nuevo: la cuenta sigue verificada y puede cobrar", async () => {
    const s = await setup();
    // En Stripe la cuenta ya está habilitada: lo que diga cualquier evento, la relectura devuelve la verdad actual
    s.gateway.accountFacts = VERIFIED;
    expect(await handleConnectEvent(s.d, updated("evt_nuevo", NEW_CREATED, VERIFIED))).toBe("applied");
    expect((await s.store.getAccount("test"))?.status).toBe("verificada");
    await setOnlineEnabled(s.d, "test", true, "indira");

    expect(await handleConnectEvent(s.d, updated("evt_antiguo_reintentado", OLD_CREATED, RESTRICTED))).toBe("applied");
    const a = (await s.store.getAccount("test"))!;
    expect(a.status).toBe("verificada");
    expect(a.chargesEnabled).toBe(true);
    expect(a.requirementsDue).toEqual([]);
    expect(a.onlineEnabled).toBe(true);
    // Cada account.updated releyó la cuenta en Stripe en vez de aplicar la foto del evento
    expect(s.gateway.calls.filter((c) => c === "retrieveAccount")).toHaveLength(2);
  });

  it("en el orden correcto el estado sigue la realidad de Stripe (restringida → verificada)", async () => {
    const s = await setup();
    s.gateway.accountFacts = RESTRICTED;
    expect(await handleConnectEvent(s.d, updated("evt_1", OLD_CREATED, RESTRICTED))).toBe("applied");
    expect((await s.store.getAccount("test"))?.status).toBe("restringida");
    expect((await s.store.getAccount("test"))?.onlineEnabled).toBe(false);

    s.gateway.accountFacts = VERIFIED;
    expect(await handleConnectEvent(s.d, updated("evt_2", NEW_CREATED, VERIFIED))).toBe("applied");
    expect((await s.store.getAccount("test"))?.status).toBe("verificada");
    expect((await s.store.getAccount("test"))?.chargesEnabled).toBe(true);
  });

  it("una restricción real sí se aplica aunque el Core tuviera la cuenta verificada", async () => {
    const s = await setup();
    s.gateway.accountFacts = VERIFIED;
    await refreshAccount(s.d, "indira");
    await setOnlineEnabled(s.d, "test", true, "indira");
    s.gateway.accountFacts = RESTRICTED;
    expect(await handleConnectEvent(s.d, updated("evt_restr", NEW_CREATED + 60, RESTRICTED))).toBe("applied");
    const a = (await s.store.getAccount("test"))!;
    expect(a.status).toBe("restringida");
    expect(a.onlineEnabled).toBe(false);
    expect(a.requirementsDue).toEqual(RESTRICTED.requirementsDue);
  });

  it("si la relectura en Stripe falla, se aplica la foto del evento (comportamiento anterior)", async () => {
    const s = await setup();
    s.gateway.retrieveAccount = async () => {
      s.gateway.calls.push("retrieveAccount");
      throw new Error("Stripe no disponible");
    };
    expect(await handleConnectEvent(s.d, updated("evt_sin_stripe", NEW_CREATED, VERIFIED))).toBe("applied");
    const a = (await s.store.getAccount("test"))!;
    expect(a.status).toBe("verificada");
    expect(a.chargesEnabled).toBe(true);
    expect(s.gateway.calls).toContain("retrieveAccount");
  });
});
