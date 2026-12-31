import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, customerNumber, outcomeFromCallReport, type ReceptionSettings } from "../shared/receptionAi";
import { scrubVapiPayload } from "./vapiPrivacy";
import { aiFollowupTarget, unattendedAiCalls } from "./voiceCallLinkDb";
import { keepHandled } from "./voiceCallLink";
import { assistantEvidence } from "./voiceReceptionStates";
import { ELEA_PROFILE, buildEleaAssistant, receptionProfileFor, type ToolExtras } from "./voiceElea";

const deps = { tenantId: () => "big-elephant" };
const settings = (over: Partial<ReceptionSettings> = {}): ReceptionSettings => ({ ...DEFAULT_SETTINGS, enabled: true, assistantName: "Elea", leadEnabled: false, callbackEnabled: false, ...over });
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
  it("con la recepcionista activada, la voz usa el saludo, el tono, el negocio, el horario y las indicaciones guardados", async () => {
    const own = settings({ greeting: "Hola, soy Elea. ¿En qué te ayudo?", tone: "formal", businessSummary: "Gestión comercial.", openingHours: "Todos los días.", extraRules: "Una pregunta\ncada vez." });
    const a = await build({ settings: own, knowledgeTool: false });
    expect(a.firstMessage).toBe("Hola, soy Elea. ¿En qué te ayudo?");
    const text = a.model.messages[0].content;
    for (const t of ["formal y cortés", "Negocio: Gestión comercial.", "Horario de apertura: Todos los días.", "Indicaciones: Una pregunta cada vez.", "Reglas estrictas:"]) expect(text).toContain(t);
    expect(a.name).toBe(ELEA_PROFILE.name);
    expect((await build({ settings: { ...own, enabled: false }, knowledgeTool: false })).firstMessage).toBe(ELEA_PROFILE.firstMessage);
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
  it("puede pasar por SIP a una extensión de personas, nunca a la de la asistente", async () => {
    const a = await build({ settings: settings(transfer), knowledgeTool: false, transferConsent: "sip:101@pbx.zadarma.com" });
    const d = a.model.tools.find((t: any) => t.type === "transferCall").destinations[0];
    expect(d).toMatchObject({ type: "sip", sipUri: "sip:101@pbx.zadarma.com", transferPlan: { mode: "blind-transfer", sipVerb: "refer" } });
    expect(d.number).toBeUndefined();
    expect((await build({ settings: settings(transfer), knowledgeTool: false, transferConsent: "sip:103@pbx.zadarma.com" })).model.tools).toBeUndefined();
  });
  it("un fallo no consta como derivada ni identifica a un número propio u oculto como cliente", () => {
    expect(outcomeFromCallReport("open", "call.forwarding.no-answer", 40)).toBe("unresolved");
    expect(outcomeFromCallReport("open", "call.in-progress.error-transfer-failed", 40)).toBe("unresolved");
    expect(outcomeFromCallReport("open", "assistant-forwarded-call", 40)).toBe("derived");
    expect(customerNumber("+34900000000", ["+34 900 000 000"])).toBeNull();
    for (const n of ["anonymous", "103", ""]) expect(customerNumber(n)).toBeNull();
    expect(customerNumber("+34600111222", ["+34900000000"])).toBe("+34600111222");
  });
  it("una llamada de IA fallida y sin vincular queda visible una vez, sin número propio, hasta que se revisa", () => {
    const row = (o: any) => ({ vapiCallId: "v1", callOrigin: "phone", status: "ended", linkState: "pending", linkEvidence: null, endedReason: "pipeline-error-openai", durationSeconds: 40, phoneNumber: "+34900000000", startedAt: null, endedAt: null, structuredData: null, rawPayload: null, ...o });
    const own = ["+34900000000"];
    expect(unattendedAiCalls([row({})], own)).toEqual([expect.objectContaining({ vapiCallId: "v1", phoneNumber: null })]);
    expect(unattendedAiCalls([row({ linkState: "ambiguous", phoneNumber: "+34600111222" })], own)[0].phoneNumber).toBe("+34600111222");
    for (const o of [{ linkState: "linked" }, { callOrigin: "web" }, { status: "in-progress" }, { endedReason: "customer-ended-call" }, { linkEvidence: { reason: "x", handled: { at: "2026-12-31", by: 1 } } }]) expect(unattendedAiCalls([row(o)], own)).toEqual([]);
  });
  it("lo ya revisado sobrevive a un recálculo del vínculo y no abre un segundo pendiente", () => {
    const handled = { at: "2026-12-31", by: 1 };
    expect(keepHandled({ reason: "a", handled }, { reason: "single_match" })).toEqual({ reason: "single_match", handled });
    expect(keepHandled(null, null)).toBeNull();
    const linked = { linkState: "linked", pbxCallId: "pbx-1", endedReason: "pipeline-error-openai", structuredData: null, rawPayload: null, vapiCallId: "v1" } as any;
    expect(aiFollowupTarget(linked)).toBe("pbx-1");
    expect(aiFollowupTarget({ ...linked, linkEvidence: { reason: "x", handled } })).toBeNull();
  });
  it("terminar sin error no da la consulta por resuelta", () => {
    expect(outcomeFromCallReport("open", "customer-ended-call", 95)).toBe("review");
    expect(outcomeFromCallReport("open", "customer-ended-call", 4)).toBe("unresolved");
  });
  it("no se guardan las cabeceras SIP, solo su identificador", () => {
    const out: any = scrubVapiPayload({ message: { call: { phoneCallProviderDetails: { sip: { headers: { "X-CID": "abc123-def@sip", From: "<sip:+34600111222@x>" }, invite: "INVITE sip:..." } } } } });
    expect(out.message.call).toEqual({ sipCid: "abc123-def@sip" });
  });
  it("nunca transfiere a un número propio (bucle)", async () => {
    const a = await build({ settings: settings(transfer), knowledgeTool: false, ownNumbers: ["+34600111222"], ...consent });
    expect(a.model.tools).toBeUndefined();
  });
  it("con centralita propia (entrada SIP) no publica la transferencia aunque estuviera aceptada: ofrece devolver la llamada", async () => {
    for (const transferConsent of ["+34600111222", "sip:101@pbx.zadarma.com"]) {
      const a = await build({ settings: settings({ ...transfer, callbackEnabled: true }), knowledgeTool: false, ownNumbers: ["+34900000000"], transferConsent });
      expect(names(a)).toEqual(["crear_solicitud"]);
      expect(a.model.messages[0].content).toContain("ofrece que le devuelvan la llamada");
    }
  });
  it("con las solicitudes permitidas publica la herramienta y le dice cuándo usarla y que no confirme fallos", async () => {
    const a = await build({ settings: settings({ leadEnabled: true, callbackEnabled: true }), knowledgeTool: false });
    expect(names(a)).toEqual(["crear_solicitud"]);
    expect(a.model.tools[0].server.url).toBe("https://qa.example/api/vapi/reception/tools");
    expect(a.model.tools[0].function.parameters.properties.tipo.enum).toEqual(["informacion", "presupuesto", "demo", "reserva", "llamada", "persona"]);
    expect(a.model.messages[0].content).toMatch(/fuera del horario[^]*SOLO si la herramienta lo confirma/);
    const only = await build({ settings: settings({ callbackEnabled: true }), knowledgeTool: false });
    expect(only.model.tools[0].function.parameters.properties.tipo.enum).toEqual(["llamada", "persona"]);
    expect(only.model.messages[0].content).not.toContain("de información o de reserva");
  });
  it("con el conocimiento por voz encendido puede consultarlo", async () => {
    expect(names(await build({ settings: settings(), knowledgeTool: true }))).toEqual(["consultar_conocimiento"]);
  });
});
