import { describe, expect, it } from "vitest";
import { journeySteps } from "../shared/receptionJourney";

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
  it("sin telefonía contratada no hay incidencia: queda opcional; con destino listo, hecho", () => {
    expect(by({ keyOk: true, assistantOk: true, profileSaved: false, state: st({ phoneTarget: "no" }) }).telephony).toBe("optional");
    expect(by({ keyOk: true, assistantOk: true, profileSaved: false, state: st({ phoneTarget: "yes" }) }).telephony).toBe("done");
  });
  it("el conocimiento nunca se marca hecho por nosotros; las claves de perfil pendientes de leer no cuentan como hechas", () => {
    expect(by({ keyOk: true, assistantOk: true, profileSaved: true, state: st() }).knowledge).toBe("optional");
    expect(by({ keyOk: true, assistantOk: true, profileSaved: null, state: st() }).personalize).toBe("todo");
  });
});
