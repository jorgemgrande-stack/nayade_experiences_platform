import { describe, expect, it, vi } from "vitest";
import { eleaPhoneProvision, eleaPhoneSet, eleaPhoneStatus } from "./voiceElaPhone";
import { connectVoice } from "./voiceSetup";

const AST = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const NUM = "99999999-aaaa-4bbb-8ccc-dddddddddddd";

function harness(vault: Record<string, string>, numbers: any[] = []) {
  const calls: Array<{ method: string; url: string; body?: any }> = [];
  const saved: Record<string, string>[] = [];
  const vapiFetch = vi.fn(async (url: string, init: any) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    const path = url.replace("https://api.vapi.ai", "");
    if (method === "GET" && path.startsWith("/phone-number?")) return new Response(JSON.stringify(numbers), { status: 200 });
    if (method === "GET") { const n = numbers.find((x) => path.endsWith(x.id)); return n ? new Response(JSON.stringify(n), { status: 200 }) : new Response("{}", { status: 404 }); }
    if (method === "POST") { const n = { id: NUM, ...body }; numbers.push(n); return new Response(JSON.stringify(n), { status: 201 }); }
    if (path.startsWith("/assistant/")) return new Response(JSON.stringify({ id: AST, ...body }), { status: 200 });
    const n = numbers.find((x) => path.endsWith(x.id)); Object.assign(n, body); return new Response(JSON.stringify(n), { status: 200 });
  });
  const d = {
    multi: () => true, tenantId: () => "big-elephant", webhookUrl: () => "https://x.example/api/vapi/webhook",
    vault: () => ({ resolve: async () => ({ apiKey: "priv-key-123456", ...vault }), save: async (_p: string, v: Record<string, string>) => { saved.push(v); Object.assign(vault, v); return { saved: Object.keys(v) }; } }), // gitleaks:allow
    vapiFetch, beforeVapi: async () => undefined, allow: () => true, lastCall: async () => null, now: () => new Date(), newSecret: () => "s".repeat(40),
  } as any;
  return { d, calls, saved, numbers };
}

