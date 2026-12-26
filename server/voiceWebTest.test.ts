import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { cleanOrigin, mintWebTestToken, signVapiJwt } from "./voiceWebTest";
import { buildEleaAssistant, buildPrompt, ELEA_PROFILE } from "./voiceElea";

const ORG = "11111111-2222-4333-8444-555555555555";
const AST = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

function deps(over: Record<string, unknown> = {}, fetchImpl?: any) {
  return {
    multi: () => true, tenantId: () => "big-elephant", webhookUrl: () => "https://x.example/api/vapi/webhook",
    vault: () => ({ resolve: async () => ({ apiKey: "priv-key-123456", setupAssistantId: AST, setupAssistantName: "Elea" }) }), // gitleaks:allow
    vapiFetch: fetchImpl ?? vi.fn(async () => new Response(JSON.stringify({ id: AST, orgId: ORG, name: "Elea", latestVersion: "v2" }), { status: 200 })),
    beforeVapi: async () => undefined, allow: () => true, now: () => new Date("2026-12-24T10:00:00Z"), ...over,
  } as any;
}
const decode = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());

describe("Probar mi asistente: token web", () => {
  it("firma HS256 verificable con la clave privada", () => {
    const t = signVapiJwt({ a: 1 }, "k");
    const [h, b, s] = t.split(".");
    expect(createHmac("sha256", "k").update(`${h}.${b}`).digest("base64url")).toBe(s);
  });
  it("restringe a dominio y asistente, vida corta, sin transitorios", async () => {
    const r = await mintWebTestToken(deps(), "https://big-elephant.app.bigelephant.es/admin/x", { id: 1 });
    const p = decode(r.token);
    expect(p.orgId).toBe(ORG);
    expect(p.exp - Math.floor(Date.parse("2026-12-24T10:00:00Z") / 1000)).toBe(600);
    expect(p.token).toEqual({ tag: "public", restrictions: { enabled: true, allowedOrigins: ["https://big-elephant.app.bigelephant.es"], allowedAssistantIds: [AST], allowTransientAssistant: false } });
    expect(JSON.stringify(r)).not.toContain("priv-key-123456"); // gitleaks:allow
  });
  it("sin asistente conectado o sin origen, no emite", async () => {
    const noAst = deps({ vault: () => ({ resolve: async () => ({ apiKey: "k" }) }) });
    await expect(mintWebTestToken(noAst, "https://a.es", { id: 1 })).rejects.toThrow(/asistente/);
    await expect(mintWebTestToken(deps(), "javascript:1", { id: 1 })).rejects.toThrow(/dominio/);
  });
  it("obtiene la organización del propio asistente (GET /assistant/{id}) y nunca llama a /org", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: AST, orgId: ORG }), { status: 200 }));
    await mintWebTestToken(deps({}, fetchImpl), "https://a.es", { id: 1 });
    const urls = fetchImpl.mock.calls.map((c: any) => c[0] as string);
    expect(urls).toEqual([`https://api.vapi.ai/assistant/${AST}`]);
    expect(urls.some((u) => /\/org(\b|$)/.test(u))).toBe(false);
  });
  it("distingue clave rechazada, permisos, asistente inexistente, fallo de Vapi y respuesta sin organización", async () => {
    const run = (status: number, body: unknown = {}) => mintWebTestToken(deps({}, vi.fn(async () => new Response(JSON.stringify(body), { status }))), "https://a.es", { id: 1 });
    await expect(run(401)).rejects.toThrow(/no reconoce la clave.*401/);
    await expect(run(403)).rejects.toThrow(/permiso.*403/);
    await expect(run(404)).rejects.toThrow(/no existe en esta cuenta.*404/);
    await expect(run(500)).rejects.toThrow(/error \(500\)/);
    await expect(run(200, { id: AST })).rejects.toThrow(/identificador de la organización/);
    await expect(run(200, { orgId: "no-es-uuid" })).rejects.toThrow(/identificador de la organización/);
    const net = deps({}, vi.fn(async () => { throw new Error("red"); }));
    await expect(mintWebTestToken(net, "https://a.es", { id: 1 })).rejects.toThrow(/No se ha podido conectar/);
  });
  it("no filtra la clave en ningún mensaje de error", async () => {
    const e = await mintWebTestToken(deps({}, vi.fn(async () => new Response("{}", { status: 401 }))), "https://a.es", { id: 1 }).catch((x) => x);
    expect(String(e.message)).not.toContain("priv-key-123456"); // gitleaks:allow
  });
  it("cleanOrigin solo admite http(s)", () => {
    expect(cleanOrigin("https://a.es:8443/x")).toBe("https://a.es:8443");
    expect(cleanOrigin("ftp://a.es")).toBeNull();
  });
});

