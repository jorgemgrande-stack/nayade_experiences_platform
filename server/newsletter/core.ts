/**
 * Newsletter · piezas puras (sin base de datos ni correo): validación del correo, enlaces, plantillas de los correos y
 * exportación a CSV y Excel. Todo lo que se prueba sin servicios externos vive aquí.
 *
 * Garantías:
 *  - El enlace de confirmación es aleatorio (256 bits), se guarda SOLO su huella SHA-256 y caduca a las 48 h.
 *  - El enlace de baja no caduca (una baja siempre tiene que poder pedirse): HMAC sobre empresa y suscriptor.
 *  - Los correos escapan todo lo que viene de una persona o de la configuración; nunca HTML sin escapar.
 *  - Las exportaciones neutralizan las fórmulas (=, +, -, @, tabulador, retorno) y nunca incluyen enlaces ni huellas.
 */
import crypto from "node:crypto";
import * as XLSX from "xlsx";
import { minimalKit, type TenantVisualKit } from "../brand/tenantVisualKit";
import { renderBrandedEmail } from "../mail/brandedLayout";

export const CONFIRM_TTL_MS = 48 * 60 * 60 * 1000;
/** Mínimo entre dos correos de confirmación al mismo correo, y tope por suscripción. */
export const CONFIRM_COOLDOWN_MS = 2 * 60 * 1000;
export const CONFIRM_MAX_SENDS = 5;
/** Idiomas con PLANTILLA de correo propia (los idiomas de los suscriptores son los públicos de la empresa, sin tope). */
export const LOCALES = ["de", "es", "en"] as const;
export type Locale = (typeof LOCALES)[number];
/** `imported`: contacto histórico sin consentimiento comercial acreditado (nunca recibe correos). */
export type SubscriberStatus = "pending" | "active" | "unsubscribed" | "imported";
export const STATUSES: readonly SubscriberStatus[] = ["pending", "active", "unsubscribed", "imported"];
export const STATUS_ES: Record<SubscriberStatus, string> = { pending: "Pendiente", active: "Activo", unsubscribed: "Baja", imported: "Histórico (sin consentimiento)" };

/**
 * Idioma de plantilla para un idioma de suscriptor: el suyo si tiene plantilla; si no, el principal de la empresa si la
 * tiene; si no, alemán (plantilla de fábrica de referencia).
 */
export function templateLocale(locale: unknown, tenantDefault?: unknown): Locale {
  const pick = (raw: unknown): Locale | null => {
    const l = typeof raw === "string" ? raw.trim().toLowerCase().split(/[-_]/)[0] : "";
    return (LOCALES as readonly string[]).includes(l) ? (l as Locale) : null;
  };
  return pick(locale) ?? pick(tenantDefault) ?? "de";
}

// ── Correo ──
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
/** Correo normalizado (minúsculas, sin espacios) o null si no es válido. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  if (e.length < 6 || e.length > 254 || !EMAIL_RE.test(e)) return null;
  if (e.includes("..")) return null;
  const tld = e.split("@")[1].split(".").pop() ?? "";
  return tld.length >= 2 ? e : null;
}
export const maskEmail = (e: string) => `${e.split("@")[0].slice(0, 2)}…@${e.split("@")[1] ?? ""}`;

export function normalizeLocale(raw: unknown, fallback: Locale = "de"): Locale {
  const l = typeof raw === "string" ? raw.trim().toLowerCase().slice(0, 2) : "";
  return (LOCALES as readonly string[]).includes(l) ? (l as Locale) : fallback;
}

// ── Enlaces ──
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const newConfirmToken = () => crypto.randomBytes(32).toString("base64url");
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Huella de la IP (nunca se guarda la dirección): HMAC con el secreto de la instalación y la empresa. */
export function ipFingerprint(ip: string | null | undefined, tenantId: string, secret: string): string | null {
  if (!ip || !secret) return null;
  return crypto.createHmac("sha256", secret).update(`newsletter:${tenantId}:${ip}`).digest("hex");
}

