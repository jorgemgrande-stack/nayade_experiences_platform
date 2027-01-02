/** La herramienta de voz completa, con el servicio y un almacén en memoria: lo que oiría el modelo. */
import { describe, expect, it } from "vitest";
import { KnowledgeService } from "../service";
import { runVoiceKnowledgeTool, VOICE_TOOL_CLARIFY, VOICE_TOOL_FALLBACK, VOICE_TOOL_LIMITS } from "../adapters/voiceTool";
import { ALL_KNOWLEDGE_FLAGS_OFF } from "../flags";
import { CORPUS } from "./corpus";

const store = { list: async () => CORPUS, legacy: async () => [], schema: async () => ({ ready: true, missing: [], legacyReady: true }) };
const svc = new KnowledgeService(store as never, () => 2);
const preguntar = (pregunta: string) => runVoiceKnowledgeTool({ assistantId: "asistente-1", args: { pregunta } }, { flags: { ...ALL_KNOWLEDGE_FLAGS_OFF, voice_tool: true }, resolveTenant: async () => svc });

describe("herramienta de voz con el corpus de evaluación", () => {
  it("una consulta genérica pide concretar, sin recomendar un sector", async () => {
    expect(await preguntar("Programa para gestionar mi empresa")).toBe(VOICE_TOOL_CLARIFY);
  });
  it("una variante coloquial recupera la solución del sector", async () => {
    expect(await preguntar("Tengo una empresa de masajes")).toContain("Care Net");
  });
  it("lo que no existe sigue sin inventarse", async () => {
    expect(await preguntar("¿Hacéis nóminas de paracaidismo?")).toBe(VOICE_TOOL_FALLBACK);
  });
  it("respeta el tope de caracteres y nunca entrega lo reservado", async () => {
    const texto = await preguntar("¿Me podéis hacer algún descuento?");
    expect(texto.length).toBeLessThanOrEqual(VOICE_TOOL_LIMITS.maxChars);
    expect(texto).not.toMatch(/CONFIDENCIAL|ENTRENAMIENTO/);
  });
});
