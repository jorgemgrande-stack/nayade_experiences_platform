// COM-05: aplicar no puede sobrescribir una centralita que ya funciona y que Elephant no creó.
import { describe, expect, it } from "vitest";
import { NumbersService } from "./numbers";
import { PbxService } from "./pbx";
import { HOLDER, makeKit, orderOk } from "./testkit";

describe("COM-05: centralita ya en funcionamiento en Zadarma", () => {
  it("no crea extensiones, menús ni desvíos: no cambia nada", async () => {
    const k = makeKit();
    k.sim.scenario.registration = "created";
    await new NumbersService(k.deps).registerAccount(HOLDER);
    await orderOk(k, "3001", "34910000011");
    k.sim.simMenus.push({ id: "panel-1", title: "Creado en el panel", active: true });
    const pbx = new PbxService(k.deps);
    const { config } = await pbx.get();
    await pbx.save({ ...config, mainNumber: "+34910000011", extensions: [{ number: "101", name: "Ana" }], groups: [{ id: "g1", name: "Equipo", members: ["101"], strategy: "roundrobin", ringSeconds: 20 }] }, 1);
    const before = k.sim.ledger.length;
    await expect(pbx.apply()).rejects.toThrow(/ya tiene una centralita en funcionamiento/);
    expect(k.sim.ledger.length).toBe(before);
  });
});

describe("COM-05: extensiones que ya existían, sin menú de voz", () => {
  it("no sustituye sus desvíos", async () => {
    const k = makeKit();
    k.sim.scenario.registration = "created";
    await new NumbersService(k.deps).registerAccount(HOLDER);
    await orderOk(k, "3001", "34910000011");
    await k.sim.createExtensions(101, 1);
    const pbx = new PbxService(k.deps);
    const { config } = await pbx.get();
    await pbx.save({ ...config, mainNumber: "+34910000011", extensions: [{ number: "101", name: "Ana" }], groups: [], fallback: { type: "voicemail", destination: null } }, 1);
    const items = await pbx.apply();
    expect(k.sim.ledger.some((o) => o.op === "redirection")).toBe(false);
    expect(items.map((i) => i.item)).toContain("Desvío de 101");
  });
});
