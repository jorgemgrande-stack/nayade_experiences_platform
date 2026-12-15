/** El recorrido comercial completo contra el proveedor simulado: sin red, sin coste. Una prueba por situación. */
import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { zadarmaWebhookHandlers } from "./httpRoute";
import { NumbersService } from "./numbers";
import { ProviderGuard, guardApi } from "./protection";
import { webhookSignatures } from "./signing";
import { SIM_BAD_SECRET, SIM_CONFIRM_CODE, SimulatedZadarmaClient, applySimScenarios } from "./simulated";
import { SmsService } from "./sms";
import { callEvent, HOLDER, makeKit, orderOk } from "./testkit";

const KEYS = { userKey: "clave-de-prueba", userSecret: "secreto-de-prueba" };
function kit(scenarios = "") {
  const k = makeKit();
  applySimScenarios(k.sim, scenarios);
  return { ...k, svc: new NumbersService(k.deps) };
}
async function connected(scenarios = "") {
  const k = kit(scenarios);
  k.deps.apiWith = (c) => k.sim.withCredentials(c);
  await k.svc.connectExistingAccount(KEYS);
  return k;
}

describe("alta y vinculación de la cuenta", () => {
  it("reseller_signup: alta por distribuidor y cuenta activa", async () => {
    const k = kit("reseller_signup");
    expect((await k.svc.registerAccount(HOLDER)).state).toBe("active");
  });
  it("partner_link_signup: la cuenta se crea fuera (enlace de socio) y se conecta con sus claves", async () => {
    const k = await connected();
    expect((await k.store.account()).state).toBe("active");
    expect(k.sim.ledger.filter((l) => l.op === "register")).toHaveLength(0);
  });
  it("existing_account: claves rechazadas no guardan nada", async () => {
    const k = kit();
    k.deps.apiWith = (c) => k.sim.withCredentials(c);
    await expect(k.svc.connectExistingAccount({ ...KEYS, userSecret: `${SIM_BAD_SECRET}-1` })).rejects.toThrow(/no acepta esas claves/);
    expect(k.creds()).toBeNull();
  });
  it("pending_confirmation: por enlace queda pendiente hasta abrirlo; por código hasta escribirlo", async () => {
    const link = kit("pending_confirmation");
    expect((await link.svc.registerAccount(HOLDER)).state).toBe("pending_link");
    link.sim.clickLink(HOLDER.email);
    expect((await link.svc.refreshAccount()).state).toBe("active");
    const code = kit();
    expect((await code.svc.registerAccount(HOLDER)).state).toBe("pending_code");
    expect((await code.svc.confirmAccount(SIM_CONFIRM_CODE)).state).toBe("active");
  });
  it("credential_change: el mismo identificador con otro secreto; un secreto rechazado no cambia nada", async () => {
    const k = await connected();
    await expect(k.svc.replaceCredentials({ ...KEYS, userSecret: `${SIM_BAD_SECRET}-2` })).rejects.toThrow(/No se ha cambiado nada/);
    expect(k.creds()?.userSecret).toBe(KEYS.userSecret);
    await k.svc.replaceCredentials({ ...KEYS, userSecret: "ci-only-placeholder-not-a-secret-000000000002" });
    expect(k.creds()?.userSecret).toBe("ci-only-placeholder-not-a-secret-000000000002");
  });
  it("disconnected: sin claves no se sincroniza", async () => {
    const k = await connected();
    await k.svc.disconnectAccount("user:1");
    await expect(k.svc.syncNumbers()).rejects.toThrow(/no tiene cuenta/);
  });
  it("insufficient_permissions: sin acceso de distribuidor el alta explica el motivo y no registra", async () => {
    const k = kit("insufficient_permissions");
    await expect(k.svc.registerAccount(HOLDER)).rejects.toThrow(/distribuidor/);
    expect(k.sim.ledger).toHaveLength(0);
  });
});

