import { describe, expect, it } from "vitest";
import { aiFollowupTarget, toAiResult, zadarmaCommercialLookup } from "./voiceCallLinkDb";

const row = (over: Record<string, unknown> = {}) => ({
  id: 1, vapiCallId: "v-1", linkState: "linked", startedAt: new Date("2026-12-25T10:00:00Z"), endedAt: new Date("2026-12-25T10:01:00Z"), durationSeconds: 60,
  endedReason: "customer-ended-call", summary: "Consulta comercial", customerName: "Ana", linkedLeadId: null, phoneNumber: "+34600111222",
  structuredData: { reason: "Quiere información de Phone", callbackRequested: true }, rawPayload: { message: { cost: 0.07, transcript: "NO" } }, ...over,
}) as any;

describe("resultado de IA que consume Phone", () => {
  it("devuelve motivo, devolución y coste sin transcripción", () => {
    const r = toAiResult(row());
    expect(r).toMatchObject({ reason: "Quiere información de Phone", callbackRequested: true, costUsd: 0.07, durationSeconds: 60, summary: "Consulta comercial" });
    expect(JSON.stringify(r)).not.toContain("transcript");
  });
  it("sin análisis estructurado no inventa nada", () => {
    expect(toAiResult(row({ structuredData: null, rawPayload: null }))).toMatchObject({ reason: null, callbackRequested: null, costUsd: null });
  });
});

describe("lectura del historial telefónico (solo lectura)", () => {
  const store = {
    call: async (k: string) => (k === "pbx-1" ? ({ key: "pbx-1" } as any) : null),
    calls: async () => [
      { key: "a", direction: "in", from: "+34 600 111 222", startedAt: "2026-12-25T10:00:05Z" },
      { key: "b", direction: "in", from: "600111222", startedAt: "2026-12-25T10:30:00Z" },
      { key: "c", direction: "out", from: "600111222", startedAt: "2026-12-25T10:00:01Z" },
      { key: "d", direction: "in", from: "611999888", startedAt: "2026-12-25T10:00:02Z" },
      { key: "e", direction: "in", from: "+34 600 111 222", startedAt: "2026-12-25T10:00:10Z", answeredBy: "101" },
      { key: "f", direction: "in", from: "+34 600 111 222", startedAt: "2026-12-25T10:00:20Z", answeredBy: "103" },
    ] as any,
  };
  it("busca candidatas por número y ventana, solo entrantes", async () => {
    const l = zadarmaCommercialLookup(store as any);
    expect(await l.exists("pbx-1")).toBe(true);
    expect(await l.exists("otra-empresa")).toBe(false);
    const c = await l.candidates({ number: "+34600111222", around: new Date("2026-12-25T10:00:00Z"), windowSeconds: 120 });
    // «e» la contestó una persona (101): no puede ser una conversación de la asistente. «f» la contestó la 103: sí es candidata.
    expect(c.map((x) => x.pbxCallId)).toEqual(["a", "f"]);
  });
});

describe("seguimiento comercial de las llamadas atendidas por la asistente", () => {
  const base = { vapiCallId: "v1", pbxCallId: "pbx-1", linkState: "linked", structuredData: { callbackRequested: true }, rawPayload: null } as any;
  it("vínculo firme + devolución pedida → pendiente en la llamada comercial", () => {
    expect(aiFollowupTarget(base)).toBe("pbx-1");
    expect(aiFollowupTarget({ ...base, structuredData: { devolverLlamada: true } })).toBe("pbx-1");
  });
  it("sin vínculo firme no se abre nada, aunque pidan devolución", () => {
    for (const linkState of ["pending", "ambiguous", "not_applicable"]) expect(aiFollowupTarget({ ...base, linkState })).toBeNull();
    expect(aiFollowupTarget({ ...base, pbxCallId: null })).toBeNull();
  });
  it("sin petición expresa tampoco: ni falso, ni ausente, ni texto", () => {
    for (const structuredData of [{ callbackRequested: false }, {}, null, { callbackRequested: "sí" }]) expect(aiFollowupTarget({ ...base, structuredData })).toBeNull();
  });
});

describe("vínculo inferido visible en el resultado de IA", () => {
  it("toAiResult expone el método para que Phone lo marque como inferido", () => {
    expect(toAiResult(row({ linkMethod: "inferred" } as any)).linkMethod).toBe("inferred");
    expect(toAiResult(row({ linkMethod: "pbx_call_id" } as any)).linkMethod).toBe("pbx_call_id");
    expect(toAiResult(row()).linkMethod ?? null).toBeNull();
  });
});

describe("transferencia de Elea a una persona (detalle de llamada)", () => {
  it("solo el motivo de fin de transferencia de Vapi marca «transferida»; nada más", async () => {
    const { endedWithTransfer } = await import("./voiceCallLinkDb");
    expect(endedWithTransfer("assistant-forwarded-call")).toBe(true);
    expect(endedWithTransfer(" Assistant-Forwarded-Call ")).toBe(true);
    for (const x of ["customer-ended-call", "assistant-ended-call", "silence-timed-out", "", null, undefined]) expect(endedWithTransfer(x as any)).toBe(false);
  });
});
