/**
 * Equivalencia exacta del comportamiento histórico de Elea (big-elephant), con Knowledge desactivado. Fija el hash del prompt (actualizado el 02/01/2027: se corrigió la definición de Elephant Net)
 * y del cuerpo del asistente que se sincroniza con Vapi: cualquier cambio (accidental o por la integración con Knowledge)
 * rompe esta prueba y obliga a una decisión expresa y a una nueva aprobación de Jorge antes de sincronizar.
 * Decisión expresa (31/12, Dirección): se retira la prohibición de informar de planes y precios.
 * Última (1/1/2027, Dirección): el dato «callbackRequested» del análisis exige que pidan expresamente que les llamen. El
 * prompt no cambia; del cuerpo del asistente solo cambia esa descripción.
 * 02/01/2027 (autorización de Dirección): en el prompt, Elephant Net pasa a definirse como las soluciones por sector. Es la
 * única diferencia respecto a los hashes anteriores (comprobado reponiendo las dos líneas antiguas).
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildEleaAssistant, buildPrompt, ELEA_KNOWLEDGE, ELEA_PROFILE, eleaPreviewFor, receptionProfileFor } from "./voiceElea";
import { DEFAULT_SETTINGS } from "../shared/receptionAi";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("Elea histórica: hashes fijados", () => {
  it("prompt de sistema", () => {
    expect(sha(buildPrompt(ELEA_PROFILE))).toBe("78fb1b014a043c2a8f2865a9e09547e3b0c7ea3011ef2617d10b59dd80562021");
  });
  it("conocimiento histórico", () => {
    expect(sha(ELEA_KNOWLEDGE)).toBe("deeeca16653a7265558821e5668bcd57f7737883750eec360c262d8b9885d196");
  });
  it("cuerpo del asistente (sin webhook ni secreto)", () => {
    expect(sha(JSON.stringify(buildEleaAssistant(ELEA_PROFILE)))).toBe("540bfba54455d5f2b772746b9a94a9efb4e7f4acb2ad7adec48598d618614bc3");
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

describe("guía de comportamiento en la voz de Elea", () => {
  const d = { tenantId: () => "big-elephant" };
  const none = async () => null;

  it("apagada: las instrucciones son idénticas; encendida: solo se añade la guía", async () => {
    const base = await receptionProfileFor(d, { toolExtras: none, behaviourGuide: none });
    expect(base).toEqual(ELEA_PROFILE);
    const guided = await receptionProfileFor(d, { toolExtras: none, behaviourGuide: async () => "SYNTH-GUIA pregunta primero" });
    const { systemPrompt, ...rest } = guided;
    expect(rest).toEqual(ELEA_PROFILE);
    expect(systemPrompt!.startsWith(`${buildPrompt(ELEA_PROFILE)}\n\n# Guía de comportamiento`)).toBe(true);
    expect(systemPrompt!.endsWith("SYNTH-GUIA pregunta primero")).toBe(true);
  });
});