describe("Elea: destino SIP de Vapi y interruptor", () => {
  it("crea el número SIP apagado (sin asistente), con URI aleatorio, y lo guarda en la bóveda", async () => {
    const h = harness({ setupAssistantId: AST });
    const r = await eleaPhoneProvision(h.d, { id: 1 }, () => "0123456789abcdef01234567");
    expect(r).toEqual({ created: true, phoneNumberId: NUM, sipUri: "sip:elea-0123456789abcdef01234567@sip.vapi.ai" });
    const post = h.calls.find((c) => c.method === "POST")!;
    expect(post.url).toBe("https://api.vapi.ai/phone-number");
    expect(post.body).toEqual({ provider: "vapi", name: "Elea · atención telefónica", sipUri: r.sipUri });
    expect(post.body.assistantId).toBeUndefined(); // creado apagado
    expect(h.saved[0]).toEqual({ setupPhoneNumberId: NUM, setupPhoneNumber: r.sipUri });
  });
  it("es idempotente: si ya existe no crea otro (ni por la bóveda ni por la lista de la cuenta)", async () => {
    const existing = { id: NUM, provider: "vapi", name: "Elea · atención telefónica", sipUri: "sip:elea-aa@sip.vapi.ai" };
    const h1 = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [existing]);
    expect((await eleaPhoneProvision(h1.d, { id: 1 })).created).toBe(false);
    const h2 = harness({ setupAssistantId: AST }, [existing]);
    expect((await eleaPhoneProvision(h2.d, { id: 1 })).created).toBe(false);
    expect(h2.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("no sustituye un número telefónico ya conectado ni exige nada sin asistente/clave", async () => {
    const real = { id: NUM, provider: "byo-phone-number", number: "+34919930267" };
    await expect(eleaPhoneProvision(harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [real]).d, { id: 1 })).rejects.toThrow(/ya tiene un número telefónico/);
    await expect(eleaPhoneProvision(harness({}).d, { id: 1 })).rejects.toThrow(/Conecta antes a Elea/);
  });
  it("interruptor: encender asigna a Elea, apagar quita el asistente; nunca borra nada ni toca otros números", async () => {
    const sip = { id: NUM, provider: "vapi", name: "Elea · atención telefónica", sipUri: "sip:elea-aa@sip.vapi.ai" };
    const h = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [sip]);
    expect((await eleaPhoneStatus(h.d)).enabled).toBe(false);
    await eleaPhoneSet(h.d, true, { id: 1 });
    expect(h.calls.filter((c) => c.method === "PATCH").pop()!.body).toEqual({ assistantId: AST });
    expect((await eleaPhoneStatus(h.d)).enabled).toBe(true);
    await eleaPhoneSet(h.d, false, { id: 1 });
    expect(h.calls.filter((c) => c.method === "PATCH").pop()!.body).toEqual({ assistantId: null });
    expect(h.calls.some((c) => c.method === "DELETE")).toBe(false);
  });
  it("con la troncal propia de la empresa, el interruptor gobierna ese número y no el nativo apagado", async () => {
    const native = { id: NUM, provider: "vapi", name: "Elea · atención telefónica", sipUri: "sip:elea-aa@sip.vapi.ai" };
    const trunk = { id: "77777777-aaaa-4bbb-8ccc-dddddddddddd", provider: "byo-phone-number", number: "+34910000099", credentialId: "cred-1234", assistantId: null };
    const own = async () => ["+34 910 000 099"];
    const h = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [native, trunk]);
    expect(await eleaPhoneStatus(h.d, own)).toMatchObject({ phoneNumberId: trunk.id, sipUri: "+34910000099@cred-1234.sip.vapi.ai", enabled: false });
    await eleaPhoneSet(h.d, true, { id: 1 }, own);
    const patch = h.calls.filter((c) => c.method === "PATCH").pop()!;
    expect(patch.url.endsWith(trunk.id)).toBe(true);
    expect(patch.body).toEqual({ assistantId: AST });
    expect(h.calls.some((c) => c.method === "POST")).toBe(false);
    // La troncal de un número ajeno no se reconoce
    // La troncal de un número ajeno no se reconoce como propia; si tiene a Elea asignada, consta como que está atendiendo
    expect(await eleaPhoneStatus(h.d, async () => ["+34900000000"])).toMatchObject({ phoneNumberId: trunk.id, enabled: true });
    await eleaPhoneSet(h.d, false, { id: 1 }, async () => ["+34900000000"]);
    expect((await eleaPhoneStatus(h.d, async () => ["+34900000000"])).phoneNumberId).toBe(NUM);
  });
  it("no cambia un número que no es el destino SIP de Elea", async () => {
    const real = { id: NUM, provider: "byo-phone-number", number: "+34919930267", assistantId: null };
    const h = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [real]);
    await expect(eleaPhoneSet(h.d, true, { id: 1 })).rejects.toThrow(/no es el destino SIP/);
    expect(h.calls.some((c) => c.method === "PATCH")).toBe(false);
    expect((await eleaPhoneStatus(h.d)).error).toMatch(/no el destino SIP/);
  });
});

