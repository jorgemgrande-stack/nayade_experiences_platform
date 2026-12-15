/** Decisión estructurada de la IA de WhatsApp: contrato del esquema y lectura estricta de la salida del modelo. */
import { describe, expect, it } from "vitest";
import { AI_DECISION_SCHEMA, parseAiDecision } from "./whatsappCloud/aiDecision";

describe("esquema de la decisión", () => {
  it("modo estricto: solo «decision» (responder|derivar) y «reply», ambos obligatorios y sin campos extra", () => {
    const { schema, strict } = AI_DECISION_SCHEMA as { schema: any; strict: boolean };
    expect(strict).toBe(true);
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties).sort()).toEqual(["decision", "reply"]);
    expect(schema.required.sort()).toEqual(["decision", "reply"]);
    expect(schema.properties.decision.enum).toEqual(["respond", "handoff"]);
  });
});

describe("parseAiDecision", () => {
  it("responder con texto; el texto se limpia", () => {
    expect(parseAiDecision('{"decision":"respond","reply":"  Hola\\n\\n\\n\\nque tal  "}')).toMatchObject({ decision: "respond" });
    expect(parseAiDecision('{"decision":"respond","reply":"Abrimos a las 9."}')).toEqual({ decision: "respond", reply: "Abrimos a las 9." });
  });
  it("derivar ignora el texto de «reply»", () => {
    expect(parseAiDecision('{"decision":"handoff","reply":"lo que sea"}')).toEqual({ decision: "handoff" });
    expect(parseAiDecision('{"decision":"handoff","reply":""}')).toEqual({ decision: "handoff" });
  });
  it("acepta el JSON envuelto en un bloque de código", () => {
    expect(parseAiDecision('```json\n{"decision":"handoff","reply":""}\n```')).toEqual({ decision: "handoff" });
  });
  it.each([undefined, null, "", "   ", "hola", "[PERSONA]", "[]", "null", "42", '{"decision":"respond"}', '{"decision":"respond","reply":"   "}', '{"decision":"x","reply":"a"}', '{"reply":"a"}', '{"decision":"respond","reply":"a [PERSONA]"}'])("salida inválida → null: %j", (raw) => {
    expect(parseAiDecision(raw as string)).toBeNull();
  });
});
