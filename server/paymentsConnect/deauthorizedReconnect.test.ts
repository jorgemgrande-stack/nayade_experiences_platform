/**
 * `account.application.deauthorized` reintentado DESPUÉS de que la empresa haya vuelto a conectar su cuenta: el evento
 * antiguo no puede apagar los cobros. Almacén y pasarela en memoria; sin red.
 */
import { describe, expect, it } from "vitest";
import type { StripeAccountFacts } from "../../shared/paymentAccounts";
import type { ConnectConfig } from "./config";
import { ConnectGatewayError } from "./gateway";
import { handleConnectEvent, linkExistingAccount, setOnlineEnabled, type ConnectEvent, type PaymentsDeps } from "./service";
import { FakeConnectGateway, FakeQuotes, FakeShop, MemoryAccountIndex, MemoryPaymentStore } from "./testing";

const CONFIG: ConnectConfig = { mode: "live", apiKey: "rk_live_" + "b".repeat(24), webhookSecret: "whsec_" + "a".repeat(32) };
const ACCT = "acct_1LiveAsociacion01";
const VERIFIED: StripeAccountFacts = { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsDue: [], disabledReason: null };
const deauthorized: ConnectEvent = { id: "evt_baja", type: "account.application.deauthorized", livemode: true, account: ACCT, created: 1, data: { object: { id: "ca_x" } } };

async function setup() {
  const store = new MemoryPaymentStore();
  const gateway = new FakeConnectGateway(ACCT);
  const quotes = new FakeQuotes({ id: 1, token: "t".repeat(40), total: "10.00", status: "enviado", paidAt: null, validUntil: null, hasPaymentPlan: false, title: null, email: null, currency: "EUR" });
  const d: PaymentsDeps = { store, gateway, config: CONFIG, quotes, shop: new FakeShop(), index: new MemoryAccountIndex(), tenantId: "acme", now: () => 1_700_000_000_000 };
  gateway.accountFacts = VERIFIED;
  await linkExistingAccount(d, { code: "ac_1", by: "ana" });
  await setOnlineEnabled(d, "live", true, "ana");
  return { store, gateway, d };
}
/** Con el acceso retirado, Stripe niega la lectura de la cuenta. */
const revoke = (gateway: FakeConnectGateway, code = "account_invalid") => {
  gateway.retrieveAccount = async () => {
    throw new ConnectGatewayError("Stripe rechazó la operación", code);
  };
};

describe("retirada de acceso reintentada", () => {
  it("tras reconectar, el reintento no apaga los cobros", async () => {
    const s = await setup();
    const write = s.store.updateAccount.bind(s.store);
    const read = s.gateway.retrieveAccount.bind(s.gateway);
    revoke(s.gateway);
    s.store.updateAccount = async () => {
      throw new Error("base de datos no disponible");
    };
    await expect(handleConnectEvent(s.d, deauthorized)).rejects.toThrow();
    // La empresa vuelve a autorizar la plataforma y sigue cobrando
    s.store.updateAccount = write;
    s.gateway.retrieveAccount = read;
    await linkExistingAccount(s.d, { code: "ac_2", by: "ana" });
    expect(await handleConnectEvent(s.d, deauthorized)).toBe("applied");
    expect(await s.store.getAccount("live")).toMatchObject({ status: "verificada", chargesEnabled: true, onlineEnabled: true });
  });

  it.each(["account_invalid", "platform_api_key_expired_or_other"])("retirada vigente: apaga los cobros (%s)", async (code) => {
    const s = await setup();
    revoke(s.gateway, code);
    if (code === "account_invalid") {
      expect(await handleConnectEvent(s.d, deauthorized)).toBe("applied");
      expect(await s.store.getAccount("live")).toMatchObject({ chargesEnabled: false, onlineEnabled: false, disabledReason: "deauthorized" });
    } else {
      // Sin respuesta concluyente no se aplica ni se descarta: Stripe lo reintenta
      await expect(handleConnectEvent(s.d, deauthorized)).rejects.toThrow();
      expect(await s.store.getAccount("live")).toMatchObject({ onlineEnabled: true });
    }
  });
});
