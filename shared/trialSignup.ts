/**
 * Alta de la prueba gratuita desde una página del Studio (bloque «Prueba gratuita»): reglas puras y compartidas.
 *
 * NO duplica la lógica de negocio: el alta, la verificación del correo, la creación de la empresa y de la plataforma, la
 * suscripción en prueba (15 días, sin tarjeta ni cobro), el acceso inicial y los correos los hace el plano de control
 * (`/cp/v1/public/trial`, server/trials/api.ts), el mismo que usa la web comercial. Aquí solo hay lo que hace falta para
 * hablar con él desde el navegador, sin credenciales (la API pública no las lleva):
 *
 *  - validación del formulario con las mismas reglas que el plano de control (server/trials/profile.ts);
 *  - cuerpo del alta (responsable, empresa, sector, país, teléfono, aceptaciones, consentimiento comercial, procedencia);
 *  - lectura de la respuesta (alta, verificación, reenvío) a estados que el bloque sabe pintar;
 *  - procedencia comercial de la visita (UTM, referencia, página de entrada, red del anuncio, plan e items).
 */

/** Sectores (claves estables que valida el plano de control: server/trials/profile.ts, TRIAL_SECTORS). */
export const TRIAL_SECTORS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "servicios-profesionales", label: "Servicios profesionales" },
  { key: "comercio", label: "Comercio y tienda" },
  { key: "hosteleria", label: "Hostelería y restauración" },
  { key: "turismo-ocio", label: "Turismo, ocio y actividades" },
  { key: "salud-bienestar", label: "Salud y bienestar" },
  { key: "educacion-formacion", label: "Educación y formación" },
  { key: "construccion-reformas", label: "Construcción y reformas" },
  { key: "industria", label: "Industria y fabricación" },
  { key: "tecnologia", label: "Tecnología y digital" },
  { key: "otro", label: "Otro" },
];

/** País ISO 3166-1 alfa-2 con su prefijo telefónico; los frecuentes primero. */
export const TRIAL_COUNTRIES: ReadonlyArray<{ code: string; name: string; dial: string }> = [
  { code: "ES", name: "España", dial: "+34" },
  { code: "PT", name: "Portugal", dial: "+351" },
  { code: "AD", name: "Andorra", dial: "+376" },
  { code: "FR", name: "Francia", dial: "+33" },
  { code: "IT", name: "Italia", dial: "+39" },
  { code: "DE", name: "Alemania", dial: "+49" },
  { code: "GB", name: "Reino Unido", dial: "+44" },
  { code: "IE", name: "Irlanda", dial: "+353" },
  { code: "NL", name: "Países Bajos", dial: "+31" },
  { code: "BE", name: "Bélgica", dial: "+32" },
  { code: "CH", name: "Suiza", dial: "+41" },
  { code: "MX", name: "México", dial: "+52" },
  { code: "AR", name: "Argentina", dial: "+54" },
  { code: "CO", name: "Colombia", dial: "+57" },
  { code: "CL", name: "Chile", dial: "+56" },
  { code: "PE", name: "Perú", dial: "+51" },
  { code: "UY", name: "Uruguay", dial: "+598" },
  { code: "US", name: "Estados Unidos", dial: "+1" },
];

/** País preseleccionado a partir de los idiomas del navegador (p. ej. «es-MX» → MX); si no, España. */
export function defaultCountry(languages: readonly string[]): string {
  for (const l of languages) {
    const region = l.split("-")[1]?.toUpperCase();
    if (region && TRIAL_COUNTRIES.some((c) => c.code === region)) return region;
  }
  return "ES";
}

/** Teléfono con prefijo: «+34» y «600 11 22 33» → «+34 600 11 22 33»; si ya trae «+», se respeta. Vacío → "". */
export function phoneWithPrefix(dial: string, number: string): string {
  const n = number.replace(/[^\d+ ]/g, " ").replace(/\s+/g, " ").trim();
  if (!n) return "";
  // Un «+» solo vale al principio (el plano de control exige ^\+?[0-9 ]+$)
  const clean = (n.startsWith("+") ? "+" : "") + n.replace(/\+/g, "").trim();
  if (clean.startsWith("+")) return clean;
  return `${dial} ${clean}`;
}

