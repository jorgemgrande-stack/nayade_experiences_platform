/**
 * Bloque «Prueba gratuita» del Studio (alta de la prueba de 15 días con verificación del correo): registro en el
 * constructor, saneado de lo que llega, reglas compartidas con el plano de control (validación, cuerpo del alta, lectura
 * de respuestas, procedencia comercial) y a qué empresas se les ofrece. Datos sintéticos; no se envía nada.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createBlock, BLOCK_TYPES, type PageBlock } from "../shared/pageBlocks";
import { moduleDef, LIBRARY_ELEMENTS } from "../shared/studio/modules";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PUBLIC_TRPC_ROUTES } from "./authGuard";
import { resolveTrialEndpoint } from "./_core/studioTrial";
import { normalizeAttribution, normalizeProfile, TRIAL_SECTORS as CP_SECTORS } from "./trials/profile";
import {
  TRIAL_COUNTRIES,
  TRIAL_SECTORS,
  attributionFromUrl,
  buildRegisterBody,
  defaultCountry,
  interpretSignup,
  interpretVerify,
  mergeAttribution,
  parseVerifyParams,
  phoneWithPrefix,
  platformUrl,
  safeEndpoint,
  validateTrialForm,
  type TrialFormInput,
} from "../shared/trialSignup";

const GOOD: TrialFormInput = { fullName: "  Lucía   Martín Ruiz ", email: "lucia@estudio-martin.example", companyName: "Estudio Martín", sector: "servicios-profesionales", country: "ES", dial: "+34", phone: "600 111 222", consent: true, marketing: false };

describe("bloque trial_signup en el constructor", () => {
  it("está registrado como módulo y aparece en la biblioteca", () => {
    expect(BLOCK_TYPES).toContain("trial_signup");
    const def = moduleDef("trial_signup")!;
    expect(def.family).toBe("marketing");
    for (const k of ["mode", "title", "intro", "buttonLabel", "consentText", "marketingText", "termsVersion", "privacyVersion", "successMessage", "closedMessage", "fallbackUrl", "readyTitle", "invalidLinkTitle", "resendLabel", "tone"]) expect(def.fields.some((f) => f.key === k)).toBe(true);
    expect(LIBRARY_ELEMENTS.some((c) => c.types.includes("trial_signup"))).toBe(true);
  });
  it("nace con textos editables, la versión de las condiciones y la casilla comercial opcional", () => {
    const d = createBlock("trial_signup").data as { mode: string; termsVersion: string; privacyVersion: string; buttonLabel: string };
    expect(d.mode).toBe("signup");
    expect(d.buttonLabel).toBe("Crear mi prueba gratuita");
    expect(d.termsVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(d.privacyVersion).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("sanea lo que llega: recorta, descarta modos y aspectos no válidos y no admite HTML en enlaces", () => {
    const raw = createBlock("trial_signup");
    const dirty = { ...raw, data: { ...raw.data, mode: "hack", tone: "neón", title: "<b>Hola</b>".repeat(100), fallbackUrl: "javascript:alert(1)", termsUrl: "https://example.org/condiciones" } } as PageBlock;
    const d = normalizeBlocks([dirty])[0].data as { mode: string; tone: string; title: string; fallbackUrl: string; termsUrl: string };
    expect(d.mode).toBe("signup");
    expect(d.tone).toBe("soft");
    expect(d.title.length).toBeLessThanOrEqual(200);
    expect(d.fallbackUrl).not.toMatch(/javascript:/i);
    expect(d.termsUrl).toBe("https://example.org/condiciones");
  });
  it("la configuración pública del bloque es accesible sin sesión (visitante anónimo)", () => {
    expect(PUBLIC_TRPC_ROUTES.has("public.studioTrialConfig")).toBe(true);
  });
  it("el cliente no usa credenciales ni tRPC para hablar con el plano de control, y el campo trampa y la casilla desmarcada están presentes", () => {
    const src = readFileSync("shared/trialSignup.ts", "utf8");
    expect(src).toContain('credentials: "omit"');
    const ui = readFileSync("client/src/components/site/TrialSignup.tsx", "utf8");
    expect(ui).toContain('name="website"'); // campo trampa
    expect(ui).toContain("consent: false"); // casilla de aceptación desmarcada
    expect(ui).toContain("marketing: false"); // casilla comercial nunca premarcada
    expect(ui).not.toMatch(/defaultChecked|checked=\{true\}/);
    expect(ui).toContain("if (preview || editing)");
  });
});

describe("a quién se le ofrece el alta", () => {
  const env = { STUDIO_TRIAL_CP_URL: "https://cp.example.test/cp/v1/public/", STUDIO_TRIAL_TENANT_IDS: "big-elephant, lab-trial" };
  it("solo a las empresas autorizadas y con la dirección del plano de control", () => {
    expect(resolveTrialEndpoint(env, "big-elephant").endpoint).toBe("https://cp.example.test/cp/v1/public");
    expect(resolveTrialEndpoint(env, "lab-trial").endpoint).toBe("https://cp.example.test/cp/v1/public");
    expect(resolveTrialEndpoint(env, "otra-empresa").endpoint).toBeNull();
    expect(resolveTrialEndpoint({ ...env, STUDIO_TRIAL_TENANT_IDS: "" }, "big-elephant").endpoint).toBeNull();
    expect(resolveTrialEndpoint({ STUDIO_TRIAL_TENANT_IDS: "big-elephant" }, "big-elephant").endpoint).toBeNull();
  });
  it("solo https (o http en el propio equipo) y sin credenciales ni parámetros en la dirección", () => {
    expect(safeEndpoint("http://cp.example.test/cp/v1/public")).toBeNull();
    expect(safeEndpoint("http://127.0.0.1:4010/cp/v1/public")).toBe("http://127.0.0.1:4010/cp/v1/public");
    expect(safeEndpoint("https://user:pw@cp.example.test/x")).toBeNull();
    expect(safeEndpoint("https://cp.example.test/x?a=1")).toBeNull();
    expect(safeEndpoint("javascript:alert(1)")).toBeNull();
    expect(safeEndpoint(undefined)).toBeNull();
  });
});

describe("formulario: las mismas reglas que el plano de control", () => {
  it("sectores del formulario = sectores que acepta el plano de control", () => {
    expect(TRIAL_SECTORS.map((s) => s.key).sort()).toEqual([...CP_SECTORS].sort());
  });
  it("datos válidos no dan errores; cada defecto da su mensaje", () => {
    expect(validateTrialForm(GOOD)).toEqual({});
    expect(Object.keys(validateTrialForm({ ...GOOD, fullName: "", email: "", companyName: "", sector: "", consent: false })).sort()).toEqual(["companyName", "consent", "email", "fullName", "sector"]);
    expect(validateTrialForm({ ...GOOD, email: "sin-arroba" }).email).toMatch(/correo válido/);
    expect(validateTrialForm({ ...GOOD, fullName: "A" }).fullName).toMatch(/nombre y apellidos/);
    expect(validateTrialForm({ ...GOOD, phone: "12" }).phone).toMatch(/teléfono/);
    expect(validateTrialForm({ ...GOOD, phone: "" })).toEqual({});
    expect(validateTrialForm({ ...GOOD, sector: "inventado" }).sector).toBeTruthy();
    expect(validateTrialForm({ ...GOOD, consent: false }).consent).toMatch(/aceptar/);
  });
  it("lo que el formulario da por válido, el plano de control lo acepta; el cuerpo lleva aceptación, versiones y consentimiento comercial aparte", () => {
    const body = buildRegisterBody({ ...GOOD, marketing: true, termsVersion: "2026-10-21", privacyVersion: "2026-12-11", attribution: { source: "google", plan: "essential" }, website: "" }, "k-1");
    expect(body).toMatchObject({ email: "lucia@estudio-martin.example", companyName: "Estudio Martín", fullName: "Lucía Martín Ruiz", sector: "servicios-profesionales", country: "ES", phone: "+34 600 111 222", termsAccepted: true, termsVersion: "2026-10-21", privacyVersion: "2026-12-11", marketingConsent: true, idempotencyKey: "k-1", website: "" });
    expect(() => normalizeProfile({ fullName: body.fullName as string, sector: body.sector as string, phone: body.phone as string, country: body.country as string, termsAccepted: true, termsVersion: body.termsVersion as string }, 1)).not.toThrow();
    expect(buildRegisterBody({ ...GOOD, termsVersion: "v", privacyVersion: "", attribution: null, website: "" }, "k").marketingConsent).toBe(false);
    expect(buildRegisterBody({ ...GOOD, phone: "", termsVersion: "v", privacyVersion: "", attribution: null, website: "" }, "k")).not.toHaveProperty("phone");
  });
  it("teléfono con prefijo y país por idioma del navegador", () => {
    expect(phoneWithPrefix("+34", "600 11 22 33")).toBe("+34 600 11 22 33");
    expect(phoneWithPrefix("+34", "+49 151 2345")).toBe("+49 151 2345");
    expect(phoneWithPrefix("+34", "  ")).toBe("");
    expect(defaultCountry(["es-MX", "es"])).toBe("MX");
    expect(defaultCountry(["xx-ZZ"])).toBe("ES");
    expect(TRIAL_COUNTRIES.every((c) => /^[A-Z]{2}$/.test(c.code) && /^\+\d+$/.test(c.dial))).toBe(true);
  });
});

describe("respuestas del plano de control", () => {
  it("alta: 202 y 200 son éxito; 400 con motivo, 404 cerrado, 429 límite, el resto error", () => {
    expect(interpretSignup(202, {})).toEqual({ ok: true });
    expect(interpretSignup(400, { message: "Hay que aceptar la política de privacidad" })).toEqual({ ok: false, error: "invalid", message: "Hay que aceptar la política de privacidad" });
    // Los avisos técnicos de validación (con la ruta del campo) no se muestran
    expect(interpretSignup(400, { message: "email: Required" })).toEqual({ ok: false, error: "invalid" });
    expect(interpretSignup(404, {})).toEqual({ ok: false, error: "closed" });
    expect(interpretSignup(429, {})).toEqual({ ok: false, error: "rate_limited" });
    expect(interpretSignup(500, {})).toEqual({ ok: false, error: "error", cause: "server" });
  });
  it("verificación: lista, en preparación, enlace no válido (con renovación) y cerrada", () => {
    expect(interpretVerify(200, { state: "active", activationPending: false, domain: "mi-empresa.elephant.test", endsAt: 1_700_000_000_000 })).toEqual({ kind: "ready", url: "https://mi-empresa.elephant.test", domain: "mi-empresa.elephant.test", endsAt: 1_700_000_000_000 });
    expect(interpretVerify(202, { state: "verified", activationPending: true, domain: null, endsAt: null })).toEqual({ kind: "pending" });
    expect(interpretVerify(403, { error: "invalid_link", renewable: true })).toEqual({ kind: "invalid", renewable: true });
    expect(interpretVerify(403, { error: "invalid_link" })).toEqual({ kind: "invalid", renewable: false });
    expect(interpretVerify(404, {})).toEqual({ kind: "closed" });
    expect(interpretVerify(429, {})).toEqual({ kind: "rate_limited" });
  });
  it("enlace del correo y dominio devuelto: solo valores bien formados", () => {
    expect(parseVerifyParams("?id=12&token=" + "a".repeat(40))).toEqual({ id: 12, token: "a".repeat(40) });
    expect(parseVerifyParams("?id=0&token=" + "a".repeat(40))).toBeNull();
    expect(parseVerifyParams("?id=12&token=corto")).toBeNull();
    expect(platformUrl("https://mi-empresa.elephant.test/")).toBe("https://mi-empresa.elephant.test");
    expect(platformUrl("javascript:alert(1)")).toBeNull();
    expect(platformUrl("evil.com/path")).toBeNull();
  });
});

describe("procedencia comercial", () => {
  it("lee UTM, referencia, página de entrada, red del anuncio, plan e items; descarta datos personales", () => {
    const a = attributionFromUrl("https://www.bigelephant.example/prueba-gratuita?utm_source=Google&utm_medium=cpc&utm_campaign=Prueba%20Essential&gclid=abc123&plan=essential&items=Reservas,TPV,reservas", "https://www.google.com/search?q=x", "www.bigelephant.example");
    expect(a).toEqual({ source: "google", medium: "cpc", campaign: "prueba-essential", referrerHost: "google.com", landingPath: "/prueba-gratuita", adClick: "google", plan: "essential", items: "reservas,tpv" });
    // Nunca el identificador del clic ni correos o teléfonos en un UTM
    expect(JSON.stringify(a)).not.toContain("abc123");
    expect(attributionFromUrl("https://x.example/p?utm_source=ana@correo.es&utm_medium=612345678&items=612345678", "", "x.example")).toEqual({ landingPath: "/p" });
    expect(attributionFromUrl("no es una url", "", "x")).toBeNull();
  });
  it("lo que envía el bloque lo conserva el plano de control (plan e items incluidos)", () => {
    const a = attributionFromUrl("https://www.bigelephant.example/prueba-gratuita?utm_source=newsletter&plan=essential&items=reservas,tpv", "", "www.bigelephant.example")!;
    expect(normalizeAttribution(a)).toMatchObject({ source: "newsletter", landingPath: "/prueba-gratuita", plan: "essential", items: "reservas,tpv" });
    // Sin plan ni items la forma guardada no cambia
    expect(normalizeAttribution({ source: "x" })).not.toHaveProperty("plan");
  });
  it("la procedencia guardada del primer contacto se completa con la de esta página", () => {
    expect(mergeAttribution({ source: "google", campaign: "c1" }, { plan: "essential", landingPath: "/prueba-gratuita" })).toEqual({ source: "google", campaign: "c1", plan: "essential", landingPath: "/prueba-gratuita" });
    expect(mergeAttribution(null, null)).toBeNull();
  });
});