const UNSUB_RE = /^(\d{1,10})\.([A-Za-z0-9_-]{32})$/;
function unsubMac(secret: string, tenantId: string, id: number) {
  return crypto.createHmac("sha256", secret).update(`newsletter-unsub:${tenantId}:${id}`).digest("base64url").slice(0, 32);
}
export function unsubscribeToken(id: number, tenantId: string, secret: string): string {
  return `${id}.${unsubMac(secret, tenantId, id)}`;
}
/** Suscriptor de un enlace de baja con firma válida para la empresa, o null. */
export function verifyUnsubscribeToken(token: unknown, tenantId: string, secrets: readonly string[]): number | null {
  if (typeof token !== "string") return null;
  const m = UNSUB_RE.exec(token);
  if (!m) return null;
  const id = Number(m[1]);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const got = Buffer.from(m[2]);
  for (const s of secrets) {
    const want = Buffer.from(unsubMac(s, tenantId, id));
    if (want.length === got.length && crypto.timingSafeEqual(want, got)) return id;
  }
  return null;
}

// ── Textos legales ──
/** Versión del texto de consentimiento mostrado (cambia si la empresa cambia el texto). */
export const consentVersion = (text: string) => sha256(text).slice(0, 12);
export const cleanText = (v: unknown, max: number) =>
  (typeof v === "string" ? v : "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// ── Plantillas de los correos (editables desde el administrador, por idioma) ──
export interface MailTemplate {
  subject: string;
  /** Texto sin formato: un párrafo por bloque separado por una línea en blanco. */
  body: string;
}
export type TemplatesJson = { welcome?: Partial<Record<Locale, Partial<MailTemplate>>>; confirm?: Partial<Record<Locale, Partial<MailTemplate>>> };

/** Nombre de la empresa apto para un correo: una línea, sin caracteres de control (va al asunto). Vacío si no hay. */
export function mailBrand(raw: unknown): string {
  return typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) : "";
}

const WELCOME_BODY: Record<Locale, { hello: string; text: string; glad: string; bye: string }> = {
  es: { hello: "Hola,", text: "Gracias por unirte a nuestra comunidad.\n\nA partir de ahora recibirás cada semana inspiración, reflexiones y novedades para acompañarte en tu camino de crecimiento y conexión interior.", glad: "Me alegra que formes parte de este espacio.", bye: "Con cariño" },
  de: { hello: "Hallo,", text: "vielen Dank, dass du Teil unserer Gemeinschaft wirst.\n\nAb jetzt erhältst du jede Woche Inspiration, Gedanken und Neuigkeiten, die dich auf deinem Weg des Wachstums und der inneren Verbindung begleiten.", glad: "Ich freue mich, dass du diesen Raum mit uns teilst.", bye: "Mit Liebe" },
  en: { hello: "Hello,", text: "Thank you for joining our community.\n\nFrom now on you will receive inspiration, reflections and news every week to accompany you on your path of growth and inner connection.", glad: "I'm glad you are part of this space.", bye: "With love" },
};
const WELCOME_SUBJECT: Record<Locale, { brand: (b: string) => string; neutral: string }> = {
  es: { brand: (b) => `Bienvenida a ${b} ✨`, neutral: "Te damos la bienvenida ✨" },
  de: { brand: (b) => `Willkommen bei ${b} ✨`, neutral: "Herzlich willkommen ✨" },
  en: { brand: (b) => `Welcome to ${b} ✨`, neutral: "Welcome ✨" },
};

/**
 * Correo de bienvenida de fábrica: lleva el nombre de la empresa en curso (asunto y firma) y, sin nombre, queda neutro. Nunca nombra
 * a otra empresa. Solo es el valor de fábrica: lo que la empresa haya guardado (por campo e idioma) manda siempre.
 */
