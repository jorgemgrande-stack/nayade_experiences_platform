/**
 * Suscripciones sin pedido (módulos sueltos y servicios externos): el estado que se aplica es el leído CON el bloqueo,
 * no una foto anterior que otro proceso ya superó. Doble de Stripe en memoria; sin red.
 */
import { describe, expect, it } from "vitest";
import { StripeEventProcessor } from "./events";
import type { GwSubscription } from "./gateway";
import { MemoryStripeStore } from "./store";
import { FakeStripeGateway } from "./testing";

const NS = "local";

async function setup(metadata: Record<string, string>) {
  const gw = new FakeStripeGateway();
  gw.subscriptions.set("sub_x", { id: "sub_x", customerId: "cus_x", status: "unpaid", priceIds: [], items: [], metadata: { es_env: NS, ...metadata }, currentPeriodStart: 1, currentPeriodEnd: 2, cancelAt: null, cancelAtPeriodEnd: false, latestInvoiceId: null } as unknown as GwSubscription);
  const applied: string[] = [];
  const port = { handleSubscription: async (s: GwSubscription) => (applied.push(s.status), s.status), handleSetupSession: async () => null, handleSession: async () => null, handleCharge: async () => "" };
  const trap = {} as never;
  const processor = new StripeEventProcessor({ store: new MemoryStripeStore(), gateway: gw, orders: trap, orchestrator: trap, namespace: NS, mode: "test", external: port, courtesyModules: port });
  return { gw, processor, applied };
}

describe.each([
  ["módulos sueltos", { es_courtesy_module: "1", es_courtesy_module_id: "7", es_tenant_id: "t-acme" }],
  ["servicio externo", { es_external_id: "3" }],
])("procesos concurrentes: %s", (_name, metadata) => {
  it("la última escritura no es una lectura superada", async () => {
    const s = await setup(metadata);
    const read = s.gw.subscription.bind(s.gw);
    let armed = true;
    s.gw.subscription = async (id: string) => {
      const snapshot = await read(id);
      if (armed) {
        armed = false;
        s.gw.subscriptions.set("sub_x", { ...s.gw.subscriptions.get("sub_x")!, status: "active" });
        await s.processor.handleSubscription(id);
      }
      return snapshot;
    };
    await s.processor.handleSubscription("sub_x");
    expect(s.applied.length).toBeGreaterThan(0);
    expect(s.applied.at(-1)).toBe("active");
    expect(s.applied).not.toContain("unpaid");
  });
});
