import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { cleanOrigin, mintWebTestToken, signVapiJwt } from "./voiceWebTest";
import { buildEleaAssistant, buildPrompt, ELEA_PROFILE } from "./voiceElea";

const ORG = "11111111-2222-4333-8444-555555555555";
const AST = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

function deps(over: Record<string, unknown> = {}, fetchImpl?: any) {
  return {
    multi: () => true, tenantId: () => "t1", webhookUrl: () => "https://x.example/api/vapi/webhook",
    vault: () => ({ resolve: async () => ({ apiKey: "priv-key-123456", setupAssistantId: AST, setupAssistantName: "Elea" }) }), // gitleaks:allow
    vapiFetch: fetchImpl ?? vi.fn(async () => new Response(JSON.stringify([{ id: ORG }]), { status: 200 })),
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