describe("Elea", () => {
  it("sin grabaciones, español, mensaje inicial aprobado y sin precios inventados", () => {
    const a: any = buildEleaAssistant();
    expect(a.artifactPlan.recordingEnabled).toBe(false);
    expect(a.firstMessage).toBe("Hola, gracias por contactar con Big Elephant. Soy Elea, la asistente virtual de Big Elephant. ¿En qué puedo ayudarte?");
    expect(a.transcriber.language).toBe("es");
    expect(a.server).toBeUndefined();
    expect(buildPrompt(ELEA_PROFILE)).not.toMatch(/\d+\s?€|EUR/);
  });
});

import { applyAssistant } from "./voiceElea";

describe("Elea: crear sin número de teléfono", () => {
  const URL_ = "https://x.example/api/vapi/webhook";
  function harness(existing: any[], vaultInit: Record<string, string> = {}) {
    const saved: Record<string, string>[] = [];
    const calls: Array<{ method: string; url: string; body?: any }> = [];
    const vapiFetch = vi.fn(async (url: string, init: any) => {
      const method = init.method ?? "GET";
      const body = init.body ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (method === "GET") return new Response(JSON.stringify(existing), { status: 200 });
      return new Response(JSON.stringify({ id: "99999999-aaaa-4bbb-8ccc-dddddddddddd", name: body.name }), { status: 201 });
    });
    const d = {
      multi: () => true, tenantId: () => "big-elephant", webhookUrl: () => URL_,
      vault: () => ({ resolve: async () => ({ apiKey: "priv-key-123456", ...vaultInit }), save: async (_p: string, v: Record<string, string>) => { saved.push(v); return { saved: Object.keys(v) }; } }), // gitleaks:allow
      vapiFetch, beforeVapi: async () => undefined, allow: () => true, newSecret: () => "s".repeat(40), now: () => new Date(),
    } as any;
    return { d, saved, calls };
  }
  it("genera y guarda la clave de verificación y configura el webhook del asistente nuevo", async () => {
    const h = harness([]);
    const r = await applyAssistant(h.d, ELEA_PROFILE, { id: 1 });
    expect(r).toMatchObject({ created: true, secretGenerated: true });
    const post = h.calls.find((c) => c.method === "POST")!;
    expect(post.body.server).toMatchObject({ url: URL_, secret: "s".repeat(40) });
    expect(post.body.serverMessages).toEqual(["end-of-call-report"]);
    expect(h.saved[0]).toEqual({ webhookSecret: "s".repeat(40) });
    expect(h.saved[1]).toMatchObject({ setupAssistantName: "Elea" });
  });
  it("reutiliza la clave existente y no duplica: si ya hay una Elea la actualiza (PATCH)", async () => {
    const h = harness([{ id: "11111111-aaaa-4bbb-8ccc-dddddddddddd", name: "Elea", server: { url: URL_ } }], { webhookSecret: "k".repeat(30) });
    const r = await applyAssistant(h.d, ELEA_PROFILE, { id: 1 });
    expect(r.created).toBe(false);
    expect(h.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    expect(h.calls.find((c) => c.method === "PATCH")!.url).toContain("11111111-aaaa-4bbb-8ccc-dddddddddddd");
    expect(h.saved.some((s) => "webhookSecret" in s)).toBe(false);
  });
  it("no pisa asistentes ajenos: otro nombre no se toca; una Elea con avisos a otra dirección da conflicto", async () => {
    const ajeno = harness([{ id: "22222222-aaaa-4bbb-8ccc-dddddddddddd", name: "Riley" }], { setupAssistantId: "22222222-aaaa-4bbb-8ccc-dddddddddddd" });
    await applyAssistant(ajeno.d, ELEA_PROFILE, { id: 1 });
    expect(ajeno.calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
    expect(ajeno.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    const otra = harness([{ id: "33333333-aaaa-4bbb-8ccc-dddddddddddd", name: "Elea", server: { url: "https://otro.example/hook" } }]);
    await expect(applyAssistant(otra.d, ELEA_PROFILE, { id: 1 })).rejects.toThrow(/otra dirección/);
    expect(otra.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });
});
