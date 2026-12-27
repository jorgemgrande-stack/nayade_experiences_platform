import { describe, expect, it } from "vitest";
import { defaultTarget, diffAgainstTarget, RoutingService } from "./routing";
import type { IvrScenarioInfo } from "./client";
import { makeKit } from "./testkit";

const sc = (over: Partial<IvrScenarioInfo>): IvrScenarioInfo => ({ id: "11", title: "Sin pulsar", pushButton: -1, first: [], second: [], secondDelay: null, third: [], thirdDelay: null, ...over });

describe("centralita efectiva: vista previa sin aplicar", () => {
  it("escenario igual al objetivo: todo «same»; distinto: señala cada diferencia", () => {
    const t = defaultTarget();
    expect(diffAgainstTarget([sc({ first: ["101", "100"], second: ["103"], secondDelay: 20 })], t).rows.every((r) => r.status === "same")).toBe(true);
    const d = diffAgainstTarget([sc({ first: ["100"], second: [], secondDelay: null })], t);
    expect(d.rows.map((r) => r.status)).toEqual(["different", "different", "different"]);
    expect(d.scenarioId).toBe("11");
  });
  it("sin lectura posible no se afirma nada (unknown) y sin escenario por defecto se dice distinto", () => {
    expect(diffAgainstTarget(null, defaultTarget()).rows.every((r) => r.status === "unknown")).toBe(true);
    expect(diffAgainstTarget([sc({ pushButton: 1 })], defaultTarget()).rows.every((r) => r.current === "—")).toBe(true);
  });
  it("en modo simulado la lectura real está cerrada (no toca nada)", async () => {
    const k = makeKit();
    await expect(new RoutingService(k.deps).effective()).rejects.toThrow();
  });
});

import { EMPTY_DRAFT, type RoutingDraft } from "../../shared/phoneRouting";
import { NumbersService } from "./numbers";
import { HOLDER } from "./testkit";

describe("borrador y aplicación controlada (laboratorio)", () => {
  const draft = (over: Partial<RoutingDraft> = {}): RoutingDraft => ({ ...EMPTY_DRAFT, first: { extensions: ["100", "101"], ringSeconds: 20, simultaneous: true }, elea: { enabled: true, extension: "103", ifFails: { action: "voicemail", destination: null } }, ...over });
  async function lab() {
    const k = makeKit();
    k.sim.scenario.registration = "created";
    await new NumbersService(k.deps).registerAccount(HOLDER);
    await k.store.savePbxConfig({ extensions: ["100", "101", "102", "103"].map((n) => ({ number: n, name: n })) }, null);
    return { ...k, svc: new RoutingService(k.deps) };
  }
  it("guarda el borrador interno sin tocar el proveedor, y rechaza uno no válido", async () => {
    const { svc, sim } = await lab();
    await svc.saveDraft(draft(), 7);
    expect((await svc.draft())!.updatedBy).toBe(7);
    expect(sim.ledger.filter((l) => l.op === "scenario_edit")).toHaveLength(0);
    await expect(svc.saveDraft(draft({ first: { extensions: ["999"], ringSeconds: 20, simultaneous: true } }), 7)).rejects.toThrow();
  });
  it("vista previa: con horarios el cambio queda bloqueado (el proveedor no los ofrece) y no se aplica nada", async () => {
    const { svc, sim } = await lab();
    const pv = await svc.preview(draft({ schedule: { days: [1, 2], from: "10:00", to: "14:00" } }));
    expect(pv.canApply).toBe(false);
    expect(pv.plan.find((c) => c.kind === "schedule")).toMatchObject({ status: "blocked", reason: "no" });
    await expect(svc.apply(draft({ schedule: { days: [1, 2], from: "10:00", to: "14:00" } }), 1)).rejects.toThrow();
    expect(sim.ledger.filter((l) => l.op === "scenario_edit")).toHaveLength(0);
  });
  it("aplicación en laboratorio: edita el escenario «sin pulsar» con 100+101 a 0 s y Elea tras 20 s", async () => {
    const { svc, sim } = await lab();
    sim.simMenus.push({ id: "m1", title: "Menú principal", active: true });
    sim.simScenarios.m1 = [{ id: "s11", title: "Sin pulsar", pushButton: -1, first: ["100"], second: [], secondDelay: null, third: [], thirdDelay: null }];
    const r = await svc.apply(draft(), 1);
    expect(r.numbers).toEqual([{ number: "100", delay: 0, duration: 20 }, { number: "101", delay: 0, duration: 20 }, { number: "103", delay: 20, duration: 30 }]);
    const eff = await svc.effective().catch(() => null);
    void eff; // en laboratorio la lectura real está cerrada
    expect((await sim.ivrScenarios("m1"))[0]).toMatchObject({ first: ["100", "101"], second: ["103"], secondDelay: 20 });
    expect(sim.ledger.filter((l) => l.op === "scenario_edit")).toHaveLength(1);
  });
});

import { pickMainMenu } from "./routing";
import { ELEA_DEFAULT_SECONDS, ELEA_TARGET_SECONDS, EMPTY_DRAFT, eleaSeconds, planChanges, validateDraft } from "../../shared/phoneRouting";

describe("menú principal y duración configurable del segundo tramo", () => {
  const sc = (id: string, pushButton: number) => ({ id, pushButton, title: null, first: [], second: [], secondDelay: null }) as never;
  it("no toma «el primero»: elige el único menú con escenario sin pulsar", () => {
    const menus = [{ id: "m1", active: true }, { id: "m2", active: true }];
    expect(pickMainMenu(menus, { m1: [sc("a", 1)], m2: [sc("b", -1)] })?.menu.id).toBe("m2");
  });
  it("con varios candidatos, el único activo; si sigue la duda, ninguno (no se escribe)", () => {
    expect(pickMainMenu([{ id: "m1", active: false }, { id: "m2", active: true }], { m1: [sc("a", -1)], m2: [sc("b", -1)] })?.menu.id).toBe("m2");
    expect(pickMainMenu([{ id: "m1", active: true }, { id: "m2", active: true }], { m1: [sc("a", -1)], m2: [sc("b", -1)] })).toBeNull();
    expect(pickMainMenu([{ id: "m1", active: true }], { m1: [sc("a", 1)] })).toBeNull();
  });
  it("el segundo tramo conserva 30 s por defecto y admite 60 s sin romper nada", () => {
    expect(ELEA_DEFAULT_SECONDS).toBe(30);
    expect(ELEA_TARGET_SECONDS).toBe(60);
    const base = { ...EMPTY_DRAFT, first: { extensions: ["100", "101"], ringSeconds: 20, simultaneous: true }, elea: { ...EMPTY_DRAFT.elea, enabled: true, extension: "103" } };
    expect(eleaSeconds(base)).toBe(30);
    const sixty = { ...base, elea: { ...base.elea, ringSeconds: 60 } };
    expect(eleaSeconds(sixty)).toBe(60);
    expect(validateDraft(sixty, ["100", "101", "103"])).toEqual([]);
    expect(validateDraft({ ...base, elea: { ...base.elea, ringSeconds: 3 } }, ["100", "101", "103"]).map((p) => p.field)).toContain("elea.ringSeconds");
    expect(planChanges(base, sixty).length).toBeGreaterThan(0);
    expect(planChanges(base, { ...base })).toEqual([]);
  });
});
