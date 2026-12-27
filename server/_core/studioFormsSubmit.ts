/**
 * Elephant Studio — recorrido completo de un envío de formulario a medida (E-7).
 *
 * Orden: comprobación de origen → límite por visitante → formulario publicado → validación (campo trampa, tiempo
 * mínimo, campos) → verificación antirrobots (si la empresa la activó en ese formulario) → duplicado → oportunidad en
 * el CRM → constancia del envío (consentimiento, página de origen, UTM, huella de IP) → aviso al propietario.
 *
 * Todo lo que toca datos o servicios llega por `deps`: en producción son los de la empresa en curso (BD, bóveda de
 * credenciales y correo del tenant); en las pruebas, dobles en memoria por empresa. Ningún estado se comparte entre
 * empresas: las claves del límite incluyen la empresa y las credenciales se leen de la bóveda de la empresa.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import { IDEMPOTENCY_KEY_RE } from "../../shared/studio/formResult";
import { type BlockDataMap } from "../../shared/pageBlocks";
import { CAPTCHA_MESSAGES, type CaptchaConfig, type CaptchaVerdict } from "./studioFormsCaptcha";
import { describeLegalDocRef, type LegalDocRef } from "../../shared/studio/legalDoc";
import { evaluateFormSubmission, FormSubmitError, formRedirect, type FormAttachment, type FormConsent, type FormSubmission } from "./studioForms";

/** Dos envíos del mismo correo al mismo formulario en esta ventana no crean otra oportunidad: se anotan en la primera. */
export const FORM_DEDUPE_WINDOW_MS = 10 * 60 * 1000;
export const FORM_MAX_BODY_CHARS = 20_000;

export interface FormMeta {
  /** Página desde la que se envió (ruta, sin dominio) */
  page?: string;
  /** CAP-07: web de la que venía la persona (solo el dominio; el servidor lo sanea) */
  referrer?: string;
  utm?: Partial<Record<"source" | "medium" | "campaign" | "term" | "content", string>>;
}

export interface StudioSubmitInput extends Omit<FormSubmission, "files"> {
  /** Archivos en base64 */
  files?: Array<{ key: string; name: string; data: string }>;
  slug: string;
  blockId: string;
  meta?: FormMeta;
  captchaToken?: string;
  /** CAP-07: clave del intento (una por formulario abierto): repetir el envío con la misma clave no crea otra solicitud */
  idempotencyKey?: string;
  /** IP del visitante para Turnstile (`turnstileRemoteIp`); sin ella se usa la del envío */
  captchaIp?: string | null;
}

export interface SubmissionRecord {
  leadId: number;
  slug: string;
  blockId: string;
  formTitle: string;
  email: string;
  consent: (FormConsent & { given: boolean; at: number }) | null;
  /** CAP-07: constancia de la casilla comercial (null: el formulario no la ofrece); given=false también queda anotado */
  marketing?: (FormConsent & { given: boolean; at: number }) | null;
  ipHash: string | null;
  page: string;
  utm: Record<string, string>;
  duplicate: boolean;
  at: number;
}

