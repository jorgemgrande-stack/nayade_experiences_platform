// COM-11: actualizar las instrucciones tras activar la recepcionista: mismo asistente, herramientas presentes y ninguna llamada.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../shared/receptionAi";
import { applyAssistantForTenant, ELEA_PROFILE } from "./voiceElea";

const WEBHOOK = "https://qa.example/api/vapi/webhook";
const ID = "11111111-2222-4333-8444-555555555555";

function vapi() {
  const assistants: any[] = [];
  const calls: Array<{ method: string; path: string }> = [];
  const vault: Record<string, string> = { apiKey: "x".repeat(24), webhookSecret: "w".repeat(40) };
  const vapiFetch = async (url: string, init: any) => {
    const path = url.replace("https://api.vapi.ai", "");
    calls.push({ method: init.method, path });
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (init.method === "GET") return reply(assistants);
    const body = JSON.parse(init.body);
    if (init.method === "POST") { assistants.push({ ...body, id: ID }); return reply(assistants[0], 201); }
    assistants[0] = { ...assistants[0], ...body };
    return reply(assistants[0]);
  };
  const deps = {
    multi: () => true, tenantId: () => "big-elephant", webhookUrl: () => WEBHOOK,
    vault: () => ({ resolve: async () => ({ ...vault }), save: async (_p: string, v: Record<string, string>) => { Object.assign(vault, v); return { saved: Object.keys(v) }; } }),
    vapiFetch, beforeVapi: async () => undefined, allow: () => true, lastCall: async () => null, now: () => new Date(), newSecret: () => "s".repeat(40),
  } as any;
  return { deps, calls, assistants };
}

describe("COM-11: actualizar instrucciones", { timeout: 60_000 }, () => {
  it("modifica el mismo asistente con lo guardado y sus herramientas, sin tocar números ni llamar", async () => {
    const v = vapi();
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: async () => null });
    const settings = { ...DEFAULT_SETTINGS, enabled: true, assistantName: "Elea", greeting: "Hola, soy Elea.", leadEnabled: true, callbackEnabled: true, extraRules: "Sin citas el mismo día." };
    const r = await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: async () => ({ settings, knowledgeTool: true }) });
    await applyAssistantForTenant(v.deps, { id: 1 }, { toolExtras: async () => ({ settings, knowledgeTool: true }) });
    expect(r).toMatchObject({ created: false, assistantId: ID });
    expect(v.assistants).toHaveLength(1);
    expect(v.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(v.calls.every((c) => c.path.startsWith("/assistant"))).toBe(true);
    const live = v.assistants[0];
    expect(live.name).toBe(ELEA_PROFILE.name);
    expect(live.firstMessage).toBe("Hola, soy Elea.");
    expect(live.model.messages[0].content).toContain("Sin citas el mismo día.");
    expect(live.model.tools.length).toBeGreaterThanOrEqual(2);
  });
});
