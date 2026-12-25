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