export interface SubmitDeps {
  tenantId: string;
  now: () => number;
  /** Límite por visitante (true = puede enviar) */
  allow: (key: string) => boolean;
  getForm: (slug: string, blockId: string) => Promise<{ slug: string; data: BlockDataMap["form"]; localized?: BlockDataMap["form"] | null } | null>;
  /** Claves de Turnstile de LA EMPRESA (null = sin configurar) */
  /** null = sin claves; si la bóveda falla, lanza */
  captchaConfig: () => Promise<CaptchaConfig | null>;
  /** Turnstile activado en el formulario pero no utilizable: se registra para que se vea (nunca incluye datos de la persona) */
  onCaptchaUnavailable?: (reason: "not_configured" | "vault_error") => void;
  /** boolean (simple) o veredicto con la causa del fallo (mensaje distinto por causa) */
  verifyCaptcha: (token: string, secretKey: string, ip: string) => Promise<boolean | CaptchaVerdict>;
  /** CAP-17: versión PUBLICADA del documento legal al que remite la casilla (por su dirección); null si no existe o no es un documento legal. Tolerante: un fallo no rompe el envío. */
  resolveLegalDoc?: (url: string) => Promise<LegalDocRef | null>;
  /** Se avisa de la causa de un rechazo del antirrobots (para registrarla; nunca lleva datos de la persona) */
  onCaptchaRejected?: (reason: string) => void;
  findRecent: (email: string, slug: string, blockId: string, since: number) => Promise<{ leadId: number } | null>;
  createLead: (lead: { name: string; email: string; phone?: string; company?: string; message: string }) => Promise<number>;
  addLeadNote: (leadId: number, text: string) => Promise<void>;
  recordSubmission: (r: SubmissionRecord) => Promise<void>;
  /** CAP-07: registro versionado de cada casilla de consentimiento mostrada. Opcional y tolerante: un fallo no rompe el envío. */
  recordConsents?: (c: ConsentCapture) => Promise<void>;
  /** Aviso al propietario: nunca lanza ni retrasa la respuesta */
  notifyOwner: (n: OwnerNotice) => Promise<void>;
  /** Guarda los adjuntos en el almacén privado de la empresa; devuelve sus ids. Si falla uno, no deja ninguno. */
  saveFiles?: (files: FormAttachment[]) => Promise<string[]>;
  attachFiles?: (ids: string[], leadId: number) => Promise<void>;
  discardFiles?: (ids: string[]) => Promise<void>;
  /** Serializa los envíos del mismo correo y formulario (dos a la vez no crean dos oportunidades) */
  lock: <T>(key: string, fn: () => Promise<T>) => Promise<T>;
  ipSecret: string;
}

/** Casillas de consentimiento mostradas en el formulario PUBLICADO (el servidor decide cuáles; el navegador solo dice si marcó). */
export interface ConsentCapture {
  email: string;
  leadId: number;
  locale: string;
  source: string;
  ipHash: string | null;
  boxes: Array<{ purpose: "privacy" | "marketing_email"; text: string; given: boolean; docRef?: LegalDocRef }>;
}

export interface OwnerNotice {
  leadId: number;
  duplicate: boolean;
  formTitle: string;
  page: string;
  name: string;
  email: string;
  phone?: string;
  message: string;
}

export type StudioSubmitResult =
  /** `reference`: código corto que la persona ve y que queda anotado en la oportunidad del CRM; `duplicate`: el servidor ya tenía este envío */
  | { ok: true; id: number; message: string; redirectUrl: string; reference: string; duplicate: boolean }
  | { ok: false; errors: Record<string, string> };

export class StudioSubmitError extends Error {
  constructor(readonly code: "NOT_FOUND" | "TOO_MANY_REQUESTS" | "BAD_REQUEST" | "FORBIDDEN", message: string) {
    super(message);
  }
}

const hostOf = (u: string): string | null => {
  try {
    return new URL(u).host.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * La petición viene de la propia web (CSRF). Orden: `Origin`; si falta o es «null» (algunos navegadores lo mandan así
 * tras redirecciones), `Referer`. El sitio que la atiende son las cabeceras del proxy (`X-Forwarded-Host`) y `Host`: en
 * el dominio propio de la empresa o en su subdominio de la plataforma/vista previa, ambos son el que visita la persona.
 * Sin `Origin` ni `Referer` (llamadas que no son de un navegador, o navegadores con la referencia desactivada) se
 * ADMITE para no romper formularios legítimos: quedan el límite por IP, el campo trampa, el tiempo mínimo y Turnstile.
 * Con cabecera presente que no coincide con el sitio, se rechaza.
 */
export function sameSiteRequest(h: { origin?: string; referer?: string; hosts: Array<string | undefined> }): boolean {
  const hosts = h.hosts.map((x) => (x ?? "").split(",")[0].trim().toLowerCase()).filter(Boolean);
  const matches = (url: string) => {
    const got = hostOf(url);
    return !!got && hosts.includes(got);
  };
  if (h.origin && h.origin !== "null") return matches(h.origin);
  if (h.referer) return matches(h.referer);
  return !h.origin; // «null» sin Referer: contexto aislado, se rechaza; sin cabeceras: se admite
}

/** Exclusión mutua en memoria por clave (sin capacidad global: envíos distintos nunca se esperan entre sí). */
const chains = new Map<string, Promise<unknown>>();
export async function keyedLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(key) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  chains.set(key, tail);
  try {
    return await run;
  } finally {
    if (chains.get(key) === tail) chains.delete(key);
  }
}

/** Huella de la IP (nunca se guarda la dirección): HMAC con el secreto de la instalación y la empresa. Sin secreto, nada. */
export function ipFingerprint(ip: string, tenantId: string, secret: string): string | null {
  if (!ip || !secret) return null;
  return createHmac("sha256", secret).update(`studio-form:${tenantId}:${ip}`).digest("hex");
}

/** Referencia corta de un envío (p. ej. «R-7K2M9QXA»): aleatoria, sin relación con el número interno de la oportunidad. */
export function newSubmissionReference(): string {
  return "R-" + randomBytes(5).toString("hex").toUpperCase().slice(0, 8);
}

/** Dominio de la web de la que venía la persona (nunca la dirección completa: puede llevar datos personales). */
export function cleanReferrer(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) return "";
  const host = hostOf(v.trim()) ?? (/^[a-z0-9.-]{3,100}$/i.test(v.trim()) ? v.trim().toLowerCase() : null);
  return host && /^[a-z0-9.-]{3,100}(:\d{1,5})?$/.test(host) ? host.slice(0, 100) : "";
}

