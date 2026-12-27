/**
 * CAP-08 reutilizable: configuración por empresa (sin ids fijos), sectores propios, causas de error, espera de reenvío y el modo
 * laboratorio que recorre todo el flujo con un plano de control SIMULADO. Sin red, sin empresas ni correos reales.
 */
import { describe, it, expect } from "vitest";
import { resolveTrialEndpoint } from "./_core/studioTrial";
import { createBlock, type BlockDataMap } from "../shared/pageBlocks";
import { moduleDef } from "../shared/studio/modules";
import { normalizeBlocks } from "./_core/pageBlocks";
import {
  TRIAL_SECTORS, buildRegisterBody, networkCause, parseRetryAfter, parseVerifyParams, registerTrialRequest, resendVerificationDetailed, resendVerificationRequest,
  resendWaitSeconds, resolveSectors, secondsLeft, validateTrialForm, verifyTrialRequest, interpretSignup, interpretVerify,
} from "../shared/trialSignup";
import { SIM_ENDPOINT, SIM_SAMPLE, SIM_VERIFY_STATES, createTrialSimulator, simVerifyState, simVerifyToken } from "../shared/trialSimulator";

describe("configuración por empresa (sin Big Elephant incrustado)", () => {
  const CP = "https://cp.empresa-a.example/cp/v1/public";
  it("STUDIO_TRIAL_ENDPOINTS: cada empresa, SU plano de control; las demás, ninguno", () => {
    const env = { STUDIO_TRIAL_ENDPOINTS: JSON.stringify({ "empresa-a": CP, "empresa-b": "https://cp.b.example/cp/v1/public/" }) };
    expect(resolveTrialEndpoint(env, "empresa-a")).toEqual({ endpoint: CP, simulate: false });
    expect(resolveTrialEndpoint(env, "empresa-b").endpoint).toBe("https://cp.b.example/cp/v1/public");
    expect(resolveTrialEndpoint(env, "empresa-c")).toEqual({ endpoint: null, simulate: false });
  });
  it("valores inválidos (http público, credenciales, JSON roto, matriz) no activan nada", () => {
    expect(resolveTrialEndpoint({ STUDIO_TRIAL_ENDPOINTS: JSON.stringify({ x: "http://cp.example/p", y: "https://u:p@cp.example/p", z: "javascript:1" }) }, "x").endpoint).toBeNull();
    expect(resolveTrialEndpoint({ STUDIO_TRIAL_ENDPOINTS: JSON.stringify({ y: "https://u:p@cp.example/p" }) }, "y").endpoint).toBeNull();
    expect(resolveTrialEndpoint({ STUDIO_TRIAL_ENDPOINTS: "{no json" }, "x").endpoint).toBeNull();
    expect(resolveTrialEndpoint({ STUDIO_TRIAL_ENDPOINTS: "[1,2]" }, "0").endpoint).toBeNull();
  });
  it("la forma original (CP_URL + TENANT_IDS) sigue funcionando y el mapa nuevo tiene prioridad", () => {
    const legacy = { STUDIO_TRIAL_CP_URL: CP, STUDIO_TRIAL_TENANT_IDS: "empresa-a, empresa-z" };
    expect(resolveTrialEndpoint(legacy, "empresa-z").endpoint).toBe(CP);
    expect(resolveTrialEndpoint(legacy, "otra").endpoint).toBeNull();
    expect(resolveTrialEndpoint({ ...legacy, STUDIO_TRIAL_ENDPOINTS: JSON.stringify({ "empresa-a": "https://cp.nuevo.example/p" }) }, "empresa-a").endpoint).toBe("https://cp.nuevo.example/p");
  });
  it("laboratorio: la empresa en simulación nunca recibe el plano real, aunque lo tenga configurado", () => {
    const env = { STUDIO_TRIAL_CP_URL: CP, STUDIO_TRIAL_TENANT_IDS: "empresa-a", STUDIO_TRIAL_SIMULATE_TENANT_IDS: "empresa-a,lab" };
    expect(resolveTrialEndpoint(env, "empresa-a")).toEqual({ endpoint: null, simulate: true });
    expect(resolveTrialEndpoint(env, "lab")).toEqual({ endpoint: null, simulate: true });
    expect(resolveTrialEndpoint({}, "lab")).toEqual({ endpoint: null, simulate: false });
  });
});

