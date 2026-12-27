import { describe, expect, it, vi } from "vitest";
import { eleaPhoneProvision, eleaPhoneSet, eleaPhoneStatus } from "./voiceElaPhone";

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
  it("no cambia un número que no es el destino SIP de Elea", async () => {
    const real = { id: NUM, provider: "byo-phone-number", number: "+34919930267", assistantId: null };
    const h = harness({ setupAssistantId: AST, setupPhoneNumberId: NUM }, [real]);
    await expect(eleaPhoneSet(h.d, true, { id: 1 })).rejects.toThrow(/no es el destino SIP/);
    expect(h.calls.some((c) => c.method === "PATCH")).toBe(false);
    expect((await eleaPhoneStatus(h.d)).error).toMatch(/no el destino SIP/);
  });
});

import { zadarmaDestinationFor, zadarmaRedirectionFor, zadarmaDestinationVariants, isAssistantRequest } from "./voiceElaPhone";

describe("destino del desvío de Zadarma hacia Vapi (puro, sin llamadas)", () => {
  it("quita el prefijo sip: y conserva usuario y dominio; acepta número internacional y la región UE", () => {
    expect(zadarmaDestinationFor("sip:recepcion-abc123def456@sip.vapi.ai")).toBe("recepcion-abc123def456@sip.vapi.ai");
    expect(zadarmaDestinationFor("+34911234567@sip.vapi.ai")).toBe("+34911234567@sip.vapi.ai");
    expect(zadarmaDestinationFor("sip:x-abcdef123456@sip.eu.vapi.ai")).toBe("x-abcdef123456@sip.eu.vapi.ai");
  });
  it("rechaza formas dudosas: otro dominio, sin usuario, espacios, caracteres de inyección o vacío", () => {
    for (const bad of [null, undefined, "", "sip:@sip.vapi.ai", "sip:abc@otro.com", "sip:abc def@sip.vapi.ai", "sip:a;b@sip.vapi.ai", "abc@sip.vapi.ai.evil.com", "sip:ab@sip.vapi.ai"]) expect(zadarmaDestinationFor(bad as any)).toBeNull();
  });
  it("el cuerpo del desvío es sip_uri/on y no se genera si el URI no es válido", () => {
    expect(zadarmaRedirectionFor("sip:abc-def12345@sip.vapi.ai")).toEqual({ type: "sip_uri", destination: "abc-def12345@sip.vapi.ai", status: "on", condition: "always" });
    expect(zadarmaRedirectionFor("sip:abc-def12345@sip.vapi.ai", "noanswer")?.condition).toBe("noanswer");
    expect(zadarmaRedirectionFor("basura")).toBeNull();
  });
  it("assistant-request se reconoce y no es una llamada", () => {
    expect(isAssistantRequest({ message: { type: "assistant-request", call: { id: "c1" } } })).toBe(true);
    expect(isAssistantRequest({ type: "assistant-request" })).toBe(true);
    expect(isAssistantRequest({ message: { type: "end-of-call-report" } })).toBe(false);
    expect(isAssistantRequest(null)).toBe(false);
  });
});

describe("variantes del destino para la prueba con Jorge", () => {
  it("devuelve sin y con sip: del mismo destino; null si no es válido", () => {
    expect(zadarmaDestinationVariants("sip:abc-def12345@sip.vapi.ai")).toEqual({ withoutPrefix: "abc-def12345@sip.vapi.ai", withPrefix: "sip:abc-def12345@sip.vapi.ai" });
    expect(zadarmaDestinationVariants("nada")).toBeNull();
  });
});
