/**
 * Conexión de Elea con Elephant Knowledge (banderas por empresa, apagadas por defecto). Servicio simulado: sin base de datos,
 * sin Vapi, sin consumos. Comprueba equivalencia con la bandera apagada, qué cambia (solo el bloque «Conocimiento») con ella
 * encendida, degradación segura y que el piloto de big-elephant no enciende nada en otras empresas.
 */
import { describe, expect, it } from "vitest";
import { buildEleaAssistant, buildPrompt, ELEA_KNOWLEDGE, ELEA_PROFILE, eleaPreviewFor, receptionProfileFor, type ProfileOptions } from "./voiceElea";
import { DEFAULT_SETTINGS } from "../shared/receptionAi";
import { sanitizeProfile } from "../shared/receptionProfile";

const FLAGS = (over: Record<string, boolean> = {}) => ({ whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: false, ...over });
const svc = (block: string, state = "ok") => () => ({ forConsumer: async () => ({ state, block, notes: [], sources: [], retrieval: null }) }) as any;
const BE = { tenantId: () => "big-elephant" };
const opts = (flags: Record<string, boolean>, service = svc("- Elephant Core: base de la plataforma (versión del servicio común)."), timeoutMs?: number): ProfileOptions => ({ knowledge: { flags: FLAGS(flags), service, timeoutMs } });

describe("Elea ↔ Knowledge", () => {
  it("bandera apagada: perfil, prompt y cuerpo idénticos al histórico", async () => {
    const p = await receptionProfileFor(BE, opts({ elea: false }));
    expect(p).toEqual(ELEA_PROFILE);
    expect(buildPrompt(p)).toBe(buildPrompt(ELEA_PROFILE));
    expect(JSON.stringify(buildEleaAssistant(p))).toBe(JSON.stringify(buildEleaAssistant(ELEA_PROFILE)));
  });

  it("bandera encendida: solo cambia la sección «Conocimiento»; identidad, reglas y estilo intactos", async () => {
    const p = await receptionProfileFor(BE, opts({ elea: true }));
    const before = buildPrompt(ELEA_PROFILE), after = buildPrompt(p);
    expect(after).not.toBe(before);
    const cut = (s: string) => s.slice(0, s.indexOf("Conocimiento:"));
    expect(cut(after)).toBe(cut(before)); // identidad, personalidad, reglas estrictas y cierre
    expect(after).toContain("versión del servicio común");
    for (const k of ["name", "company", "voiceId", "firstMessage", "endCallMessage", "personality", "language"] as const) expect(p[k]).toBe(ELEA_PROFILE[k]);
    expect(after).not.toContain(ELEA_KNOWLEDGE.slice(0, 40));
  });

  it.each([
    ["error del servicio", () => ({ forConsumer: async () => { throw new Error("caído"); } }) as any, undefined],
    ["sin evidencia (bloque vacío)", svc(""), undefined],
    ["estado de error", svc("texto", "error"), undefined],
    ["timeout", () => ({ forConsumer: () => new Promise(() => undefined) }) as any, 30],
  ])("%s con la bandera encendida: degrada al texto histórico, sin lanzar", async (_n, service, timeoutMs) => {
    const p = await receptionProfileFor(BE, opts({ elea: true }, service, timeoutMs));
    expect(buildPrompt(p)).toBe(buildPrompt(ELEA_PROFILE));
  });

  it("la bandera de otro consumidor (p. ej. reception) no cambia a Elea", async () => {
    expect(buildPrompt(await receptionProfileFor(BE, opts({ reception: true, whatsapp: true })))).toBe(buildPrompt(ELEA_PROFILE));
  });

  it("el piloto en big-elephant no activa nada en otras empresas: otra empresa con la bandera elea encendida sigue sin Elea", async () => {
    const other = { tenantId: () => "hotel-sol" };
    await expect(receptionProfileFor(other, { ...opts({ elea: true }), loader: { load: async () => null } })).rejects.toThrow(/pendiente de puesta en marcha/);
    const own = await receptionProfileFor(other, { ...opts({ elea: true }), loader: { load: async () => ({ settings: { ...DEFAULT_SETTINGS, assistantName: "Marta", updatedAt: "2026-12-26T10:00:00.000Z" }, profile: sanitizeProfile({}), company: "Hotel Sol", knowledgeBlock: "Desayuno 7-10." }) } });
    expect(JSON.stringify(own)).not.toMatch(/Elea|Big Elephant/);
    expect(own.knowledge).toBe("Desayuno 7-10.");
  });

  it("la vista previa con Knowledge encendido no llama a ningún proveedor y no incluye secretos", async () => {
    const prev = JSON.stringify(await eleaPreviewFor(BE, opts({ elea: true })));
    expect(prev).not.toMatch(/secret|apiKey|sip:/i);
  });
});
