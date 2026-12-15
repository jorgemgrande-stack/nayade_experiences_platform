import { describe, it, expect } from "vitest";
import { currentStep, journey, type JourneyFacts } from "../../shared/zadarmaJourney";

const base: JourneyFacts = { activated: true, activationReason: null, accountPath: null, catalogViewed: false, registrationLinkIssued: false, contractedOnProvider: false, linked: false, numbersReady: false, numbersChecked: false, servicesSelected: 0, servicesAssigned: 0, servicesReady: 0, blockingIssues: 0 };
const states = (f: Partial<JourneyFacts>) => Object.fromEntries(journey({ ...base, ...f }).map((s) => [s.id, s.state]));

describe("recorrido de 10 pasos", () => {
  it("sin activar: bloqueado en el paso 1 con el motivo", () => {
    const j = journey({ ...base, activated: false, activationReason: "No está incluido en tu plan." });
    expect(j[0]).toMatchObject({ id: "activate", state: "blocked", note: "No está incluido en tu plan." });
    expect(j.slice(1).every((s) => s.state !== "current")).toBe(true);
  });
  it("empieza eligiendo cuenta", () => {
    expect(currentStep(journey(base))!.id).toBe("choose_account");
  });
  it("cuenta existente: no hay registro ni contratación; se explora el catálogo y se vincula", () => {
    const s = states({ accountPath: "existing" });
    expect(s).toMatchObject({ activate: "done", choose_account: "done", catalog: "current", register: "skipped", contract: "skipped", return: "skipped", link: "todo" });
    expect(states({ accountPath: "existing", catalogViewed: true }).link).toBe("current");
  });
  it("cuenta nueva: catálogo, registro con el enlace, contratación, vuelta y vinculación en ese orden", () => {
    let f: Partial<JourneyFacts> = { accountPath: "create" };
    expect(currentStep(journey({ ...base, ...f }))!.id).toBe("catalog");
    f = { ...f, catalogViewed: true };
    expect(currentStep(journey({ ...base, ...f }))!.id).toBe("register");
    f = { ...f, registrationLinkIssued: true };
    expect(currentStep(journey({ ...base, ...f }))!.id).toBe("contract");
    f = { ...f, contractedOnProvider: true };
    expect(states(f).return).toBe("done");
    expect(currentStep(journey({ ...base, ...f }))!.id).toBe("link");
  });
  it("vinculada: los pasos de registro quedan hechos y se sigue con números, servicios y estado", () => {
    const f = { accountPath: "create" as const, linked: true };
    expect(states(f)).toMatchObject({ register: "done", contract: "done", return: "done", catalog: "done", link: "done", sync_numbers: "current" });
    expect(states({ ...f, numbersChecked: true, numbersReady: true }).configure).toBe("current");
    expect(states({ ...f, numbersChecked: true, numbersReady: true, servicesSelected: 2, servicesAssigned: 2 }).status).toBe("current");
    const done = journey({ ...base, ...f, numbersChecked: true, numbersReady: true, servicesSelected: 2, servicesAssigned: 2, servicesReady: 2 });
    expect(done.every((s) => s.state === "done")).toBe(true);
    expect(currentStep(done)).toBeNull();
  });
  it("una incidencia que bloquea impide dar por buena la comprobación final", () => {
    expect(states({ accountPath: "existing", linked: true, numbersChecked: true, numbersReady: true, servicesSelected: 1, servicesAssigned: 1, servicesReady: 1, blockingIssues: 1 }).status).toBe("current");
  });
  it("solo hay un paso en curso a la vez", () => {
    for (const f of [{}, { accountPath: "create" as const }, { accountPath: "existing" as const, linked: true }]) {
      expect(journey({ ...base, ...f }).filter((s) => s.state === "current" || s.state === "blocked").length).toBeLessThanOrEqual(1);
    }
  });
});

import { FLOW_GROUPS, flowState } from "../../shared/zadarmaJourney";
describe("pasos de pantalla", () => {
  const f = (o: Partial<JourneyFacts>) => { const j = journey({ ...base, ...o }); return Object.fromEntries(FLOW_GROUPS.map((g) => [g.id, flowState(j, g.journey)])); };
  it("cubren los diez pasos una sola vez", () => {
    expect(FLOW_GROUPS.flatMap((g) => g.journey).sort()).toEqual([...journey(base).map((s) => s.id).filter((i) => i !== "activate")].sort());
  });
  it("cuenta existente: el registro no aplica y cuenta como hecho", () => {
    expect(f({ accountPath: "existing", catalogViewed: true })).toMatchObject({ cuenta: "done", catalogo: "done", registro: "done", vinculacion: "todo", numeros: "later" });
  });
  it("cuenta nueva: el registro queda pendiente tras el catálogo", () => {
    expect(f({ accountPath: "create", catalogViewed: true })).toMatchObject({ registro: "todo", vinculacion: "later" });
  });
});
