import { describe, expect, it } from "vitest";
import { NumbersService } from "./numbers";
import { PbxService } from "./pbx";
import { HOLDER, makeKit } from "./testkit";

async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  return k;
}

describe("aviso de llamadas de Zadarma", () => {
  it("registra el de la empresa solo si no hay otro y no duplica", async () => {
    const k = await kit();
    const pbx = new PbxService(k.deps);
    const mine = k.deps.webhookUrl();
    expect(mine).toMatch(/^https:\/\//);
    expect(await pbx.callWebhookStatus()).toMatchObject({ registered: false, foreign: false });
    expect(await pbx.registerCallWebhook()).toMatchObject({ action: "registered", registered: true });
    expect(await pbx.registerCallWebhook()).toMatchObject({ action: "none" });
    expect(k.sim.ledger.filter((x) => x.op === "call_webhook")).toHaveLength(1);
  });
  it("nunca sustituye un aviso ajeno", async () => {
    const k = await kit();
    await (await k.deps.api()).setCallWebhook("https://otra.example/hook", { start: true, internal: false, end: true, outStart: false, outEnd: false, answer: false });
    await expect(new PbxService(k.deps).registerCallWebhook()).rejects.toThrow(/No se sustituye/);
  });
});

describe("importar extensiones de Zadarma", () => {
  it("añade solo las que faltan, sin tocar el proveedor ni duplicar", async () => {
    const k = await kit();
    const pbx = new PbxService(k.deps);
    const api = await k.deps.api();
    await api.createExtensions(101, 2);
    const before = k.sim.ledger.length;
    const r = await pbx.importExtensionsFromProvider(1);
    expect(r.added).toEqual(expect.arrayContaining(["101", "102"]));
    expect((await pbx.get()).config.extensions.map((e) => e.number)).toEqual(expect.arrayContaining(["100", "101", "102"]));
    expect(k.sim.ledger.length).toBe(before);
    expect((await pbx.importExtensionsFromProvider(1)).added).toEqual([]);
  });
});
