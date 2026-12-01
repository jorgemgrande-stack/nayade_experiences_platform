/**
 * Elephant Academy, capa A, paso R3: la fachada de eventos delega en las funciones actuales con los mismos argumentos, conserva
 * la condición de licencia de cada punto y la semántica de error (orderIncident propaga; los demás no lanzan si no lanza lo de
 * dentro), y los tres ficheros del Core que antes llamaban a Academy directamente ahora solo conocen la fachada.
 */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spy = vi.hoisted(() => {
  const calls: Array<[string, unknown[]]> = [];
  const state = { licensed: true, incidentError: null as Error | null };
  const f = (name: string, result?: unknown) => async (...args: unknown[]) => {
    calls.push([name, args]);
    if (name === "changeLearningAccessForOrder" && state.incidentError) throw state.incidentError;
    if (name === "learningLicensed") return state.licensed;
    return result;
  };
  return { calls, state, f };
});

vi.mock("./learningLicense", () => ({ learningLicensed: spy.f("learningLicensed") }));
vi.mock("./learningFlow", () => ({
  grantLearningFromOrder: spy.f("grantLearningFromOrder", { status: "granted" }),
  safeGrantAfterConfirm: spy.f("safeGrantAfterConfirm"),
  changeLearningAccessForOrder: spy.f("changeLearningAccessForOrder", { changed: 1, extensionsFlagged: 2 }),
}));
vi.mock("./learningExtensions", () => ({ applyExtensionsForOrder: spy.f("applyExtensionsForOrder", []) }));

import { academyEvents } from "./academy/events";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const names = () => spy.calls.map(([n]) => n);

describe("fachada de eventos de Academy (R3)", () => {
  beforeEach(() => {
    spy.calls.length = 0;
    spy.state.licensed = true;
    spy.state.incidentError = null;
  });

  it("orderPaid: con licencia concede por reglas y después aplica ampliaciones, con el pedido como argumento", async () => {
    await academyEvents.orderPaid("ORD-1");
    expect(names()).toEqual(["learningLicensed", "grantLearningFromOrder", "applyExtensionsForOrder"]);
    expect(spy.calls[1][1]).toEqual(["ORD-1"]);
    expect(spy.calls[2][1]).toEqual(["ORD-1"]);
  });

  it("orderPaid: sin licencia no concede, pero las ampliaciones se aplican igual (como antes de la fachada)", async () => {
    spy.state.licensed = false;
    await academyEvents.orderPaid("ORD-2");
    expect(names()).toEqual(["learningLicensed", "applyExtensionsForOrder"]);
  });

  it("editionConfirmed: con licencia pasa la inscripción y el actor tal cual; sin licencia no hace nada", async () => {
    const actor = { id: 7, name: "Gestora" };
    await academyEvents.editionConfirmed(55, actor);
    expect(names()).toEqual(["learningLicensed", "safeGrantAfterConfirm"]);
    expect(spy.calls[1][1]).toEqual([55, actor]);
    spy.calls.length = 0;
    spy.state.licensed = false;
    await academyEvents.editionConfirmed(56, actor);
    expect(names()).toEqual(["learningLicensed"]);
  });

  it("orderIncident: no consulta la licencia, devuelve el resultado real y propaga el error (el evento se reintenta)", async () => {
    const r = await academyEvents.orderIncident("ORD-3", "suspend", "Stripe: disputa abierta");
    expect(names()).toEqual(["changeLearningAccessForOrder"]);
    expect(spy.calls[0][1]).toEqual(["ORD-3", "suspend", "Stripe: disputa abierta"]);
    expect(r).toEqual({ changed: 1, extensionsFlagged: 2 });
    spy.state.incidentError = new Error("sin base");
    await expect(academyEvents.orderIncident("ORD-3", "revoke", "x")).rejects.toThrow("sin base");
  });

  it("los tres puntos del Core (H1-H4) solo conocen la fachada, y la fachada es el único fichero de academy/ que importa learningFlow", () => {
    for (const rel of ["server/shopOrdersDb.ts", "server/editionsDb.ts", "server/paymentsConnect/shopPort.ts"]) {
      const code = read(rel);
      expect(code, rel).toMatch(/academy\/events/);
      expect(code, rel).not.toMatch(/["']\.\.?\/(learningFlow|learningExtensions|learningLicense)["']/);
    }
    const events = read("server/academy/events.ts");
    expect(events).toMatch(/from "\.\.\/learningFlow"/);
    expect(events).toMatch(/import\("\.\.\/learningLicense"\)/);
    expect(events).toMatch(/import\("\.\.\/learningExtensions"\)/);
  });
});