describe("sectores configurables", () => {
  it("vacío o sin líneas válidas = los de serie", () => {
    expect(resolveSectors("")).toEqual(TRIAL_SECTORS);
    expect(resolveSectors(undefined)).toEqual(TRIAL_SECTORS);
    expect(resolveSectors(" \n | \n")).toEqual(TRIAL_SECTORS);
  });
  it("«clave|Etiqueta», clave deducida de la etiqueta, sin repetidos ni acentos, máximo 30", () => {
    expect(resolveSectors("hosteleria|Hostelería\nAsesoría legal\nhosteleria|Otra vez\nclinica dental|Clínica")).toEqual([
      { key: "hosteleria", label: "Hostelería" },
      { key: "asesoria-legal", label: "Asesoría legal" },
      { key: "clinica-dental", label: "Clínica" },
    ]);
    expect(resolveSectors(Array.from({ length: 50 }, (_, i) => `s${i}|Sector ${i}`).join("\n"))).toHaveLength(30);
  });
  it("la validación usa los sectores propios", () => {
    const sectors = resolveSectors("hosteleria|Hostelería");
    const input = { ...SIM_SAMPLE, sector: "servicios-profesionales" };
    expect(validateTrialForm(input, {}, sectors).sector).toBeTruthy();
    expect(validateTrialForm({ ...input, sector: "hosteleria" }, {}, sectors).sector).toBeUndefined();
    expect(validateTrialForm(input).sector).toBeUndefined(); // sin sectores propios, los de serie
  });
});

describe("el bloque lleva los campos nuevos, traducibles y con valores de serie", () => {
  it("campos en el inspector y valores iniciales", () => {
    const def = moduleDef("trial_signup")!;
    for (const k of ["sectors", "originTag", "networkMessage", "unreadableMessage", "waitText", "resendWaitSeconds"]) expect(def.fields.some((f) => f.key === k)).toBe(true);
    const d = createBlock("trial_signup").data as BlockDataMap["trial_signup"];
    expect(d.sectors).toBe("");
    expect(resendWaitSeconds(d.resendWaitSeconds)).toBe(60);
    expect(d.waitText).toContain("{seconds}");
  });
  it("una página guardada antes (sin los campos nuevos) se carga con los valores de serie", () => {
    const [b] = normalizeBlocks([{ id: "t1", type: "trial_signup", data: { mode: "signup", title: "Prueba" } }]);
    expect(b.data).toMatchObject({ sectors: "", resendWaitSeconds: "60", originTag: "" });
  });
});

describe("espera y causas de error", () => {
  it("Retry-After en segundos o fecha, acotado", () => {
    expect(parseRetryAfter("30")).toBe(30);
    expect(parseRetryAfter("0")).toBeUndefined();
    expect(parseRetryAfter("99999999")).toBeUndefined();
    expect(parseRetryAfter("86400")).toBe(3600);
    expect(parseRetryAfter(new Date(Date.now() + 45_000).toUTCString())).toBeGreaterThan(40);
    expect(parseRetryAfter("mañana")).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });
  it("espera de reenvío configurable (10–600 s) y cuenta atrás", () => {
    expect(resendWaitSeconds("120")).toBe(120);
    expect(resendWaitSeconds("5")).toBe(60);
    expect(resendWaitSeconds("abc")).toBe(60);
    expect(secondsLeft(10_000, 7_500)).toBe(3);
    expect(secondsLeft(10_000, 12_000)).toBe(0);
  });
  it("red caída y tiempo agotado se distinguen; 429 conserva la espera", () => {
    expect(networkCause(new TypeError("Failed to fetch"))).toBe("network");
    expect(networkCause(Object.assign(new Error("t"), { name: "TimeoutError" }))).toBe("timeout");
    expect(interpretSignup(429, {}, "25")).toEqual({ ok: false, error: "rate_limited", retryAfterSec: 25 });
    expect(interpretVerify(429, {}, "12")).toEqual({ kind: "rate_limited", retryAfterSec: 12 });
  });
});

