/**
 * Secretos y datos personales en texto escrito a mano antes de enviarlo a la IA (puro y determinista). Devuelve solo la
 * CLASE de dato encontrada, nunca el valor. Es una red de seguridad: no reconoce, por ejemplo, un nombre o una dirección.
 */
export const SENSITIVE_KINDS = ["api_key", "password", "iban", "card", "email", "phone", "id_document"] as const;
export type SensitiveKind = (typeof SENSITIVE_KINDS)[number];

const digits = (s: string) => s.replace(/\D/g, "");

function luhn(n: string): boolean {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2 && (d *= 2) > 9) d -= 9;
    sum += d;
  }
  return sum % 10 === 0;
}

interface Rule { kind: SensitiveKind; re: RegExp; ok?: (match: string) => boolean }

const PASSWORD_WORD = String.raw`(?:contrase(?:ñ|n)a|password|passwort|kennwort|pwd|clave de acceso|pin)`;

// El orden importa al tachar: lo más largo y específico primero
const RULES: Rule[] = [
  { kind: "api_key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g },
  { kind: "api_key", re: /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g },
  { kind: "api_key", re: /\b(?:sk|pk|rk|whsec)[-_][\w-]{16,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bAIza[\w-]{30,}|\bEAA[A-Za-z0-9]{30,}/g },
  { kind: "api_key", re: /\bbearer\s+[\w.~+/-]{20,}|\b(?:api[ _-]?key|api[ _-]?secret|access[ _-]?token|token|secret|clave api)\s*[:=]\s*\S{8,}/gi },
  { kind: "api_key", re: /\b[\w-]{32,}\b/g, ok: (m) => /\d/.test(m) && /[a-z]/.test(m) && /[A-Z]/.test(m) },
  { kind: "password", re: new RegExp(String.raw`\b${PASSWORD_WORD}\s*[:=]\s*\S{3,}`, "gi") },
  { kind: "password", re: new RegExp(String.raw`\b(?:mi|mein|my)\s+${PASSWORD_WORD}\s+(?:es|ist|is)\s+\S{3,}`, "gi") },
  { kind: "password", re: new RegExp(String.raw`\b${PASSWORD_WORD}\s+(?:es|ist|is)\s+(?=\S*[\d!@#$%^&*_])\S{4,}`, "gi") },
  { kind: "email", re: new RegExp(String.raw`[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+`, "gu") },
  { kind: "iban", re: /\b[a-z]{2}\d{2}(?:[ -]?[a-z0-9]{4}){2,7}(?:[ -]?[a-z0-9]{1,3})?\b/gi, ok: (m) => digits(m).length >= 10 },
  { kind: "card", re: /\b\d(?:[ -]?\d){12,18}\b/g, ok: (m) => luhn(digits(m)) },
  { kind: "id_document", re: /\b(?:\d{8}-?|[xyz]-?\d{7}-?)[a-z]\b/gi },
  { kind: "id_document", re: /\b\d{8} [A-Z]\b/g },
  // Con prefijo internacional; nacionales de España y de Alemania. Un importe seguido de moneda no es un teléfono
  { kind: "phone", re: /(?:\+|\b00)\d[\d ().\/-]{6,}\d/g, ok: (m) => digits(m).length >= 8 },
  { kind: "phone", re: /\b[6789]\d{2}(?:[ .-]?\d{3}){2}\b(?!\s*(?:€|eur))/gi },
  { kind: "phone", re: /\b[6789]\d{2}(?:[ .-]\d{2}){3}\b(?!\s*(?:€|eur))/gi },
  { kind: "phone", re: /\b0[1-9]\d{1,3}[ \/-]?\d{5,8}\b/g },
];

const prepare = (s: string) => s.replace(/[\u00a0\u2009\u202f]/g, " ").replace(/[\u200b-\u200d\u2060\ufeff]/g, "");

/** Sustituye cada dato reconocido y dice de qué clases había. */
export function maskSensitive(text: string, mask = "[…]"): { text: string; kinds: SensitiveKind[] } {
  const found = new Set<SensitiveKind>();
  let out = prepare(text);
  for (const r of RULES) {
    out = out.replace(r.re, (m) => {
      if (r.ok && !r.ok(m)) return m;
      found.add(r.kind);
      return mask;
    });
  }
  return { text: out, kinds: SENSITIVE_KINDS.filter((k) => found.has(k)) };
}

export const sensitiveKinds = (text: string): SensitiveKind[] => maskSensitive(text).kinds;