describe("saldo y numeración", () => {
  it("no_balance: el pedido queda reservado y el SMS se rechaza", async () => {
    const k = await connected("no_balance");
    await orderOk(k, "3001", "34910000011");
    expect((await k.store.numberByE164("+34910000011"))!.status).toBe("reserved");
    await expect(k.sim.sendSms(["+34600000001"], "hola")).rejects.toThrow(/saldo/);
  });
  it("low_balance: el saldo se ve y no llega para contratar; con saldo suficiente se cobra", async () => {
    const k = await connected("low_balance");
    expect((await k.svc.refreshBalance()).balance).toBe(1);
    await orderOk(k, "3001", "34910000011");
    expect((await k.store.numberByE164("+34910000011"))!.status).toBe("reserved");
    k.sim.setBalance(10);
    await orderOk(k, "3001", "34910000012");
    expect((await k.sim.balance()).balance).toBe(7.5);
  });
  it("no_numbering: no se ofrece ningún número", async () => {
    const k = await connected("no_numbering");
    expect(await k.svc.availableNumbers("3001")).toEqual([]);
  });
  it("external_number: un número español contratado en Zadarma aparece al sincronizar, sin pedido", async () => {
    const k = await connected();
    const e164 = k.sim.contractExternally();
    const otro = k.sim.contractExternally("+34930000099");
    expect(e164).toMatch(/^\+34\d{9}$/);
    expect(await k.svc.syncNumbers()).toEqual({ updated: 2 });
    expect(await k.store.numberByE164(e164)).toMatchObject({ status: "active", country: "ES" });
    expect(await k.store.numberByE164(otro)).toBeTruthy();
    expect(await k.store.orders()).toHaveLength(0);
    expect(await k.sim.statistics(new Date(0), new Date(Date.now() + 864e5))).toHaveLength(6);
  });
  it("meta_rejected: si Meta rechaza el número, sigue siendo de la empresa y se puede usar otro", async () => {
    // Zadarma no informa del rechazo: en el proveedor el número sigue activo (y sin SMS para verificar).
    const k = await connected();
    const e164 = k.sim.contractExternally();
    await k.svc.syncNumbers();
    const n = (await k.store.numberByE164(e164))!;
    await k.svc.assign(n.id, "whatsapp", null, 1);
    expect(n.capabilities.smsIn).toBe(false);
    await k.svc.unassign(n.id, "whatsapp");
    expect((await k.store.numberByE164(e164))!.status).toBe("active");
  });
});

describe("avisos y fallos del proveedor", () => {
  const res = () => {
    const r: any = { code: 0, body: undefined, status(c: number) { r.code = c; return r; }, json(b: unknown) { r.body = b; return r; }, type() { return r; }, send() { return r; }, end() { return r; } };
    return r as Response & { code: number; body: any };
  };
  it("duplicate_webhooks: el aviso repetido responde 200 y no duplica la llamada ni el SMS", async () => {
    const k = await connected();
    const e164 = k.sim.contractExternally();
    await k.svc.syncNumbers();
    const h = zadarmaWebhookHandlers({ deps: () => k.deps, licensed: async () => true });
    const body = callEvent("NOTIFY_END", "p1", { caller_id: "34600111222", called_did: e164.slice(1), duration: "60", disposition: "answered" });
    const signature = webhookSignatures("NOTIFY_END", body, KEYS.userSecret)[0];
    const outcomes: string[] = [];
    for (let i = 0; i < 2; i++) {
      const r = res();
      await h.post({ body, query: {}, headers: { signature } } as unknown as Request, r, () => {});
      outcomes.push(r.body.outcome);
    }
    expect(outcomes).toEqual(["applied", "duplicate"]);
    expect(await k.store.calls({ limit: 10 })).toHaveLength(1);
    expect(await new SmsService(k.deps).history({ limit: 10 })).toHaveLength(0);
  });
  const guarded = (scenarios: string) => {
    const sim = new SimulatedZadarmaClient();
    applySimScenarios(sim, scenarios);
    return { sim, api: guardApi(sim, "cuenta", new ProviderGuard({ sleep: async () => {} })) };
  };
  it("temporary_errors: la lectura se recupera sola reintentando", async () => {
    const { api } = guarded("temporary_errors");
    await expect(api.listNumbers()).resolves.toEqual([]);
  });
  it("provider_down: reintentos acotados y mensaje claro", async () => {
    const { sim, api } = guarded("provider_down");
    await expect(api.listNumbers()).rejects.toThrow(/no está disponible/);
    expect(Number.MAX_SAFE_INTEGER - sim.scenario.transientFailures).toBe(3);
  });
  it("rate_limit: no se reintenta y la siguiente petición ya funciona", async () => {
    const { api } = guarded("rate_limit");
    await expect(api.balance()).rejects.toThrow(/limita las peticiones/);
    await expect(api.balance()).resolves.toMatchObject({ currency: "EUR" });
  });
});
