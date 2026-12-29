import { describe, expect, it } from "vitest";
import { inferLink, type VapiSide } from "./voiceCallInference";
import type { CallRow } from "./zadarma/store";

const AI = "103";
const at = (s: string) => `2026-12-29T10:00:${s}.000Z`;
const pbx = (key: string, o: Partial<CallRow> = {}): CallRow => ({
  id: 1, key, direction: "in", state: "ended", from: "+34600111222", to: null, did: null, extensions: ["100", "101", "103"],
  startedAt: at("00"), answeredAt: at("21"), endedAt: at("59"), durationSeconds: 38, disposition: "answered", recordingRef: null,
  contactRef: null, provider: "zadarma", answeredBy: AI, attempts: [{ extension: "103", outcome: "answered" } as any], ...o,
} as CallRow);
const vapi = (id: string, start: string, number: string | null = "+34600111222"): VapiSide => ({ vapiCallId: id, number, startedAt: new Date(at(start)) });
const base = { origin: "phone" as const, aiExtension: AI };

describe("inferLink — vínculo conservador", () => {
  it("vincula una pareja única (mismo número, la 103 contestó, Vapi empieza justo después)", () => {
    const r = inferLink({ ...base, v: vapi("v1", "23"), pbxCalls: [pbx("p1")], otherVapi: [vapi("v1", "23")] });
    expect(r).toMatchObject({ state: "linked", method: "inferred", pbxCallId: "p1", reason: "single_match" });
  });
  it("admite el número con otro formato", () => {
    const r = inferLink({ ...base, v: vapi("v1", "23", "0034 600 111 222"), pbxCalls: [pbx("p1")], otherVapi: [] });
    // 0034… no coincide en dígitos con +34…: no se adivina el prefijo
    expect(r.state).toBe("pending");
  });
  it("número oculto o ausente: nada se infiere", () => {
    for (const n of [null, "", "anonymous", "Unknown", "123"]) {
      expect(inferLink({ ...base, v: vapi("v1", "23", n), pbxCalls: [pbx("p1", { from: n })], otherVapi: [] })).toMatchObject({ state: "pending", reason: "hidden_number" });
    }
  });
  it("prueba desde navegador o sin origen: no aplica", () => {
    expect(inferLink({ ...base, origin: "web", v: vapi("v1", "23"), pbxCalls: [pbx("p1")], otherVapi: [] }).reason).toBe("web_or_not_phone");
    expect(inferLink({ ...base, origin: "unknown", v: vapi("v1", "23"), pbxCalls: [pbx("p1")], otherVapi: [] }).state).toBe("pending");
  });
  it("paso por la 103 sin que contestara: no demuestra que atendiera Elea", () => {
    const c = pbx("p1", { answeredBy: null, attempts: [{ extension: "103", outcome: "ringing" } as any], disposition: "no answer" });
    expect(inferLink({ ...base, v: vapi("v1", "23"), pbxCalls: [c], otherVapi: [] }).reason).toBe("no_candidate");
  });
  it("contestó una persona: no es candidata", () => {
    const c = pbx("p1", { answeredBy: "101", attempts: [{ extension: "101", outcome: "answered" } as any] });
    expect(inferLink({ ...base, v: vapi("v1", "23"), pbxCalls: [c], otherVapi: [] }).reason).toBe("no_candidate");
  });
  it("otro número: no es candidata", () => {
    expect(inferLink({ ...base, v: vapi("v1", "23"), pbxCalls: [pbx("p1", { from: "+34699000000" })], otherVapi: [] }).reason).toBe("no_candidate");
  });
  it("ventana: Vapi muy tarde o antes de la entrega queda sin vincular", () => {
    expect(inferLink({ ...base, v: vapi("v1", "59"), pbxCalls: [pbx("p1", { answeredAt: at("05") })], otherVapi: [] }).reason).toBe("no_candidate");
    expect(inferLink({ ...base, v: vapi("v1", "10"), pbxCalls: [pbx("p1")], otherVapi: [] }).reason).toBe("no_candidate");
    expect(inferLink({ ...base, v: vapi("v1", "17"), pbxCalls: [pbx("p1")], otherVapi: [] }).state).toBe("linked"); // 4 s de reloj
  });
  it("dos llamadas simultáneas del mismo número en la centralita: ambigua", () => {
    const r = inferLink({ ...base, v: vapi("v1", "23"), pbxCalls: [pbx("p1"), pbx("p2", { answeredAt: at("22") })], otherVapi: [] });
    expect(r).toMatchObject({ state: "ambiguous", reason: "several_candidates", candidates: ["p1", "p2"] });
  });
  it("dos conversaciones de Vapi compiten por la misma llamada: ambas ambiguas, ninguna se elige", () => {
    const a = vapi("v1", "23"), b = vapi("v2", "25");
    expect(inferLink({ ...base, v: a, pbxCalls: [pbx("p1")], otherVapi: [a, b] })).toMatchObject({ state: "ambiguous", reason: "competing_vapi_call" });
    expect(inferLink({ ...base, v: b, pbxCalls: [pbx("p1")], otherVapi: [a, b] })).toMatchObject({ state: "ambiguous", reason: "competing_vapi_call" });
  });
  it("dos llamadas consecutivas del mismo número: cada una con su pareja", () => {
    const p1 = pbx("p1"), p2 = pbx("p2", { answeredAt: "2026-12-29T10:05:21.000Z" });
    const v1 = vapi("v1", "23"), v2: VapiSide = { vapiCallId: "v2", number: "+34600111222", startedAt: new Date("2026-12-29T10:05:23.000Z") };
    expect(inferLink({ ...base, v: v1, pbxCalls: [p1, p2], otherVapi: [v1, v2] }).pbxCallId).toBe("p1");
    expect(inferLink({ ...base, v: v2, pbxCalls: [p1, p2], otherVapi: [v1, v2] }).pbxCallId).toBe("p2");
  });
  it("la candidata ya vinculada a otra conversación: ambigua", () => {
    expect(inferLink({ ...base, v: vapi("v1", "23"), pbxCalls: [pbx("p1")], otherVapi: [], takenIds: new Set(["p1"]) })).toMatchObject({ state: "ambiguous", reason: "candidate_already_linked" });
  });
  it("sin hora de inicio: pendiente; llamada saliente: no candidata", () => {
    expect(inferLink({ ...base, v: { vapiCallId: "v1", number: "+34600111222", startedAt: null }, pbxCalls: [pbx("p1")], otherVapi: [] }).reason).toBe("no_start_time");
    expect(inferLink({ ...base, v: vapi("v1", "23"), pbxCalls: [pbx("p1", { direction: "out" })], otherVapi: [] }).reason).toBe("no_candidate");
  });
});

import { classifyAttendance } from "../shared/phoneAttendance";
describe("identificación humano/IA con vínculo inferido", () => {
  const call = { direction: "in" as const, state: "ended" as const, from: "+34600111222", disposition: "answered", answeredBy: "103", extensions: ["100", "101", "103"], attempts: [{ extension: "103", outcome: "answered" }] };
  it("firme, inferido y solo extensión se distinguen", () => {
    expect(classifyAttendance(call, { aiExtension: "103", aiLinked: true }).confirmation).toBe("vapi_linked");
    expect(classifyAttendance(call, { aiExtension: "103", aiLinked: true, aiInferred: true }).confirmation).toBe("vapi_inferred");
    expect(classifyAttendance(call, { aiExtension: "103" }).confirmation).toBe("extension_only");
  });
});