// ── Procedencia comercial ───────────────────────────────────────────────────────

export interface TrialAttribution {
  source?: string;
  medium?: string;
  campaign?: string;
  term?: string;
  content?: string;
  /** Solo el dominio de la página de referencia (nunca la URL completa). */
  referrerHost?: string;
  /** Ruta de entrada, sin parámetros. */
  landingPath?: string;
  /** Red del clic de anuncio (gclid → google, fbclid → meta, msclkid → microsoft); nunca el identificador. */
  adClick?: "google" | "meta" | "microsoft";
  /** Plan elegido en el configurador o en el comparador (`?plan=`), p. ej. «essential». */
  plan?: string;
  /** Módulos, sectores y paquetes elegidos (`?items=a,b,c`). */
  items?: string;
}

const UTM = ["source", "medium", "campaign", "term", "content"] as const;

/** Un valor de procedencia corto y sin datos personales (lo que no encaja se descarta). */
export function cleanTag(v: string | null | undefined, max = 60): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim().toLowerCase().replace(/\s+/g, "-").slice(0, max);
  if (!s || /@/.test(s) || s.replace(/\D/g, "").length >= 7 || !/^[a-z0-9à-öø-ÿ._~+-]+$/.test(s)) return undefined;
  return s;
}

/** Lista de items de la dirección (`items=a,b`): claves cortas separadas por comas; lo que no encaja se descarta. */
export function cleanItems(v: string | null | undefined): string | undefined {
  if (typeof v !== "string") return undefined;
  const parts = v
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter((p) => /^[a-z0-9._~+-]{1,40}$/.test(p) && p.replace(/\D/g, "").length < 7);
  const out = Array.from(new Set(parts)).slice(0, 12).join(",");
  return out || undefined;
}

/** Procedencia de esta visita a partir de la URL y del Referer; `ownHost`: el propio sitio (no cuenta como referencia). */
export function attributionFromUrl(url: string, referrer: string, ownHost: string): TrialAttribution | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const q = u.searchParams;
  const a: TrialAttribution = {};
  for (const k of UTM) {
    const v = cleanTag(q.get(`utm_${k}`), k === "campaign" || k === "term" || k === "content" ? 80 : 60);
    if (v) a[k] = v;
  }
  try {
    const r = referrer ? new URL(referrer) : null;
    const h = r?.hostname.toLowerCase().replace(/^www\./, "") ?? "";
    if (h && h !== ownHost.toLowerCase().replace(/^www\./, "")) a.referrerHost = h;
  } catch {
    /* sin referencia */
  }
  if (/^\/[a-z0-9/_-]*$/i.test(u.pathname)) a.landingPath = u.pathname.slice(0, 120);
  if (q.has("gclid") || q.has("gbraid") || q.has("wbraid")) a.adClick = "google";
  else if (q.has("fbclid")) a.adClick = "meta";
  else if (q.has("msclkid")) a.adClick = "microsoft";
  const plan = cleanTag(q.get("plan"), 40);
  if (plan) a.plan = plan;
  const items = cleanItems(q.get("items"));
  if (items) a.items = items;
  return Object.keys(a).length ? a : null;
}