describe("apagar Elea apaga todo lo asignado", () => {
  const native = () => ({ id: NUM, provider: "vapi", name: "Elea · atención telefónica", sipUri: "sip:elea-aa@sip.vapi.ai", assistantId: AST });
  const trunk = () => ({ id: "77777777-aaaa-4bbb-8ccc-dddddddddddd", provider: "byo-phone-number", number: "+34910000099", credentialId: "cred-1234", assistantId: AST });

  it("nativo y troncal asignados a la vez: se quitan los dos, también sin centralita legible", async () => {
    const h = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [native(), trunk()]);
    await eleaPhoneSet(h.d, false, { id: 1 }, async () => []);
    expect(h.numbers.map((n) => n.assistantId)).toEqual([null, null]);
  });
  it("si Vapi no deja listar o rechaza un cambio, dice que ha fallado", async () => {
    const h = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [native()]);
    const real = h.d.vapiFetch;
    h.d.vapiFetch = async (url: string, init: any) => (url.includes("/phone-number?") ? new Response("{}", { status: 500 }) : real(url, init));
    await expect(eleaPhoneSet(h.d, false, { id: 1 })).rejects.toThrow(/HTTP 500/);
    h.d.vapiFetch = async (url: string, init: any) => (init.method === "PATCH" ? new Response("{}", { status: 500 }) : real(url, init));
    await expect(eleaPhoneSet(h.d, false, { id: 1 })).rejects.toThrow(/No se ha podido apagar/);
  });
  it("con troncal se puede encender el destino nativo, y no se pisa el asistente de otro", async () => {
    const h = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [{ ...native(), assistantId: null }, { ...trunk(), assistantId: null }]);
    const own = async () => ["+34910000099"];
    expect(await eleaPhoneStatus(h.d, own)).toMatchObject({ nativeAvailable: true, enabled: false });
    await eleaPhoneSet(h.d, true, { id: 1 }, own, "native");
    expect(h.numbers[0].assistantId).toBe(AST);
    expect(await eleaPhoneStatus(h.d, own)).toMatchObject({ phoneNumberId: NUM, enabled: true });
    h.numbers[1].assistantId = "otro-asistente-ajeno";
    h.numbers[0].assistantId = null;
    await expect(eleaPhoneSet(h.d, true, { id: 1 }, own)).rejects.toThrow(/otro asistente/);
  });
});

import { isAssistantRequest, RANDOM_SIP_URI_COMPATIBILITY } from "./voiceElaPhone";

describe("contrato genérico del destino SIP", () => {
  it("el URI aleatorio NO se declara compatible con Zadarma", () => {
    expect(RANDOM_SIP_URI_COMPATIBILITY.zadarma).toBe("unconfirmed"); // hipótesis, no hecho: se decide con Zadarma o la llamada de aceptación
  });
  it("assistant-request se reconoce y no es una llamada", () => {
    expect(isAssistantRequest({ message: { type: "assistant-request", call: { id: "c1" } } })).toBe(true);
    expect(isAssistantRequest({ type: "assistant-request" })).toBe(true);
    expect(isAssistantRequest({ message: { type: "end-of-call-report" } })).toBe(false);
    expect(isAssistantRequest(null)).toBe(false);
  });
});

describe("conectar con el módulo pendiente de configuración", () => {
  it("prepara asistente y avisos sin asignar el número (asignarlo sería encender)", async () => {
    const sip = { id: NUM, provider: "vapi", name: "Elea · atención telefónica", sipUri: "sip:elea-aa@sip.vapi.ai", assistantId: null };
    const h = harness({}, [sip]);
    h.d.recordCheck = async () => undefined;
    const real = h.d.vapiFetch;
    h.d.vapiFetch = async (url: string, init: any) => (url.includes("/assistant/") && (init.method ?? "GET") === "GET" ? new Response(JSON.stringify({ id: AST, name: "Elea" }), { status: 200 }) : real(url, init));
    const r = await connectVoice(h.d, { assistantId: AST, phoneNumberId: NUM, replaceExisting: false }, { id: 1 }, { assignNumber: false });
    expect(r.numberAssigned).toBe(false);
    expect(h.calls.some((c) => c.method === "PATCH" && c.url.includes("/phone-number/"))).toBe(false);
    expect((await connectVoice(h.d, { assistantId: AST, phoneNumberId: NUM, replaceExisting: false }, { id: 1 })).numberAssigned).toBe(true);
    expect(h.numbers[0].assistantId).toBe(AST);
  });
});
