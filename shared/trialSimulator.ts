/**
 * Plano de control SIMULADO para el bloque «Prueba gratuita» (modo laboratorio, CAP-08).
 *
 * Sustituye a `fetch` cuando la empresa está en `STUDIO_TRIAL_SIMULATE_TENANT_IDS` (server/_core/studioTrial.ts): todo el recorrido
 * (alta, aviso de correo, reenvío con cuenta atrás, verificación y sus estados, errores por causa) se ejecuta en el navegador y en
 * memoria. NO hace ninguna petición de red, no crea empresas, no envía correos y no guarda nada.
 *
 * El escenario se elige con el propio dato escrito, para que cualquier persona de pruebas pueda recorrerlo sin código:
 *  - correo que EMPIEZA por «error@» (500), «limite@» (429 con espera), «cerrado@» (404), «invalido@» (400 con motivo), «lento@»
 *    (tiempo agotado), «caido@» (sin respuesta de red), «ilegible@» (200 sin JSON); cualquier otro correo: alta correcta (202).
 *  - enlace de verificación: `?id=1&token=sim-<estado>-…` con estado ready, pending, expired, invalid, closed, limit o error.
 */
import type { TrialFormInput } from "./trialSignup";

export const SIM_ENDPOINT = "https://plano-simulado.invalid/cp/v1/public";

export const SIM_SIGNUP_SCENARIOS = ["error", "limite", "cerrado", "invalido", "lento", "caido", "ilegible"] as const;
export const SIM_VERIFY_STATES = ["ready", "pending", "expired", "invalid", "closed", "limit", "error"] as const;
export type SimVerifyState = (typeof SIM_VERIFY_STATES)[number];

/** Token de laboratorio (válido para `parseVerifyParams`: entre 20 y 100 caracteres) que produce el estado indicado. */
export function simVerifyToken(state: SimVerifyState): string {
  return `sim-${state}-`.padEnd(32, "0");
}

export function simVerifyState(token: string): SimVerifyState | null {
  const m = /^sim-([a-z]+)-0*$/.exec(token);
  return m && (SIM_VERIFY_STATES as readonly string[]).includes(m[1]) ? (m[1] as SimVerifyState) : null;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** `fetch` simulado. `retryAfterSec`: espera que anuncia el «servidor» al limitar (por defecto 20 s). */
export function createTrialSimulator(opts: { retryAfterSec?: number; resendLimitAfter?: number } = {}): { fetch: typeof fetch; calls: Array<{ path: string; scenario: string }> } {
  const wait = String(opts.retryAfterSec ?? 20);
  const resendLimit = opts.resendLimitAfter ?? 3;
  const calls: Array<{ path: string; scenario: string }> = [];
  let resends = 0;
  const sim = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = url.replace(SIM_ENDPOINT, "");
    let body: Record<string, unknown> = {};
    try {
      body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    } catch {
      return json(400, { message: "Cuerpo ilegible" });
    }
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const scenario = SIM_SIGNUP_SCENARIOS.find((s) => email.startsWith(`${s}@`)) ?? "ok";
    calls.push({ path, scenario });
    if (path === "/trial/funnel") return new Response(null, { status: 204 });
    if (path === "/trial") {
      if (body.website) return json(202, { ok: true }); // campo trampa: se responde como a un alta buena, sin hacer nada
      if (body.termsAccepted !== true) return json(400, { message: "Hay que aceptar las condiciones" });
      switch (scenario) {
        case "error": return json(500, { error: "internal" });
        case "limite": return json(429, { error: "rate_limited" }, { "retry-after": wait });
        case "cerrado": return json(404, { error: "not_found" });
        case "invalido": return json(400, { message: "Usa un correo permanente (no temporal)" });
        case "lento": throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
        case "caido": throw new TypeError("Failed to fetch");
        case "ilegible": return new Response("<html>OK</html>", { status: 200, headers: { "content-type": "text/html" } });
        default: return json(202, { ok: true });
      }
    }
    if (path === "/trial/resend") {
      resends += 1;
      if (scenario === "limite" || resends > resendLimit) return json(429, { error: "rate_limited" }, { "retry-after": wait });
      if (scenario === "error") return json(500, { error: "internal" });
      return json(202, { ok: true });
    }
    if (path === "/trial/verify") {
      const state = typeof body.token === "string" ? simVerifyState(body.token) : null;
      calls[calls.length - 1].scenario = state ?? "unknown";
      switch (state) {
        case "ready": return json(200, { state: "active", activationPending: false, domain: "empresa-de-prueba.example", endsAt: Date.now() + 15 * 86_400_000 });
        case "pending": return json(202, { state: "provisioning", activationPending: true });
        case "expired": return json(403, { renewable: true });
        case "invalid": return json(403, { renewable: false });
        case "closed": return json(404, {});
        case "limit": return json(429, {}, { "retry-after": wait });
        case "error": return json(500, {});
        default: return json(403, { renewable: false });
      }
    }
    return json(404, {});
  }) as typeof fetch;
  return { fetch: sim, calls };
}

/** Una persona de pruebas válida para rellenar el formulario del laboratorio de un clic. */
export const SIM_SAMPLE: TrialFormInput = {
  fullName: "Persona de Prueba",
  email: "prueba@laboratorio.example",
  companyName: "Empresa de laboratorio",
  sector: "servicios-profesionales",
  country: "ES",
  dial: "+34",
  phone: "",
  consent: true,
  marketing: false,
};
