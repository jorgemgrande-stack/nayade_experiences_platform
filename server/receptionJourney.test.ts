import { describe, expect, it } from "vitest";
import { assistantAvailability, availabilityKind, journeySteps } from "../shared/receptionJourney";

const st = (m: Record<string, "yes" | "no" | "unknown"> = {}) => (id: string) => m[id] ?? "unknown";
const by = (i: Parameters<typeof journeySteps>[0]) => Object.fromEntries(journeySteps(i).map((s) => [s.id, s.status]));

describe("recorrido de activación en seis pasos", () => {
  it("empresa recién llegada: sin datos nada figura hecho; telefonía y conocimiento opcionales; empezar bloqueado", () => {
    expect(by({ keyOk: false, assistantOk: false, profileSaved: null, state: st() })).toEqual({ connect: "todo", personalize: "todo", knowledge: "optional", test: "blocked", telephony: "optional", start: "blocked" });
  });
  it("conectada y personalizada, sin probar: la prueba está disponible solo con evidencia; atender sigue bloqueado", () => {
    expect(by({ keyOk: true, assistantOk: true, profileSaved: true, state: st({ webTestAvailable: "yes" }) })).toMatchObject({ connect: "done", personalize: "done", test: "todo", start: "blocked" });
  });
  it("probada: «empezar a atender» pasa a pendiente de decisión, nunca a hecho por sí sola", () => {
    const r = by({ keyOk: true, assistantOk: true, profileSaved: true, state: st({ webTestAvailable: "yes", webConversation: "yes" }) });
    expect(r).toMatchObject({ test: "done", start: "todo" });
  });
  it("atención activa solo con la evidencia de que lo está", () => {
    expect(by({ keyOk: true, assistantOk: true, profileSaved: true, state: st({ webConversation: "yes", autoAttention: "yes" }) }).start).toBe("done");
    expect(by({ keyOk: true, assistantOk: true, profileSaved: true, state: st({ webConversation: "yes", autoAttention: "unknown" }) }).start).toBe("todo");
  });
  it("sin telefonía no hay incidencia: queda opcional; un destino SIP creado NO basta; hecho solo con llamada telefónica real atendida", () => {
    expect(by({ keyOk: true, assistantOk: true, profileSaved: false, state: st({ phoneTarget: "no" }) }).telephony).toBe("optional");
    expect(by({ keyOk: true, assistantOk: true, profileSaved: false, state: st({ phoneTarget: "yes" }) }).telephony).toBe("optional");
    expect(by({ keyOk: true, assistantOk: true, profileSaved: false, state: st({ phoneTarget: "yes", pbxIntegration: "yes" }) }).telephony).toBe("done");
  });
  it("el conocimiento nunca se marca hecho por nosotros; las claves de perfil pendientes de leer no cuentan como hechas", () => {
    expect(by({ keyOk: true, assistantOk: true, profileSaved: true, state: st() }).knowledge).toBe("optional");
    expect(by({ keyOk: true, assistantOk: true, profileSaved: null, state: st() }).personalize).toBe("todo");
  });
});

describe("indisponibilidad del asistente: motivo honesto, sin inventar lo que no se sabe", () => {
  const ok = { vapiAccount: "yes", assistant: "yes", webhookConfigured: "yes", phoneTarget: "yes", autoAttention: "yes" } as const;
  it("todo con evidencia → ok; cada carencia conocida da su motivo", () => {
    expect(assistantAvailability(st({ ...ok }))).toBe("ok");
    expect(assistantAvailability(st({ ...ok, vapiAccount: "no" }))).toBe("credentials");
    expect(assistantAvailability(st({ ...ok, assistant: "no" }))).toBe("assistant");
    expect(assistantAvailability(st({ ...ok, webhookConfigured: "no" }))).toBe("webhook");
    expect(assistantAvailability(st({ ...ok, phoneTarget: "no", pbxIntegration: "yes" }))).toBe("phone_unlinked");
    expect(assistantAvailability(st({ ...ok, autoAttention: "no" }))).toBe("automatic_off");
  });
  it("sin telefonía el destino no vinculado es opcional (informativo), no una incidencia", () => {
    expect(assistantAvailability(st({ ...ok, phoneTarget: "no" }))).toBe("phone_optional");
    expect(assistantAvailability(st({ ...ok, phoneTarget: "no", pbxIntegration: "no" }))).toBe("phone_optional");
    expect(availabilityKind("phone_optional")).toBe("info");
    expect(availabilityKind("phone_unlinked")).toBe("incident");
    expect(availabilityKind("automatic_off")).toBe("info");
    expect(availabilityKind("ok")).toBe("none");
  });
  it("sin evidencia suficiente no se afirma nada: unknown (Vapi caído, saldo, error SIP no se conocen desde aquí)", () => {
    expect(assistantAvailability(st())).toBe("unknown");
    expect(assistantAvailability(st({ ...ok, autoAttention: "unknown" }))).toBe("unknown");
  });
});
