import { describe, expect, it } from "vitest";
import { classifyAttendance, type AttendanceCall } from "../../shared/phoneAttendance";

const ctx = { aiExtension: "103", extensionNames: { "100": "Jorge (ordenador)", "101": "iPhone", "103": "Elea" } };
const call = (p: Partial<AttendanceCall> = {}): AttendanceCall => ({ direction: "in", state: "ended", from: "34600111222", disposition: null, answeredBy: null, extensions: [], attempts: [], ...p });

describe("classifyAttendance · quién atendió", () => {
  it("persona: contestó la 101", () => {
    const a = classifyAttendance(call({ disposition: "answered", answeredBy: "101", extensions: ["100", "101"], attempts: [{ extension: "100", outcome: "no answer" }, { extension: "101", outcome: "answered" }] }), ctx);
    expect(a).toMatchObject({ kind: "human", extension: "101", extensionName: "iPhone", confirmation: "provider" });
    expect(a.ringedExtensions).toEqual(["100", "101"]);
  });

  it("IA: la 103 contestó SIN vínculo → solo consta la extensión, no la conversación", () => {
    const a = classifyAttendance(call({ disposition: "answered", answeredBy: "103", extensions: ["100", "101", "103"] }), ctx);
    expect(a).toMatchObject({ kind: "ai", extension: "103", confirmation: "extension_only" });
  });

  it("IA con vínculo firme de Reception AI → confirmada", () => {
    const a = classifyAttendance(call({ disposition: "answered", answeredBy: "103" }), { ...ctx, aiLinked: true });
    expect(a).toMatchObject({ kind: "ai", confirmation: "vapi_linked" });
  });

  it("un vínculo de IA NO convierte en IA una llamada que contestó una persona", () => {
    const a = classifyAttendance(call({ disposition: "answered", answeredBy: "100" }), { ...ctx, aiLinked: true });
    expect(a.kind).toBe("human");
  });

  it("la respuesta consta aunque answeredBy no se rellenase: se lee del intento contestado", () => {
    const a = classifyAttendance(call({ disposition: "answered", attempts: [{ extension: "100", outcome: "answered" }] }), ctx);
    expect(a).toMatchObject({ kind: "human", extension: "100" });
  });

  it("perdida: nadie contestó ('no answer')", () => {
    expect(classifyAttendance(call({ disposition: "no answer", extensions: ["100", "101"] }), ctx)).toMatchObject({ kind: "missed", detail: "no answer" });
  });

  it("cancelada: el llamante colgó ('cancel'), también si había llegado a la 103", () => {
    expect(classifyAttendance(call({ disposition: "cancel", extensions: ["100"] }), ctx).kind).toBe("cancelled");
    expect(classifyAttendance(call({ disposition: "cancel", extensions: ["100", "103"] }), ctx).kind).toBe("cancelled");
  });

  it("rechazada: 'busy' sin pasar por la asistente", () => {
    expect(classifyAttendance(call({ disposition: "busy", extensions: ["100"] }), ctx)).toMatchObject({ kind: "rejected", detail: "busy" });
  });

  it("desvío fallido: llegó a la 103 y no se completó", () => {
    for (const disposition of ["no answer", "busy", "failed"]) {
      expect(classifyAttendance(call({ disposition, extensions: ["100", "101", "103"], attempts: [{ extension: "103", outcome: disposition }] }), ctx)).toMatchObject({ kind: "forward_failed", extension: "103" });
    }
  });

  it("fallo técnico de la cuenta: no es una llamada perdida", () => {
    expect(classifyAttendance(call({ disposition: "no money" }), ctx).kind).toBe("technical");
  });

  it("sin evidencia suficiente: terminada sin disposición, o contestada sin extensión", () => {
    expect(classifyAttendance(call({}), ctx)).toMatchObject({ kind: "unidentified", confirmation: "insufficient" });
    expect(classifyAttendance(call({ disposition: "answered" }), ctx)).toMatchObject({ kind: "unidentified", confirmation: "insufficient" });
  });

  it("en curso", () => {
    expect(classifyAttendance(call({ state: "ringing", extensions: ["100"] }), ctx).kind).toBe("ringing");
    expect(classifyAttendance(call({ state: "answered" }), ctx).kind).toBe("in_progress");
    expect(classifyAttendance(call({ state: "answered", answeredBy: "100" }), ctx)).toMatchObject({ kind: "human", extension: "100" });
  });

  it("saliente e interna no se presentan como atendidas", () => {
    expect(classifyAttendance(call({ direction: "out", from: "100", disposition: "answered" }), ctx)).toMatchObject({ kind: "outbound", extension: "100" });
    expect(classifyAttendance(call({ direction: "internal", answeredBy: "101" }), ctx).kind).toBe("internal");
  });

  it("la extensión de la asistente es un valor de la empresa, no del código", () => {
    const a = classifyAttendance(call({ disposition: "answered", answeredBy: "103" }), { aiExtension: "150" });
    expect(a.kind).toBe("human");
  });
});
