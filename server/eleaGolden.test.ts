/**
 * Equivalencia exacta del comportamiento histórico de Elea (big-elephant), con Knowledge desactivado. Fija el hash del prompt
 * y del cuerpo del asistente que se sincroniza con Vapi: cualquier cambio (accidental o por la integración con Knowledge)
 * rompe esta prueba y obliga a una decisión expresa y a una nueva aprobación de Jorge antes de sincronizar.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildEleaAssistant, buildPrompt, ELEA_KNOWLEDGE, ELEA_PROFILE, eleaPreviewFor, receptionProfileFor } from "./voiceElea";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("Elea histórica: hashes fijados", () => {
  it("prompt de sistema", () => {
    expect(sha(buildPrompt(ELEA_PROFILE))).toBe("43f06a882efc98eddf973d2b8564df15dc07869b8610a1225f1c6c10e8f5aaf8");
  });
  it("conocimiento histórico", () => {
    expect(sha(ELEA_KNOWLEDGE)).toBe("145cbb310575162649d7775618ab904528c894d91e3710b216781aa843abdaf6");
  });
  it("cuerpo del asistente (sin webhook ni secreto)", () => {
    expect(sha(JSON.stringify(buildEleaAssistant(ELEA_PROFILE)))).toBe("3f7f809160e541230635629189f79534035333b61f4dc117f61421f82ad09785");
  });
  it("big-elephant resuelve exactamente el perfil histórico; la vista previa coincide byte a byte", async () => {
    const d = { tenantId: () => "big-elephant" };
    const off = { knowledge: { flags: { whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: false }, service: () => ({ forConsumer: async () => { throw new Error("no debe consultarse"); } }) as any } };
    expect(await receptionProfileFor(d, off)).toEqual(ELEA_PROFILE);
    expect(JSON.stringify(await eleaPreviewFor(d, off))).toBe(JSON.stringify(buildEleaAssistant(ELEA_PROFILE)));
  });
});