/** Junta la procedencia guardada (primer contacto de la sesión) con la de esta página: lo de esta página manda en plan e items. */
export function mergeAttribution(stored: TrialAttribution | null, page: TrialAttribution | null): TrialAttribution | null {
  const out: TrialAttribution = { ...(stored ?? {}) };
  if (page) {
    for (const [k, v] of Object.entries(page)) if (v) (out as Record<string, string>)[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

// ── Formulario ──────────────────────────────────────────────────────────────────

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface TrialFormInput {
  fullName: string;
  email: string;
  companyName: string;
  sector: string;
  country: string;
  /** Prefijo internacional elegido («+34») y número escrito */
  dial: string;
  phone: string;
  consent: boolean;
  marketing: boolean;
}

export type TrialFormField = "fullName" | "email" | "companyName" | "sector" | "country" | "phone" | "consent";

/** Mensajes de error por campo (la persona los ve debajo del campo); el bloque puede sustituir los de «obligatorio» y consentimiento. */
export interface TrialFormMessages {
  required: string;
  fullName: string;
  email: string;
  sector: string;
  phone: string;
  consent: string;
}

export const DEFAULT_TRIAL_FORM_MESSAGES: TrialFormMessages = {
  required: "Este campo es obligatorio.",
  fullName: "Escribe tu nombre y apellidos.",
  email: "Escribe un correo válido, por ejemplo nombre@tuempresa.es.",
  sector: "Elige tu sector (o «Otro»).",
  phone: "Revisa el teléfono (o déjalo en blanco).",
  consent: "Para crear la prueba tienes que aceptar la política de privacidad y las condiciones de la prueba.",
};

/** Valida con las reglas del plano de control; devuelve un error por campo o ninguno. */
export function validateTrialForm(v: TrialFormInput, msg: Partial<TrialFormMessages> = {}): Partial<Record<TrialFormField, string>> {
  const m = { ...DEFAULT_TRIAL_FORM_MESSAGES, ...Object.fromEntries(Object.entries(msg).filter(([, x]) => typeof x === "string" && x.trim())) } as TrialFormMessages;
  const errors: Partial<Record<TrialFormField, string>> = {};
  const n = v.fullName.trim().replace(/\s+/g, " ");
  if (!n) errors.fullName = m.required;
  else if (n.length < 3 || n.length > 120 || !/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(n)) errors.fullName = m.fullName;
  const e = v.email.trim();
  if (!e) errors.email = m.required;
  else if (e.length > 254 || !EMAIL_RE.test(e)) errors.email = m.email;
  if (v.companyName.trim().length < 2) errors.companyName = m.required;
  if (!TRIAL_SECTORS.some((s) => s.key === v.sector)) errors.sector = m.sector;
  if (!TRIAL_COUNTRIES.some((c) => c.code === v.country)) errors.country = m.required;
  const digits = phoneWithPrefix(v.dial, v.phone).replace(/\D/g, "");
  if (v.phone.trim() && (digits.length < 6 || digits.length > 15)) errors.phone = m.phone;
  if (!v.consent) errors.consent = m.consent;
  return errors;
}

export interface TrialRegisterInput extends TrialFormInput {
  termsVersion: string;
  privacyVersion: string;
  attribution: TrialAttribution | null;
  /** Campo trampa: debe llegar vacío */
  website: string;
}

/** Cuerpo del alta tal como lo espera `POST {base}/trial` (los campos vacíos no se envían). */
export function buildRegisterBody(i: TrialRegisterInput, idempotencyKey: string): Record<string, unknown> {
  const phone = phoneWithPrefix(i.dial, i.phone);
  return {
    email: i.email.trim(),
    companyName: i.companyName.trim(),
    fullName: i.fullName.trim().replace(/\s+/g, " "),
    sector: i.sector,
    country: i.country,
    ...(phone ? { phone } : {}),
    termsAccepted: i.consent === true,
    ...(i.termsVersion ? { termsVersion: i.termsVersion } : {}),
    ...(i.privacyVersion ? { privacyVersion: i.privacyVersion } : {}),
    marketingConsent: i.marketing === true,
    ...(i.attribution && Object.keys(i.attribution).length ? { attribution: i.attribution } : {}),
    idempotencyKey,
    website: i.website ?? "",
  };
}

export type SignupOutcome = { ok: true } | { ok: false; error: "invalid" | "closed" | "rate_limited" | "error"; message?: string };

/** Traduce la respuesta del alta. 400 trae en `message` qué falta (nunca datos de otras pruebas); los avisos técnicos no se muestran. */
export function interpretSignup(status: number, body: unknown): SignupOutcome {
  if (status === 200 || status === 201 || status === 202) return { ok: true };
  if (status === 400) {
    const m = (body as { message?: unknown } | null)?.message;
    const message = typeof m === "string" && m.length <= 200 && !/^[\w.]+: /.test(m) ? m : undefined;
    return { ok: false, error: "invalid", ...(message ? { message } : {}) };
  }
  if (status === 404) return { ok: false, error: "closed" };
  if (status === 429) return { ok: false, error: "rate_limited" };
  return { ok: false, error: "error" };
}

// ── Verificación del correo ─────────────────────────────────────────────────────

/** Parámetros del enlace del correo (`?id=…&token=…`), validados como los valida el plano de control. */
export function parseVerifyParams(search: string): { id: number; token: string } | null {
  const q = new URLSearchParams(search);
  const rawId = q.get("id") ?? "";
  const token = q.get("token") ?? "";
  if (!/^[1-9]\d{0,15}$/.test(rawId)) return null;
  const id = Number(rawId);
  if (!Number.isSafeInteger(id) || token.length < 20 || token.length > 100) return null;
  return { id, token };
}

/** Dirección de la plataforma de la prueba a partir del dominio devuelto: solo un nombre de dominio (o URL https con él). */
export function platformUrl(domain: unknown): string | null {
  if (typeof domain !== "string") return null;
  const host = domain.trim().replace(/^https:\/\//i, "").replace(/\/+$/, "");
  if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host)) return null;
  return `https://${host.toLowerCase()}`;
}

export type VerifyOutcome =
  | { kind: "ready"; url: string | null; domain: string | null; endsAt: number | null }
  | { kind: "pending" }
  | { kind: "invalid"; renewable: boolean }
  | { kind: "closed" }
  | { kind: "rate_limited" }
  | { kind: "error" };

const toMs = (v: unknown): number | null => {
  if (typeof v !== "number" && typeof v !== "string") return null;
  const d = new Date(v).getTime();
  return Number.isNaN(d) ? null : d;
};

/** Traduce la respuesta de la verificación a un estado de la página. */
export function interpretVerify(status: number, body: unknown): VerifyOutcome {
  const j = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (status === 200 || status === 202) {
    const url = platformUrl(j.domain);
    if (j.activationPending === false && j.state === "active") return { kind: "ready", url, domain: url ? url.slice(8) : null, endsAt: toMs(j.endsAt) };
    return { kind: "pending" };
  }
  if (status === 403 || status === 400) return { kind: "invalid", renewable: j.renewable === true };
  if (status === 404) return { kind: "closed" };
  if (status === 429) return { kind: "rate_limited" };
  return { kind: "error" };
}

// ── Llamadas (sin credenciales; el `fetch` se inyecta para probarlas) ────────────

type Fetch = typeof fetch;
const timeout = (): AbortSignal | undefined => (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? AbortSignal.timeout(15_000) : undefined);
const post = (f: Fetch, url: string, body: unknown, extra: RequestInit = {}) =>
  f(url, { method: "POST", credentials: "omit", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: timeout(), ...extra });

/** Endpoint público del plano de control (`https://…/cp/v1/public`): solo https, o http en el propio equipo (laboratorio). */
export function safeEndpoint(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v.trim());
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

export async function registerTrialRequest(endpoint: string, body: Record<string, unknown>, f: Fetch = fetch): Promise<SignupOutcome> {
  let res: Response;
  try {
    res = await post(f, `${endpoint}/trial`, body);
  } catch {
    return { ok: false, error: "error" };
  }
  return interpretSignup(res.status, await res.json().catch(() => null));
}

export async function verifyTrialRequest(endpoint: string, id: number, token: string, f: Fetch = fetch): Promise<VerifyOutcome> {
  let res: Response;
  try {
    res = await post(f, `${endpoint}/trial/verify`, { id, token }, { referrerPolicy: "no-referrer" });
  } catch {
    return { kind: "error" };
  }
  return interpretVerify(res.status, await res.json().catch(() => ({})));
}

/** Reenvío del enlace de verificación: el plano de control responde siempre lo mismo (no revela si el correo existe). */
export async function resendVerificationRequest(endpoint: string, email: string, f: Fetch = fetch): Promise<"accepted" | "rate_limited" | "error"> {
  try {
    const res = await post(f, `${endpoint}/trial/resend`, { email });
    return res.status === 202 || res.status === 200 ? "accepted" : res.status === 429 ? "rate_limited" : "error";
  } catch {
    return "error";
  }
}

/** Contador anónimo del embudo (visita al formulario, inicio del formulario). Nunca falla ni bloquea. */
export function countFunnelStepRequest(endpoint: string, step: "visit" | "form_start", attribution: TrialAttribution | null, f: Fetch = fetch): void {
  void post(f, `${endpoint}/trial/funnel`, { step, ...(attribution ? { attribution } : {}) }, { keepalive: true, referrerPolicy: "no-referrer" }).catch(() => undefined);
}
