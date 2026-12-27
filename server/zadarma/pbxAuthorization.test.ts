import { describe, expect, it } from "vitest";
import { NumbersService } from "./numbers";
import { EMPTY_PBX, PbxService, type PbxConfig } from "./pbx";
import { HOLDER, makeKit } from "./testkit";

const CASE: PbxConfig = {
  ...EMPTY_PBX, mainNumber: "+34910000011", greeting: { text: "Hola" },
  extensions: [{ number: "101", name: "Ana" }],
  groups: [], fallback: { type: "voicemail", destination: null }, voiceTransfer: { destination: "101", message: null },
};
async function kit(o: Parameters<typeof makeKit>[0] = {}) {
  const k = makeKit(o);
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { ...k, pbx: new PbxService(k.deps) };
}

describe("Autorización del titular para configurar la centralita (G6)", () => {
  it("se registra con quién y cuándo, se ve en el estado y se revoca; el historial lo recuerda", async () => {
    const { pbx } = await kit();
    expect((await pbx.authorization()).current).toBeNull();
    const a = await pbx.authorize("  Empresa Uno SL ", 7);
    expect(a.current).toMatchObject({ holderName: "Empresa Uno SL", grantedBy: 7 });
    expect((await pbx.authorization()).current?.holderName).toBe("Empresa Uno SL");
    const r = await pbx.revokeAuthorization(8);
    expect(r.current).toBeNull();
    expect(r.history.map((h) => [h.action, h.by])).toEqual([["granted", 7], ["revoked", 8]]);
  });
  it("exige un nombre de titular razonable", async () => {
    const { pbx } = await kit();
    await expect(pbx.authorize(" ", 1)).rejects.toThrow(/titular/);
    await expect(pbx.authorize("x".repeat(121), 1)).rejects.toThrow(/titular/);
  });
  it("guardar la centralita o el destino de Voice no borra ni altera la autorización", async () => {
    const { pbx } = await kit();
    await pbx.authorize("Empresa Uno SL", 1);
    await pbx.save(CASE, 2);
    await pbx.saveVoiceTransfer("101", "Te paso", 2);
    expect((await pbx.authorization()).current?.holderName).toBe("Empresa Uno SL");
    expect(Object.keys((await pbx.get()).config)).not.toContain("authorization");
  });
  it("la configuración que envía el cliente no puede sobrescribir la autorización", async () => {
    const { pbx } = await kit();
    await pbx.save({ ...CASE, authorization: { current: { holderName: "Falso", grantedAt: "x", grantedBy: 1 }, history: [] } } as unknown as PbxConfig, 1);
    expect((await pbx.authorization()).current).toBeNull();
  });
  it("revocar sin autorización no hace nada", async () => {
    const { pbx } = await kit();
    const r = await pbx.revokeAuthorization(1);
    expect(r).toMatchObject({ current: null, history: [] });
  });
  it("en simulación se puede aplicar sin autorización (solo se registra); en real, no sin ella", async () => {
    const sim = await kit();
    await sim.pbx.save(CASE, 1);
    await expect(sim.pbx.apply()).resolves.toBeTruthy();
    const live = await kit({ mode: "live", realActionsOpen: true });
    await live.pbx.save(CASE, 1);
    await expect(live.pbx.apply()).rejects.toThrow(/autorización del titular/);
    await live.pbx.authorize("Empresa Uno SL", 1);
    await expect(live.pbx.apply()).resolves.toBeTruthy();
    await live.pbx.revokeAuthorization(1);
    await expect(live.pbx.apply()).rejects.toThrow(/autorización del titular/);
  });
});
