import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type ReceptionSettings } from "../shared/receptionAi";
import { assistantEvidence } from "./voiceReceptionStates";
import { ELEA_PROFILE, buildEleaAssistant, receptionProfileFor, type ToolExtras } from "./voiceElea";

const deps = { tenantId: () => "big-elephant" };
const settings = (over: Partial<ReceptionSettings> = {}): ReceptionSettings => ({ ...DEFAULT_SETTINGS, enabled: true, assistantName: "Elea", ...over });
const profile = (x: ToolExtras | null) => receptionProfileFor(deps, { toolExtras: async () => x });
const build = async (x: ToolExtras | null) => buildEleaAssistant({ ...(await profile(x)), webhookUrl: "https://qa.example/api/vapi/webhook", webhookSecret: "s".repeat(32) }) as any;
const names = (a: any) => (a.model.tools ?? []).map((t: any) => t.function?.name ?? t.type);
const transfer = { transferEnabled: true, transferNumber: "+34600111222" };
const consent = { transferConsent: "+34600111222" };

describe("herramientas activadas por la empresa en el asistente conectado", () => {
  it("sin nada activado, o con la recepcionista apagada, Elea es exactamente la de siempre", async () => {
    const same = buildEleaAssistant({ ...ELEA_PROFILE, webhookUrl: "https://qa.example/api/vapi/webhook", webhookSecret: "s".repeat(32) });
    for (const x of [null, { settings: settings(), knowledgeTool: false }, { settings: settings({ ...transfer, enabled: false }), knowledgeTool: true }]) {
      expect(await build(x)).toEqual(same);
    }
  });
  it("con la transferencia activada puede pasar la llamada, comprobando antes si hay equipo", async () => {
    const a = await build({ settings: settings(transfer), knowledgeTool: false, ...consent });
    expect(names(a)).toEqual(["comprobar_atencion_humana", "transferCall"]);
    expect(a.model.tools[0].server.url).toBe("https://qa.example/api/vapi/reception/tools");
    expect(a.model.messages[0].content).toContain("comprobar_atencion_humana");
  });
  it("activar la transferencia del chat no la pasa a la voz: hace falta aceptarla para ese número", async () => {
    for (const transferConsent of [null, "+34600999999"]) {
      expect((await build({ settings: settings(transfer), knowledgeTool: false, transferConsent })).model.tools).toBeUndefined();
      expect(names(await build({ settings: settings(transfer), knowledgeTool: true, transferConsent }))).toEqual(["consultar_conocimiento"]);
    }
  });
  it("si el número publicado ya no es el aceptado, las instrucciones constan como desactualizadas", async () => {
    const x = { settings: settings(transfer), knowledgeTool: false, ...consent };
    const live = { ...(await build(x)), analysisPlan: { structuredDataPlan: { enabled: true } } };
    const url = "https://qa.example/api/vapi/webhook";
    expect(assistantEvidence(live, url, await profile(x)).instructionsCurrent).toBe(true);
    const changed = { settings: settings({ ...transfer, transferNumber: "+34600333444" }), knowledgeTool: false, transferConsent: "+34600333444" };
    expect(assistantEvidence(live, url, await profile(changed)).instructionsCurrent).toBe(false);
  });
  it("nunca transfiere a un número propio (bucle)", async () => {
    const a = await build({ settings: settings(transfer), knowledgeTool: false, ownNumbers: ["+34600111222"], ...consent });
    expect(a.model.tools).toBeUndefined();
  });
  it("con el conocimiento por voz encendido puede consultarlo", async () => {
    expect(names(await build({ settings: settings(), knowledgeTool: true }))).toEqual(["consultar_conocimiento"]);
  });
});
