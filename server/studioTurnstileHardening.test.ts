/**
 * Turnstile (fase D): causas de fallo distintas, token caducado o reutilizado, tiempo agotado, respuesta que no es JSON, IP
 * detrás de proxy y mensajes por causa en el envío del formulario. Sin red: `fetch` simulado.
 */
import { describe, it, expect, vi } from "vitest";
import { CAPTCHA_MESSAGES, TURNSTILE_TIMEOUT_MS, turnstileRemoteIp, verifyTurnstile, verifyTurnstileDetailed } from "./_core/studioFormsCaptcha";
import { createBlock, type BlockDataMap } from "../shared/pageBlocks";
import { processStudioSubmission, type SubmitDeps } from "./_core/studioFormsSubmit";

const reply = (status: number, body: string, contentType = "application/json") => vi.fn(async () => new Response(body, { status, headers: { "content-type": contentType } })) as unknown as typeof fetch;
const cf = (obj: unknown, status = 200) => reply(status, JSON.stringify(obj));

describe("verifyTurnstileDetailed · causa del fallo", () => {
  it("éxito", async () => {
    expect(await verifyTurnstileDetailed("t", "s", "8.8.8.8", cf({ success: true }))).toEqual({ ok: true });
  });
  it("token caducado o ya usado → expired", async () => {
    expect(await verifyTurnstileDetailed("t", "s", null, cf({ success: false, "error-codes": ["timeout-or-duplicate"] }))).toMatchObject({ ok: false, reason: "expired" });
  });
  it("respuesta no reconocida → invalid; sin respuesta → missing; token enorme → malformed", async () => {
    expect(await verifyTurnstileDetailed("t", "s", null, cf({ success: false, "error-codes": ["invalid-input-response"] }))).toMatchObject({ reason: "invalid" });
    expect(await verifyTurnstileDetailed("", "s", null, cf({ success: true }))).toMatchObject({ reason: "missing" });
    expect(await verifyTurnstileDetailed("x".repeat(3000), "s", null, cf({ success: true }))).toMatchObject({ reason: "malformed" });
    expect(await verifyTurnstileDetailed("t", "s", null, cf({ success: false, "error-codes": ["missing-input-response"] }))).toMatchObject({ reason: "missing" });
  });
  it("clave secreta mala o ausente → misconfigured (no es culpa de la persona)", async () => {
    expect(await verifyTurnstileDetailed("t", "s", null, cf({ success: false, "error-codes": ["invalid-input-secret"] }))).toMatchObject({ reason: "misconfigured" });
    expect(await verifyTurnstileDetailed("t", "", null, cf({ success: true }))).toMatchObject({ reason: "misconfigured" });
  });
  it("error interno de Cloudflare, HTTP de error y red caída → unavailable", async () => {
    expect(await verifyTurnstileDetailed("t", "s", null, cf({ success: false, "error-codes": ["internal-error"] }))).toMatchObject({ reason: "unavailable" });
    expect(await verifyTurnstileDetailed("t", "s", null, reply(503, "Service Unavailable", "text/plain"))).toMatchObject({ reason: "unavailable" });
    expect(await verifyTurnstileDetailed("t", "s", null, vi.fn(async () => { throw new TypeError("red"); }) as unknown as typeof fetch)).toMatchObject({ reason: "unavailable" });
  });
  it("respuesta 200 que no es JSON, o JSON sin forma → bad_response; nunca lanza", async () => {
    expect(await verifyTurnstileDetailed("t", "s", null, reply(200, "<html>captive portal</html>", "text/html"))).toMatchObject({ reason: "bad_response" });
    expect(await verifyTurnstileDetailed("t", "s", null, cf({ ok: 1 }))).toMatchObject({ reason: "bad_response" });
    expect(await verifyTurnstileDetailed("t", "s", null, cf([1, 2]))).toMatchObject({ reason: "bad_response" });
    expect(await verifyTurnstileDetailed("t", "s", null, reply(200, "x".repeat(40_000)))).toMatchObject({ reason: "bad_response" });
  });
  it("tiempo agotado: aborta a los 5 s, no se queda colgado y devuelve unavailable", async () => {
    vi.useFakeTimers();
    try {
      const hang = vi.fn((_u: unknown, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("abort"), { name: "AbortError" }))))) as unknown as typeof fetch;
      const p = verifyTurnstileDetailed("t", "s", null, hang);
      await vi.advanceTimersByTimeAsync(TURNSTILE_TIMEOUT_MS + 10);
      expect(await p).toMatchObject({ ok: false, reason: "unavailable" });
    } finally {
      vi.useRealTimers();
    }
  });
  it("envía secreto, respuesta, IP pública e idempotency_key; sin IP no envía remoteip", async () => {
    const f = cf({ success: true });
    await verifyTurnstileDetailed("tok", "sec", "9.9.9.9", f, "clave-1");
    const body = ((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body;
    expect([body.get("secret"), body.get("response"), body.get("remoteip"), body.get("idempotency_key")]).toEqual(["sec", "tok", "9.9.9.9", "clave-1"]);
    const g = cf({ success: true });
    await verifyTurnstileDetailed("tok", "sec", null, g);
    expect(((g as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body.has("remoteip")).toBe(false);
  });
  it("la versión simple sigue devolviendo true/false", async () => {
    expect(await verifyTurnstile("t", "s", "1.1.1.1", cf({ success: true }))).toBe(true);
    expect(await verifyTurnstile("t", "s", "1.1.1.1", cf({ success: false, "error-codes": ["timeout-or-duplicate"] }))).toBe(false);
  });
});

describe("turnstileRemoteIp · detrás de proxy", () => {
  it("usa req.ip si es pública; descarta privadas, locales y basura", () => {
    expect(turnstileRemoteIp({ reqIp: "203.0.113.7" })).toBe("203.0.113.7");
    expect(turnstileRemoteIp({ reqIp: "::ffff:203.0.113.7" })).toBe("203.0.113.7");
    for (const ip of ["10.0.0.4", "127.0.0.1", "172.16.5.5", "192.168.1.1", "169.254.1.1", "::1", "fd00::1", "desconocida", "", "999.1.1.1", "no-es-ip"]) expect(turnstileRemoteIp({ reqIp: ip })).toBeNull();
  });
  it("CF-Connecting-IP solo se usa con confianza explícita (si no, se podría falsear)", () => {
    expect(turnstileRemoteIp({ reqIp: "10.1.1.1", cfConnectingIp: "198.51.100.9" })).toBeNull(); // IP interna de proxy y sin confianza: no se envía nada
    expect(turnstileRemoteIp({ reqIp: "172.70.1.1", cfConnectingIp: "198.51.100.9" })).toBe("172.70.1.1"); // sin confianza manda req.ip, nunca la cabecera
    expect(turnstileRemoteIp({ reqIp: "172.70.1.1", cfConnectingIp: "198.51.100.9", trustCloudflare: true })).toBe("198.51.100.9");
    expect(turnstileRemoteIp({ reqIp: "203.0.113.7", cfConnectingIp: "198.51.100.9" })).toBe("203.0.113.7");
    expect(turnstileRemoteIp({ reqIp: "203.0.113.7", cfConnectingIp: "basura", trustCloudflare: true })).toBeNull();
  });
});

describe("el envío del formulario da el mensaje de cada causa", () => {
  const form: BlockDataMap["form"] = { ...createBlock("form").data, captcha: "on" };
  const mk = (verify: SubmitDeps["verifyCaptcha"], rejected: string[] = []) => {
    const deps: SubmitDeps = {
      tenantId: "a", now: () => 1_800_000_000_000, allow: () => true,
      getForm: async () => ({ slug: "contacto", data: form }),
      captchaConfig: async () => ({ siteKey: "k", secretKey: "s" }), verifyCaptcha: verify, onCaptchaRejected: (r) => void rejected.push(r),
      findRecent: async () => null, createLead: async () => 1, addLeadNote: async () => {}, recordSubmission: async () => {}, notifyOwner: async () => {}, lock: (_k, fn) => fn(), ipSecret: "s",
    };
    return deps;
  };
  const send = (deps: SubmitDeps, extra: Record<string, unknown> = {}) => processStudioSubmission({ slug: "contacto", blockId: "b", values: { f0: "Ana Pérez", f1: "ana@ejemplo.es" }, elapsedMs: 9000, consent: true, captchaToken: "tok", ...extra }, "172.70.0.1", deps);

  it.each([["expired"], ["unavailable"], ["bad_response"], ["invalid"], ["missing"], ["misconfigured"]] as const)("causa %s → su mensaje y su registro", async (reason) => {
    const rejected: string[] = [];
    const r = await send(mk(async () => ({ ok: false, reason }), rejected));
    expect(r).toEqual({ ok: false, errors: { captcha: CAPTCHA_MESSAGES[reason] } });
    expect(rejected).toEqual([reason]);
  });
  it("sin token del navegador → «missing»; un verificador antiguo que devuelve false → «invalid»; un verificador que lanza → «unavailable»", async () => {
    expect(await send(mk(async () => true), { captchaToken: undefined })).toMatchObject({ errors: { captcha: CAPTCHA_MESSAGES.missing } });
    expect(await send(mk(async () => false))).toMatchObject({ errors: { captcha: CAPTCHA_MESSAGES.invalid } });
    expect(await send(mk(async () => { throw new Error("x"); }))).toMatchObject({ errors: { captcha: CAPTCHA_MESSAGES.unavailable } });
  });
  it("los mensajes nunca filtran códigos de Cloudflare", () => {
    for (const m of Object.values(CAPTCHA_MESSAGES)) expect(m).not.toMatch(/timeout-or-duplicate|invalid-input|error-codes|secret/i);
  });
  it("usa la IP del captcha (`captchaIp`) si llega; null = no se envía", async () => {
    const seen: string[] = [];
    await send(mk(async (_t, _s, ip) => { seen.push(ip); return true; }), { captchaIp: "198.51.100.9" });
    await send(mk(async (_t, _s, ip) => { seen.push(ip); return true; }), { captchaIp: null });
    await send(mk(async (_t, _s, ip) => { seen.push(ip); return true; }));
    expect(seen).toEqual(["198.51.100.9", "desconocida", "172.70.0.1"]);
  });
  it("un token correcto pasa", async () => {
    expect(await send(mk(async () => ({ ok: true })))).toMatchObject({ ok: true });
  });
});
