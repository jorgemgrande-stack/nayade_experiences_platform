import { describe, expect, it } from "vitest";
import { NumbersService } from "./numbers";
import { EMPTY_PBX, PbxService, validatePbx, type PbxConfig } from "./pbx";
import { HOLDER, makeKit } from "./testkit";

const CASE: PbxConfig = {
  ...EMPTY_PBX, mainNumber: "+34910000011", greeting: { text: "Bienvenido a Empresa Uno" },
  extensions: [{ number: "101", name: "Ana" }, { number: "102", name: "Luis" }],
  groups: [{ id: "g1", name: "Atención", members: ["101", "102"], strategy: "roundrobin", ringSeconds: 20 }],
  fallback: { type: "voicemail", destination: null }, voiceTransfer: { destination: "101", message: "Te paso con una persona" },
};
async function kit() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  const n = new NumbersService(k.deps);
  await n.registerAccount(HOLDER);
  await n.orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { ...k, pbx: new PbxService(k.deps) };
}

describe("Centralita: caso completo (saludo, dos extensiones, grupo, sin respuesta)", () => {
  it("guarda, asigna el número a la centralita y aplica solo lo que la API permite", async () => {
    const { pbx, store, sim } = await kit();
    await pbx.save(CASE, 1);
    expect((await store.numberByE164("+34910000011"))!.assignments.map((a) => a.module)).toContain("pbx");
    const r = await pbx.apply();
    const by = (s: string) => r.filter((x) => x.item.startsWith(s));
    expect(by("Extensión").every((x) => x.state === "simulated")).toBe(true);
    expect(by("Grupo")[0].state).toBe("simulated");
    expect(by("Reparto")[0].state).toBe("pending_validation");
    expect(by("Si nadie")[0].state).toBe("simulated");
    expect(by("Saludo")[0].state).toBe("panel_only");
    expect(by("Horarios")[0].state).toBe("panel_only");
    expect(sim.ledger.filter((l) => l.op === "scenario")).toHaveLength(1);
    expect((await pbx.get()).appliedAt).not.toBeNull();
  });
  it("valida: extensiones repetidas, miembros inexistentes, desvío sin destino", () => {
    expect(validatePbx({ ...CASE, extensions: [...CASE.extensions, { number: "101", name: "X" }] }).join()).toMatch(/repetida/);
    expect(validatePbx({ ...CASE, groups: [{ ...CASE.groups[0], members: ["999"] }] }).join()).toMatch(/no existe/);
    expect(validatePbx({ ...CASE, fallback: { type: "phone", destination: "600" } }).join()).toMatch(/internacional/);
    expect(validatePbx(CASE)).toEqual([]);
  });
  it("el número principal debe ser activo y de la empresa", async () => {
    const { pbx } = await kit();
    await expect(pbx.save({ ...CASE, mainNumber: "+34999000000" }, 1)).rejects.toThrow(/principal/);
  });
  it("teléfono web: clave solo de extensiones de la centralita, marcada como simulada", async () => {
    const { pbx } = await kit();
    await pbx.save(CASE, 1);
    expect(await pbx.webPhoneKey("101", "000000")).toMatchObject({ simulated: true, validForHours: 72 });
    await expect(pbx.webPhoneKey("555")).rejects.toThrow(/centralita/);
  });
  it("sin número principal no se aplica", async () => {
    const { pbx } = await kit();
    await pbx.save({ ...CASE, mainNumber: null }, 1);
    await expect(pbx.apply()).rejects.toThrow(/número principal/);
  });
});

describe("destino humano de Voice", () => {
  it("se guarda como extensión existente o teléfono internacional y no pisa el resto de la centralita", async () => {
    const { pbx } = await kit();
    await pbx.save(CASE, 1);
    expect(await pbx.saveVoiceTransfer("+34600111222", "Te paso con una persona", 1)).toEqual({ destination: "+34600111222", message: "Te paso con una persona" });
    expect((await pbx.get()).config.groups).toHaveLength(1);
    await expect(pbx.saveVoiceTransfer("555", null, 1)).rejects.toThrow(/destino humano/);
    await expect(pbx.saveVoiceTransfer("102", null, 1)).resolves.toMatchObject({ destination: "102" });
  });
});