describe("modo laboratorio: recorrido completo SIN red", () => {
  const body = (email: string) => buildRegisterBody({ ...SIM_SAMPLE, email, termsVersion: "t", privacyVersion: "p", attribution: null, website: "" }, "k-1");

  it("alta correcta y cada escenario de error por el correo escrito", async () => {
    const sim = createTrialSimulator();
    expect(await registerTrialRequest(SIM_ENDPOINT, body("persona@lab.example"), sim.fetch)).toEqual({ ok: true });
    expect(await registerTrialRequest(SIM_ENDPOINT, body("error@lab.example"), sim.fetch)).toMatchObject({ ok: false, error: "error", cause: "server" });
    expect(await registerTrialRequest(SIM_ENDPOINT, body("limite@lab.example"), sim.fetch)).toEqual({ ok: false, error: "rate_limited", retryAfterSec: 20 });
    expect(await registerTrialRequest(SIM_ENDPOINT, body("cerrado@lab.example"), sim.fetch)).toEqual({ ok: false, error: "closed" });
    expect(await registerTrialRequest(SIM_ENDPOINT, body("invalido@lab.example"), sim.fetch)).toMatchObject({ ok: false, error: "invalid", message: expect.stringContaining("correo permanente") });
    expect(await registerTrialRequest(SIM_ENDPOINT, body("lento@lab.example"), sim.fetch)).toMatchObject({ ok: false, error: "error", cause: "timeout" });
    expect(await registerTrialRequest(SIM_ENDPOINT, body("caido@lab.example"), sim.fetch)).toMatchObject({ ok: false, error: "error", cause: "network" });
    expect(await registerTrialRequest(SIM_ENDPOINT, body("ilegible@lab.example"), sim.fetch)).toMatchObject({ ok: false, error: "error", cause: "unreadable" });
  });

  it("sin aceptar condiciones no se registra; el campo trampa se responde como un alta buena pero no cuenta", async () => {
    const sim = createTrialSimulator();
    expect(await registerTrialRequest(SIM_ENDPOINT, { ...body("persona@lab.example"), termsAccepted: false }, sim.fetch)).toMatchObject({ ok: false, error: "invalid" });
    expect(await registerTrialRequest(SIM_ENDPOINT, { ...body("persona@lab.example"), website: "http://spam" }, sim.fetch)).toEqual({ ok: true });
  });

  it("verificación: los siete estados con el token de laboratorio (y el token cumple las reglas del enlace real)", async () => {
    const sim = createTrialSimulator();
    const expected: Record<string, unknown> = {
      ready: { kind: "ready", domain: "empresa-de-prueba.example" }, pending: { kind: "pending" }, expired: { kind: "invalid", renewable: true }, invalid: { kind: "invalid", renewable: false },
      closed: { kind: "closed" }, limit: { kind: "rate_limited", retryAfterSec: 20 }, error: { kind: "error", cause: "server" },
    };
    for (const s of SIM_VERIFY_STATES) {
      const token = simVerifyToken(s);
      expect(parseVerifyParams(`?id=1&token=${token}`)).toEqual({ id: 1, token });
      expect(simVerifyState(token)).toBe(s);
      expect(await verifyTrialRequest(SIM_ENDPOINT, 1, token, sim.fetch)).toMatchObject(expected[s] as object);
    }
    expect(await verifyTrialRequest(SIM_ENDPOINT, 1, "x".repeat(40), sim.fetch)).toMatchObject({ kind: "invalid", renewable: false });
  });

  it("reenvío: acepta, informa de la espera al limitar y falla por causa", async () => {
    const sim = createTrialSimulator({ resendLimitAfter: 2 });
    expect(await resendVerificationRequest(SIM_ENDPOINT, "a@lab.example", sim.fetch)).toBe("accepted");
    expect(await resendVerificationDetailed(SIM_ENDPOINT, "a@lab.example", sim.fetch)).toEqual({ result: "accepted" });
    expect(await resendVerificationDetailed(SIM_ENDPOINT, "a@lab.example", sim.fetch)).toEqual({ result: "rate_limited", retryAfterSec: 20 });
    expect(await resendVerificationDetailed(SIM_ENDPOINT, "error@lab.example", createTrialSimulator().fetch)).toMatchObject({ result: "error", cause: "server" });
  });

  it("todo el recorrido pasa por el simulador: ninguna petición sale a la red", async () => {
    const real = globalThis.fetch;
    let leaked = 0;
    globalThis.fetch = (async () => { leaked += 1; throw new Error("red real"); }) as typeof fetch;
    try {
      const sim = createTrialSimulator();
      await registerTrialRequest(SIM_ENDPOINT, body("persona@lab.example"), sim.fetch);
      await verifyTrialRequest(SIM_ENDPOINT, 1, simVerifyToken("ready"), sim.fetch);
      await resendVerificationRequest(SIM_ENDPOINT, "persona@lab.example", sim.fetch);
      expect(sim.calls.map((c) => c.path)).toEqual(["/trial", "/trial/verify", "/trial/resend"]);
      expect(leaked).toBe(0);
    } finally {
      globalThis.fetch = real;
    }
  });
});
