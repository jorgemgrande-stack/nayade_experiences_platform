import { describe, expect, it } from "vitest";
import { canApply, EMPTY_DRAFT, planChanges, validateDraft, type RoutingDraft } from "../../shared/phoneRouting";

const KNOWN = ["100", "101", "102", "103"];
const ok = (over: Partial<RoutingDraft> = {}): RoutingDraft => ({ ...EMPTY_DRAFT, first: { extensions: ["100", "101"], ringSeconds: 20, simultaneous: true }, elea: { enabled: true, extension: "103", ifFails: { action: "voicemail", destination: null } }, ...over });

describe("borrador de reparto", () => {
  it("el reparto objetivo (100+101 20 s → Elea 103) es válido", () => {
    expect(validateDraft(ok(), KNOWN)).toEqual([]);
  });
  it("detecta extensiones desconocidas, duplicadas, tiempos fuera de rango y Elea mezclada con el equipo", () => {
    const f = (d: RoutingDraft) => validateDraft(d, KNOWN).map((p) => `${p.field}:${p.code}`);
    expect(f(ok({ first: { extensions: ["100", "100"], ringSeconds: 20, simultaneous: true } }))).toContain("first.extensions:duplicate");
    expect(f(ok({ first: { extensions: ["999"], ringSeconds: 20, simultaneous: true } }))).toContain("first.extensions:unknown_extension");
    expect(f(ok({ first: { extensions: ["100"], ringSeconds: 2, simultaneous: true } }))).toContain("first.ringSeconds:range");
    expect(f(ok({ first: { extensions: ["100", "103"], ringSeconds: 20, simultaneous: true } }))).toContain("elea.extension:conflict");
    expect(f(ok({ schedule: { days: [1], from: "18:00", to: "09:00" } }))).toContain("schedule.time:range");
    expect(f(ok({ holidays: ["2026-02-30x"] }))).toContain("holidays:invalid");
  });
  it("si Elea falla debe haber alternativa segura; no se puede enviar fuera de horario a Elea si está apagada", () => {
    const f = (d: RoutingDraft) => validateDraft(d, KNOWN).map((p) => `${p.field}:${p.code}`);
    expect(f(ok({ elea: { enabled: true, extension: "103", ifFails: { action: "elea", destination: null } } }))).toContain("elea.ifFails:invalid");
    expect(f(ok({ elea: { enabled: false, extension: null, ifFails: { action: "voicemail", destination: null } }, offHours: { action: "elea", destination: null } }))).toContain("offHours.action:conflict");
    expect(f(ok({ noAnswer: { action: "extension", destination: null } }))).toContain("noAnswer.destination:required");
  });
  it("el plan marca como bloqueado lo que el proveedor no soporta verificado y no permite aplicar a medias", () => {
    const plan = planChanges(null, ok({ schedule: { days: [1, 2, 3], from: "10:00", to: "14:00" } }));
    expect(plan.find((c) => c.kind === "ring_first")).toMatchObject({ status: "blocked", reason: "unverified" });
    expect(plan.find((c) => c.kind === "schedule")).toMatchObject({ status: "blocked", reason: "no" });
    expect(canApply(plan)).toBe(false);
    expect(canApply(planChanges(ok(), ok()))).toBe(false); // sin cambios no hay nada que aplicar
  });
});