export function defaultWelcome(locale: Locale, brand?: string): MailTemplate {
  const b = mailBrand(brand);
  const p = WELCOME_BODY[locale];
  const s = WELCOME_SUBJECT[locale];
  return { subject: b ? s.brand(b) : s.neutral, body: `${p.hello}\n\n${p.text}\n\n${p.glad}\n\n${p.bye}${b ? `,\n\n${b}` : "."}` };
}
/** Sin nombre de empresa (neutra). Para el nombre propio, `defaultWelcome(locale, brand)`. */
export const DEFAULT_WELCOME: Record<Locale, MailTemplate> = { es: defaultWelcome("es"), de: defaultWelcome("de"), en: defaultWelcome("en") };
export const DEFAULT_CONFIRM: Record<Locale, MailTemplate> = {
  es: { subject: "Confirma tu inscripción a la newsletter", body: "Hola,\n\nHas pedido recibir nuestra newsletter semanal. Para confirmar que esta dirección es tuya, pulsa el botón de abajo.\n\nSi no has sido tú, ignora este correo: no recibirás nada." },
  de: { subject: "Bitte bestätige deine Anmeldung zum Newsletter", body: "Hallo,\n\ndu hast darum gebeten, unseren wöchentlichen Newsletter zu erhalten. Bitte bestätige mit dem Button unten, dass diese Adresse dir gehört.\n\nWenn du das nicht warst, ignoriere diese E-Mail: Du erhältst nichts." },
  en: { subject: "Please confirm your newsletter subscription", body: "Hello,\n\nYou asked to receive our weekly newsletter. Please confirm with the button below that this address is yours.\n\nIf it wasn't you, just ignore this email: you will receive nothing." },
};
/** Textos fijos de los correos y páginas de la newsletter por idioma (los genéricos de marca están en shared/brandUiText.ts). */
export const BUTTON: Record<Locale, { confirm: string; unsub: string; why: string; expires: string; visit: string; resubscribe: string; eyebrow: string }> = {
  es: { confirm: "Confirmar mi inscripción", unsub: "Darme de baja", why: "Recibes este correo porque esta dirección se inscribió a la newsletter.", expires: "El enlace caduca en 48 horas.", visit: "Visitar la web", resubscribe: "Inscribirme de nuevo", eyebrow: "Newsletter" },
  de: { confirm: "Anmeldung bestätigen", unsub: "Abmelden", why: "Du erhältst diese E-Mail, weil sich diese Adresse für den Newsletter angemeldet hat.", expires: "Der Link läuft in 48 Stunden ab.", visit: "Website besuchen", resubscribe: "Erneut anmelden", eyebrow: "Newsletter" },
  en: { confirm: "Confirm my subscription", unsub: "Unsubscribe", why: "You are receiving this email because this address subscribed to the newsletter.", expires: "The link expires in 48 hours.", visit: "Visit the website", resubscribe: "Subscribe again", eyebrow: "Newsletter" },
};