/** Reintentos con la misma clave: devuelven el resultado del primero (también si aún está en curso). */
const IDEM_TTL_MS = 30 * 60 * 1000;
const IDEM_MAX = 5000;
const idem = new Map<string, { at: number; p: Promise<StudioSubmitResult> }>();
export function resetIdempotencyForTests() { idem.clear(); }

const cleanPath = (v: unknown) => (typeof v === "string" && /^\/[^\s<>"']{0,199}$/.test(v) ? v : "");
function cleanUtm(u: FormMeta["utm"]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ["source", "medium", "campaign", "term", "content"] as const) {
    const v = u?.[k];
    if (typeof v === "string") {
      const t = v.replace(/[^A-Za-z0-9À-ɏ _.:|/+-]/g, "").trim().slice(0, 100);
      if (t) out[k] = t;
    }
  }
  return out;
}

export async function processStudioSubmission(input: StudioSubmitInput, ip: string, deps: SubmitDeps): Promise<StudioSubmitResult> {
  const key = input.idempotencyKey && IDEMPOTENCY_KEY_RE.test(input.idempotencyKey) ? `${deps.tenantId}:${input.slug}:${input.blockId}:${input.idempotencyKey}` : "";
  if (!key) return processOnce(input, ip, deps);
  const now = deps.now();
  const hit = idem.get(key);
  if (hit && now - hit.at < IDEM_TTL_MS) {
    const first = await hit.p.catch(() => null);
    if (first?.ok) return { ...first, duplicate: true };
    // El primero falló o no era válido: este intento vuelve a evaluarse
  }
  if (idem.size >= IDEM_MAX) Array.from(idem.entries()).forEach(([k, v]) => { if (now - v.at >= IDEM_TTL_MS || idem.size >= IDEM_MAX) idem.delete(k); });
  const p = processOnce(input, ip, deps);
  idem.set(key, { at: now, p });
  try {
    const r = await p;
    if (!r.ok) idem.delete(key);
    return r;
  } catch (e) {
    idem.delete(key);
    throw e;
  }
}

async function processOnce(input: StudioSubmitInput, ip: string, deps: SubmitDeps): Promise<StudioSubmitResult> {
  if (JSON.stringify(input.values).length > FORM_MAX_BODY_CHARS) throw new StudioSubmitError("BAD_REQUEST", "El formulario es demasiado largo.");
  const found = await deps.getForm(input.slug, input.blockId);
  if (!found) throw new StudioSubmitError("NOT_FOUND", "Este formulario ya no está disponible.");
  const form = found.data;
  if (!deps.allow(`${deps.tenantId}:${found.slug}:${ip || "desconocida"}`)) {
    throw new StudioSubmitError("TOO_MANY_REQUESTS", "Has enviado varios formularios seguidos. Espera unos minutos e inténtalo de nuevo.");
  }
  let result;
  try {
    const files = input.files?.map((f) => ({ key: f.key, name: f.name, data: Buffer.from(f.data, "base64") }));
    result = evaluateFormSubmission(form, { ...input, files }, { slug: found.slug, localized: found.localized ?? null });
  } catch (e) {
    if (e instanceof FormSubmitError) throw new StudioSubmitError("BAD_REQUEST", e.message);
    throw e;
  }
  // Mensaje de confirmación en el idioma de la página desde la que se envió (si el formulario está traducido)
  const okMessage = found.localized?.successMessage?.trim() || form.successMessage;
  const success = (id: number, reference = "", duplicate = false): StudioSubmitResult => ({ ok: true, id, message: okMessage, redirectUrl: formRedirect(form.redirectUrl), reference, duplicate });
  if (result.kind === "invalid") return { ok: false, errors: result.errors };
  // A un envío automático se le responde igual que a uno bueno, sin guardarlo
  if (result.kind === "spam") return success(0);

  // Antirrobots de la empresa: solo si activó Turnstile en este formulario Y tiene sus claves (las de otra empresa nunca valen)
  if (form.captcha === "on") {
    let cfg: CaptchaConfig | null = null;
    let reason: "not_configured" | "vault_error" = "not_configured";
    try {
      cfg = await deps.captchaConfig();
    } catch {
      reason = "vault_error";
    }
    // FALLA CERRADO: activado en el formulario pero sin claves utilizables (o con la bóveda caída) no se acepta el envío
    if (!cfg) {
      deps.onCaptchaUnavailable?.(reason);
      return { ok: false, errors: { captcha: "La verificación antirrobots no está disponible ahora mismo. Inténtalo de nuevo en unos minutos." } };
    }
    let verdict: boolean | CaptchaVerdict;
    try {
      verdict = input.captchaToken ? await deps.verifyCaptcha(input.captchaToken, cfg.secretKey, input.captchaIp === undefined ? ip : (input.captchaIp ?? "desconocida")) : { ok: false, reason: "missing" };
    } catch {
      verdict = { ok: false, reason: "unavailable" };
    }
    const passed = typeof verdict === "boolean" ? verdict : verdict.ok;
    if (!passed) {
      const reason = typeof verdict === "boolean" ? (input.captchaToken ? "invalid" : "missing") : (verdict as { reason: keyof typeof CAPTCHA_MESSAGES }).reason;
      deps.onCaptchaRejected?.(reason);
      return { ok: false, errors: { captcha: CAPTCHA_MESSAGES[reason as keyof typeof CAPTCHA_MESSAGES] ?? CAPTCHA_MESSAGES.invalid } };
    }
  }

  // CAP-17: la versión del documento que la persona aceptó se fija en el momento del envío (la PUBLICADA entonces)
  let docRef: LegalDocRef | null = null;
  if (result.consent && form.consentDocUrl && deps.resolveLegalDoc) {
    try {
      docRef = await deps.resolveLegalDoc(form.consentDocUrl);
    } catch {
      docRef = null;
    }
  }
  const now = deps.now();
  const page = cleanPath(input.meta?.page) || `/${found.slug}`;
  const utm = cleanUtm(input.meta?.utm);
  const referrer = cleanReferrer(input.meta?.referrer);
  const reference = newSubmissionReference();
  const sourceLabel = (form.sourceLabel ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 60);
  const title = form.title || "Formulario de la web";
  // Atribución visible en la oportunidad del CRM: referencia, página de origen, web de procedencia, etiqueta de la empresa y campaña (UTM)
  const extra = [`Referencia: ${reference}`, `Origen: ${page}`, ...(referrer ? [`Procedencia (web de la que venía): ${referrer}`] : []), ...(sourceLabel ? [`Etiqueta de procedencia: ${sourceLabel}`] : []), ...Object.entries(utm).map(([k, v]) => `UTM ${k}: ${v}`)];
  if (result.consent) extra.push(`Consentimiento RGPD: aceptado el ${new Date(now).toISOString()} · texto v${result.consent.version}: «${result.consent.text}»${docRef ? ` · documento aceptado: ${describeLegalDocRef(docRef)}` : ""}`);
  if (result.marketing) extra.push(result.marketing.given ? `Novedades comerciales (consentimiento separado): ACEPTADAS el ${new Date(now).toISOString()} · texto v${result.marketing.version}: «${result.marketing.text}»` : `Novedades comerciales (consentimiento separado): NO aceptadas · texto v${result.marketing.version}`);
  const message = [result.lead.message, "", ...extra].join("\n").slice(0, 8000);
  const lead = { ...result.lead, message };
  const record = (leadId: number, duplicate: boolean): SubmissionRecord => ({
    leadId,
    slug: found.slug,
    blockId: input.blockId,
    formTitle: title.slice(0, 200),
    email: lead.email,
    consent: result.consent ? { ...result.consent, given: true, at: now } : null,
    marketing: result.marketing ? { ...result.marketing, at: now } : null,
    ipHash: ipFingerprint(ip, deps.tenantId, deps.ipSecret),
    page,
    utm,
    duplicate,
    at: now,
  });

  const consents = async (leadId: number) => {
    if (!deps.recordConsents) return;
    const boxes: ConsentCapture["boxes"] = [];
    // La versión del documento va en el texto registrado: cada versión del documento es una versión distinta del texto aceptado
    if (result.consent) boxes.push({ purpose: "privacy", text: docRef ? `${result.consent.text} [Documento: ${describeLegalDocRef(docRef)}]` : result.consent.text, given: true, ...(docRef ? { docRef } : {}) });
    if (result.marketing) boxes.push({ purpose: "marketing_email", text: result.marketing.text, given: result.marketing.given });
    if (!boxes.length) return;
    try {
      await deps.recordConsents({ email: lead.email, leadId, locale: /^\/([a-z]{2})(?:\/|$)/.exec(page)?.[1] ?? "main", source: `form:${found.slug}:${input.blockId}`.slice(0, 160), ipHash: ipFingerprint(ip, deps.tenantId, deps.ipSecret), boxes });
    } catch (e) {
      console.warn("[studioForms] no se pudo guardar el registro de consentimientos:", (e as Error).message);
    }
  };

  const notify = (leadId: number, duplicate: boolean) => {
    if (form.notifyOwner === "on") void deps.notifyOwner({ leadId, duplicate, formTitle: title, page, name: lead.name, email: lead.email, phone: lead.phone, message }).catch(() => {});
  };

  // Los archivos se guardan ANTES de crear la oportunidad: si el almacén falla, no queda una solicitud sin sus documentos
  let stored: string[] = [];
  if (result.files.length) {
    try {
      if (!deps.saveFiles) throw new Error("sin almacén de adjuntos");
      stored = await deps.saveFiles(result.files);
    } catch (e) {
      console.error("[studioForms] no se pudieron guardar los adjuntos:", (e as Error).message);
      return { ok: false, errors: { files: "No hemos podido guardar tus archivos. Inténtalo de nuevo en unos minutos." } };
    }
  }

  const { id, duplicate } = await deps.lock(`${deps.tenantId}:${found.slug}:${input.blockId}:${createHash("sha256").update(lead.email).digest("hex").slice(0, 32)}`, async () => {
    const prev = await deps.findRecent(lead.email, found.slug, input.blockId, now - FORM_DEDUPE_WINDOW_MS);
    if (prev) {
      // Mismo correo y formulario hace un momento: no se crea otra oportunidad, se anota en la que ya existe
      await deps.addLeadNote(prev.leadId, `Nuevo envío del mismo formulario (${new Date(now).toISOString()}):\n${message}`);
      await deps.attachFiles?.(stored, prev.leadId);
      await deps.recordSubmission(record(prev.leadId, true));
      await consents(prev.leadId);
      notify(prev.leadId, true);
      return { id: prev.leadId, duplicate: true };
    }
    let leadId: number;
    try {
      leadId = await deps.createLead(lead);
    } catch (e) {
      await deps.discardFiles?.(stored);
      throw e;
    }
    await deps.attachFiles?.(stored, leadId);
    await deps.recordSubmission(record(leadId, false));
    await consents(leadId);
    notify(leadId, false);
    return { id: leadId, duplicate: false };
  });
  return success(id, reference, duplicate);
}

