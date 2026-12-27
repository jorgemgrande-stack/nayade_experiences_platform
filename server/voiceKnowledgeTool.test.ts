import { describe, expect, it } from "vitest";
import { runVoiceKnowledgeTool, VOICE_TOOL_FALLBACK } from "./knowledge/adapters/voiceTool";
import { tenantOfAssistant, voiceToolWiring, type AssistantOwnerDeps } from "./voiceKnowledgeTool";

const A_ID = "aaaaaaaa-1111-4222-8333-444444444444";
const B_ID = "bbbbbbbb-1111-4222-8333-444444444444";
const flags = (on: boolean) => ({ whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: on });
const entry = (answer: string) => ({ state: "ok", block: answer, notes: [], sources: [], retrieval: { hits: [{ entry: { answer, content: null } }] } });
const ownerOf = (tenant: string, ids: string[]): AssistantOwnerDeps => ({ currentTenant: () => tenant, ownAssistantIds: async () => ids });

describe("herramienta de voz: el asistente solo vale para su empresa", () => {
  it("reconoce el asistente propio y rechaza ajenos, inventados o con formato inválido", async () => {
    const o = ownerOf("hotel-sol", [A_ID]);
    expect(await tenantOfAssistant(A_ID, o)).toBe("hotel-sol");
    for (const bad of [B_ID, "", "x", null, undefined, 12, "../../etc", `${A_ID}; DROP`]) expect(await tenantOfAssistant(bad, o)).toBeNull();
    expect(await tenantOfAssistant(A_ID, { currentTenant: () => "", ownAssistantIds: async () => [A_ID] })).toBeNull();
    expect(await tenantOfAssistant(A_ID, { currentTenant: () => "x", ownAssistantIds: async () => { throw new Error("db"); } })).toBeNull();
  });

  it("dos empresas: cada una solo consulta SU conocimiento; el asistente de la otra no abre nada", async () => {
    const services: Record<string, () => any> = {
      "hotel-sol": () => ({ forConsumer: async () => entry("Desayuno de 7 a 10.") }),
      "escuela-esqui": () => ({ forConsumer: async () => entry("Clases desde los 4 años.") }),
    };
    const run = (current: string, ownIds: string[], assistantId: string, on = true) =>
      runVoiceKnowledgeTool({ assistantId, args: { pregunta: "¿qué ofrecéis?" } }, voiceToolWiring(ownerOf(current, ownIds), async () => flags(on), (t) => services[t]() as any) as any);
    expect(await run("hotel-sol", [A_ID], A_ID)).toBe("Desayuno de 7 a 10.");
    expect(await run("escuela-esqui", [B_ID], B_ID)).toBe("Clases desde los 4 años.");
    // el asistente de A usado en el contexto de B (o al revés): respuesta fija, sin datos
    expect(await run("escuela-esqui", [B_ID], A_ID)).toBe(VOICE_TOOL_FALLBACK);
    expect(await run("hotel-sol", [A_ID], B_ID)).toBe(VOICE_TOOL_FALLBACK);
    // bandera de la empresa apagada → respuesta fija aunque el asistente sea propio
    expect(await run("hotel-sol", [A_ID], A_ID, false)).toBe(VOICE_TOOL_FALLBACK);
  });

  it("el modelo no puede elegir empresa: tenant/empresa en los argumentos se ignoran", async () => {
    const w = voiceToolWiring(ownerOf("hotel-sol", [A_ID]), async () => flags(true), (t) => ({ forConsumer: async () => entry(`datos de ${t}`) }) as any);
    const r = await runVoiceKnowledgeTool({ assistantId: A_ID, args: { pregunta: "hola", tenant: "big-elephant", empresa: "big-elephant" } }, w as any);
    expect(r).toBe("datos de hotel-sol");
  });

  it("un fallo al leer banderas o servicio degrada a la respuesta fija", async () => {
    const w = voiceToolWiring(ownerOf("hotel-sol", [A_ID]), async () => { throw new Error("db"); }, () => { throw new Error("x"); });
    expect(await runVoiceKnowledgeTool({ assistantId: A_ID, args: { pregunta: "hola" } }, w as any)).toBe(VOICE_TOOL_FALLBACK);
  });
});