/** Plantilla efectiva: la guardada por la empresa o, en su defecto, la de fábrica (por campo). */
export function resolveTemplate(kind: "welcome" | "confirm", locale: string, json: TemplatesJson | null | undefined, tenantDefault?: string, brand?: string): MailTemplate {
  const l = templateLocale(locale, tenantDefault);
  const base = kind === "welcome" ? defaultWelcome(l, brand) : DEFAULT_CONFIRM[l];
  const mine = json?.[kind]?.[l];
  return { subject: cleanText(mine?.subject, 200) || base.subject, body: (typeof mine?.body === "string" ? mine.body : "").slice(0, 6000).trim() || base.body };
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Párrafos de texto plano del cuerpo (separados por línea en blanco). */
const paragraphs = (body: string) =>
  body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

export interface MailIdentity {
  brand: string;
  /** Datos de identificación del responsable (razón social, NIF, domicilio, contacto): una línea. */
  legalLine: string;
  logoUrl?: string | null;
  /** Nombre propio de la empresa para los textos de fábrica; vacío si no tiene (`brand` puede ser un texto de relleno). */
  ownBrand?: string;
  /** Kit visual de la empresa (marca, colores, enlaces). Sin él, un kit mínimo con `brand`/`legalLine`, colores neutros y sin logotipo. */
  kit?: TenantVisualKit;
}
export interface RenderedMail {
  subject: string;
  html: string;
  text: string;
}

/** Correo con la identidad de la empresa. `button`: enlace de acción (confirmación). `unsubscribeUrl`: pie de baja. */
export function renderMail(t: MailTemplate, locale: string, id: MailIdentity, o: { buttonUrl?: string; unsubscribeUrl?: string; tenantDefault?: string }): RenderedMail {
  const L = BUTTON[templateLocale(locale, o.tenantDefault)];
  const kit = id.kit ?? minimalKit({ brand: id.brand, legalLine: id.legalLine, logoUrl: id.logoUrl });
  const body = paragraphs(t.body);
  const site = kit.links.site(locale);
  // Confirmación: el botón es el enlace de confirmación y caduca. Bienvenida: sin enlace que consumir; «Visitar la web».
  const cta = o.buttonUrl ? { label: L.confirm, url: o.buttonUrl } : site ? { label: L.visit, url: site } : undefined;
  const m = renderBrandedEmail(kit, {
    locale,
    subject: t.subject,
    preheader: body[0]?.replace(/\s+/g, " ").slice(0, 140),
    eyebrow: L.eyebrow,
    title: t.subject,
    paragraphs: body,
    cta,
    showLinkFallback: !!o.buttonUrl,
    note: o.buttonUrl ? L.expires : undefined,
    footerNotes: [L.why],
    unsubscribe: o.unsubscribeUrl ? { label: L.unsub, url: o.unsubscribeUrl } : undefined,
  });
  return { subject: t.subject, html: m.html, text: m.text };
}

// ── Exportación ──
export interface ExportRow {
  email: string;
  status: SubscriberStatus;
  source: string;
  locale: string;
  signupLocale: string | null;
  name: string | null;
  createdAt: number;
  confirmedAt: number | null;
  unsubscribedAt: number | null;
  consentVersion: string | null;
}
export const EXPORT_HEADERS = ["Email", "Estado", "Origen", "Idioma", "Fecha de inscripción", "Fecha de confirmación", "Fecha de baja", "Versión del texto aceptado", "Idioma de alta", "Nombre"] as const;
const isoDate = (ms: number | null) => (ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 19) : "");

/** Neutraliza la inyección de fórmulas: una celda que empieza por = + - @ tabulador o retorno se antepone con ' */
export function safeCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}
const toCells = (r: ExportRow): string[] => [r.email, STATUS_ES[r.status] ?? r.status, r.source, r.locale, isoDate(r.createdAt), isoDate(r.confirmedAt), isoDate(r.unsubscribedAt), r.consentVersion ?? "", r.signupLocale ?? "", r.name ?? ""].map((c) => safeCell(c));

/** CSV para Excel en español: UTF-8 con BOM, separador «;» y comillas dobles. */
export function toCsv(rows: ExportRow[]): string {
  const q = (s: string) => `"${s.replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
  const lines = [EXPORT_HEADERS.map(q).join(";"), ...rows.map((r) => toCells(r).map(q).join(";"))];
  return `﻿${lines.join("\r\n")}\r\n`;
}
/** Libro Excel (.xlsx): todas las celdas son texto (nunca una fórmula) y la primera fila va en negrita. */
export function toXlsx(rows: ExportRow[]): Buffer {
  const aoa = [Array.from(EXPORT_HEADERS), ...rows.map(toCells)];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  for (const addr of Object.keys(ws)) {
    const c = ws[addr] as XLSX.CellObject | undefined;
    if (addr[0] !== "!" && c) {
      c.t = "s";
      delete (c as { f?: string }).f;
    }
  }
  ws["!cols"] = [{ wch: 36 }, { wch: 12 }, { wch: 22 }, { wch: 8 }, { wch: 20 }, { wch: 20 }, { wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 28 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Suscriptores");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
