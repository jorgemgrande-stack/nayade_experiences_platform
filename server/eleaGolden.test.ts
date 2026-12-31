/**
 * Equivalencia exacta del comportamiento histórico de Elea (big-elephant), con Knowledge desactivado. Fija el hash del prompt
 * y del cuerpo del asistente que se sincroniza con Vapi: cualquier cambio (accidental o por la integración con Knowledge)
 * rompe esta prueba y obliga a una decisión expresa y a una nueva aprobación de Jorge antes de sincronizar.
 * Última decisión expresa (31/12, Dirección): se retira la prohibición de informar de planes y precios.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildEleaAssistant, buildPrompt, ELEA_KNOWLEDGE, ELEA_PROFILE, eleaPreviewFor, receptionProfileFor } from "./voiceElea";
import { DEFAULT_SETTINGS } from "../shared/receptionAi";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("Elea histórica: hashes fijados", () => {
  it("prompt de sistema", () => {
    expect(sha(buildPrompt(ELEA_PROFILE))).toBe("34a9db048ef7c97f513b5cf98597defe887b0875202c5005eb04590f7ee84588");
  });
  it("conocimiento histórico", () => {
    expect(sha(ELEA_KNOWLEDGE)).toBe("889e60919038716eac34fb128be656e9e4b0592e0396a59c8ac02909fc7a45ad");
  });
  it("cuerpo del asistente (sin webhook ni secreto)", () => {
    expect(sha(JSON.stringify(buildEleaAssistant(ELEA_PROFILE)))).toBe("b8ecf7751d75e519908d4da8a3cc90800fdd16e7abc01235770eb57b1df7265d");
  });
  it("big-elephant resuelve exactamente el perfil histórico; la vista previa coincide byte a byte", async () => {
    const d = { tenantId: () => "big-elephant" };
    const off = { knowledge: { flags: { whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: false }, service: () => ({ forConsumer: async () => { throw new Error("no debe consultarse"); } }) as any } };
    expect(await receptionProfileFor(d, off)).toEqual(ELEA_PROFILE);
    expect(JSON.stringify(await eleaPreviewFor(d, off))).toBe(JSON.stringify(buildEleaAssistant(ELEA_PROFILE)));
  });
});

describe("Elea: instrucciones sin contradicciones con sus herramientas", () => {
  const settings = { ...DEFAULT_SETTINGS, enabled: true, leadEnabled: true, callbackEnabled: true };
  const promptWith = async (knowledgeTool: boolean) =>
    (await receptionProfileFor({ tenantId: () => "big-elephant" }, {
      knowledge: { flags: { whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: knowledgeTool } },
      toolExtras: async () => ({ settings, knowledgeTool }),
    })).systemPrompt!;

  it("ya no prohíbe informar de planes y precios", () => {
    expect(buildPrompt(ELEA_PROFILE)).not.toMatch(/tú no los das|los confirma el equipo comercial/i);
  });
  it("con conocimiento y solicitudes: consulta antes de responder y no niega las herramientas", async () => {
    const p = await promptWith(true);
    expect(p).toContain("consultar_conocimiento");
    expect(p).toContain("pide permiso");
    expect(p).not.toContain("No tienes herramientas para agendar citas ni enviar nada");
    expect(p).not.toContain("Usa SOLO la información de la sección «Conocimiento».");
    expect(p).not.toContain("No hagas un interrogatorio");
  });
  it("sin la herramienta de conocimiento no la menciona", async () => {
    expect(await promptWith(false)).not.toContain("consultar_conocimiento");
  });
});
