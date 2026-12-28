/**
 * `account.updated` fuera de orden (fila 104). Stripe reintenta las entregas fallidas y puede entregar un evento antiguo
 * después de uno más nuevo (caso real del 24/11/2026). El Core no se fía de la foto del evento: relee la cuenta en Stripe.
 */
import { describe, expect, it } from "vitest";
import type { StripeAccountFacts } from "../../shared/paymentAccounts";
import type { ConnectConfig } from "./config";
import { ConnectGatewayError } from "./gateway";
import { connectAccount, handleConnectEvent, refreshAccount, setOnlineEnabled, type ConnectEvent, type PaymentsDeps } from "./service";
import type { PaymentStore } from "./store";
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
/** Deja correr todo lo que ya puede avanzar (microtareas) sin resolver las promesas controladas. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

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

  it("evento antiguo con Stripe no disponible: se conserva el último estado conocido y el evento queda reintentable", async () => {
    const s = await setup();
    s.gateway.accountFacts = VERIFIED;
    await refreshAccount(s.d, "indira");
    await setOnlineEnabled(s.d, "test", true, "indira");
    s.gateway.calls.length = 0;

    const original = s.gateway.retrieveAccount.bind(s.gateway);
    s.gateway.retrieveAccount = async () => {
      s.gateway.calls.push("retrieveAccount");
      throw new Error("Stripe no disponible");
    };
    const stale = updated("evt_antiguo_sin_stripe", OLD_CREATED, RESTRICTED);
    // La foto del evento (restringida) NO se aplica: el error se propaga para que el receptor responda 500 y Stripe reintente
    await expect(handleConnectEvent(s.d, stale)).rejects.toThrow("Stripe no disponible");
    expect(s.gateway.calls).toEqual(["retrieveAccount"]);
    let a = (await s.store.getAccount("test"))!;
    expect(a.status).toBe("verificada");
    expect(a.chargesEnabled).toBe(true);
    expect(a.onlineEnabled).toBe(true);
    expect(a.requirementsDue).toEqual([]);
    expect(s.store.events.get(stale.id)?.outcome).toBe("failed");
    expect(a.lastEventId).not.toBe(stale.id);

    // Segunda entrega del MISMO evento con Stripe disponible: se reintenta (no cuenta como repetido) y aplica la realidad
    s.gateway.retrieveAccount = original;
    expect(await handleConnectEvent(s.d, stale)).toBe("applied");
    a = (await s.store.getAccount("test"))!;
    expect(a.status).toBe("verificada");
    expect(a.onlineEnabled).toBe(true);
    expect(s.store.events.get(stale.id)?.outcome).toBe("applied");
    expect(a.lastEventId).toBe(stale.id);
  });

  it("dos consultas con resultados en orden inverso: queda la lectura más reciente, sin pisarse", async () => {
    const s = await setup();
    // Cada relectura devuelve una promesa controlada desde la prueba: la 1.ª (restringida) resolverá DESPUÉS de la 2.ª
    const pending: Array<{ resolve: (f: StripeAccountFacts) => void }> = [];
    s.gateway.retrieveAccount = () => {
      s.gateway.calls.push("retrieveAccount");
      return new Promise<StripeAccountFacts>((resolve) => pending.push({ resolve }));
    };
    const first = handleConnectEvent(s.d, updated("evt_c1", OLD_CREATED, RESTRICTED));
    const second = handleConnectEvent(s.d, updated("evt_c2", NEW_CREATED, VERIFIED));
    await tick();
    // Con la cola por cuenta solo hay UNA relectura en vuelo: la segunda no empieza hasta que la primera termina de escribir
    expect(pending).toHaveLength(1);
    // La «primera» es la que tarda: en Stripe la cuenta pasó de restringida a verificada mientras tanto
    pending[0].resolve(RESTRICTED);
    expect(await first).toBe("applied");
    expect((await s.store.getAccount("test"))?.status).toBe("restringida");
    await tick();
    expect(pending).toHaveLength(2);
    pending[1].resolve(VERIFIED);
    expect(await second).toBe("applied");
    const a = (await s.store.getAccount("test"))!;
    expect(a.status).toBe("verificada");
    expect(a.chargesEnabled).toBe(true);
    expect(a.lastEventId).toBe("evt_c2");
  });

  it("«Comprobar estado» (refreshAccount) y un account.updated simultáneos pasan por la misma cola", async () => {
    const s = await setup();
    const pending: Array<(f: StripeAccountFacts) => void> = [];
    s.gateway.retrieveAccount = () => new Promise<StripeAccountFacts>((resolve) => pending.push(resolve));
    const manual = refreshAccount(s.d, "indira");
    const webhook = handleConnectEvent(s.d, updated("evt_r1", NEW_CREATED, VERIFIED));
    await tick();
    expect(pending).toHaveLength(1);
    pending[0](RESTRICTED);
    expect((await manual)?.status).toBe("restringida");
    await tick();
    expect(pending).toHaveLength(2);
    pending[1](VERIFIED);
    expect(await webhook).toBe("applied");
    expect((await s.store.getAccount("test"))?.status).toBe("verificada");
  });

  it("si el almacén ofrece un cerrojo compartido, relectura y escritura van dentro de él (también en la baja de autorización)", async () => {
    const s = await setup();
    const trace: string[] = [];
    (s.store as MemoryPaymentStore & { withAccountLock: PaymentStore["withAccountLock"] }).withAccountLock = async (key, fn) => {
      trace.push(`lock:${key}`);
      try {
        return await fn();
      } finally {
        trace.push("unlock");
      }
    };
    s.gateway.retrieveAccount = async () => {
      trace.push("retrieve");
      return VERIFIED;
    };
    const updateAccount = s.store.updateAccount.bind(s.store);
    s.store.updateAccount = async (mode, u) => {
      trace.push(`write:${u.status}`);
      return updateAccount(mode, u);
    };
    expect(await handleConnectEvent(s.d, updated("evt_l1", NEW_CREATED, VERIFIED))).toBe("applied");
    expect(trace).toEqual([`lock:quantum:test:${ACCT}`, "retrieve", "write:verificada", "unlock"]);
    trace.length = 0;
    s.gateway.retrieveAccount = async () => {
      trace.push("retrieve");
      throw new ConnectGatewayError("Stripe rechazó la operación", "account_invalid");
    };
    expect(await handleConnectEvent(s.d, { ...updated("evt_l2", NEW_CREATED + 1, VERIFIED), type: "account.application.deauthorized" })).toBe("applied");
    expect(trace).toEqual([`lock:quantum:test:${ACCT}`, "retrieve", "write:restringida", "unlock"]);
  });

  it("la cola serializa aunque la relectura anterior falle (un fallo no bloquea las siguientes)", async () => {
    const s = await setup();
    let n = 0;
    s.gateway.retrieveAccount = async () => {
      s.gateway.calls.push("retrieveAccount");
      if (++n === 1) throw new Error("Stripe no disponible");
      return VERIFIED;
    };
    const first = handleConnectEvent(s.d, updated("evt_f1", OLD_CREATED, RESTRICTED));
    const second = handleConnectEvent(s.d, updated("evt_f2", NEW_CREATED, VERIFIED));
    await expect(first).rejects.toThrow("Stripe no disponible");
    expect(await second).toBe("applied");
    expect((await s.store.getAccount("test"))?.status).toBe("verificada");
  });
});
