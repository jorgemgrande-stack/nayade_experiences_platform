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

const PASSWORD_WORD = String.raw`(?:contrase(?:ñ|n)a|password|passwort|kennwort|pwd|clave(?: de acceso| del? wi-?fi| wi-?fi)|pin)`;
/** «… del wifi», «… de mi cuenta», «… für das WLAN» */
const PASSWORD_OF = String.raw`(?:\s+(?:wi-?fi|wlan))?(?:\s+(?:de|del|para|für|von|vom|for|of|to)(?:\s+[\p{L}\p{N}_-]+){1,3}?)?`;
const PASSWORD_SEP = String.raw`(?:\s*[:=]\s*|\s+(?:es|ist|is|lautet|sería|será)\s+)["'«“„]?`;
/** Lo que se dice DE una contraseña y no es la contraseña («es incorrecta», «ist abgelaufen», «is not working») */
const NOT_A_PASSWORD = String.raw`(?!(?:${[
  "el|la|lo|los|las|un|una|muy|no|ni|ya|mi|tu|su|esta|este|esa|ese|que|como|para|por|donde|cuando|igual|misma|mismo|incorrecta|correcta|errónea|falsa|válida|inválida|segura|insegura|obligatoria|opcional|necesaria|gratis|gratuita|larga|corta|débil|fuerte|diferente|distinta|personal|privada|secreta|olvidada|caducada|demasiado|importante|nueva|nuevo|obligatorio|necesario|seguro|incorrecto|correcto|válido|inválido|sencilla|sencillo|única|único|temporal",
  "der|die|das|ein|eine|nicht|kein|keine|sehr|schon|noch|auch|jetzt|leider|zu|falsch|richtig|korrekt|sicher|unsicher|erforderlich|optional|kostenlos|gleich|gleiche|dasselbe|derselbe|lang|kurz|schwach|stark|geheim|privat|dein|sein|ihr|mein|dieses|dieser|abgelaufen|ungültig|gültig|vergessen|neu|wichtig|einfach|vorläufig",
  "the|an|not|very|incorrect|correct|wrong|right|required|free|same|different|secure|safe|weak|strong|secret|expired|invalid|valid|working|broken|too|long|short|your|my|their|this|that|forgotten|missing|important|new|mandatory|temporary",
].join("|")})[.,;!?)"'»”“]*(?:\s|$))`;

// El orden importa al tachar: lo más largo y específico primero
const RULES: Rule[] = [
  { kind: "api_key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g },
  { kind: "api_key", re: /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g },
  { kind: "api_key", re: /\b(?:sk|pk|rk|whsec)[-_][\w-]{16,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_\w{20,}|\bxox[abprs]-[\w-]{10,}|\bAIza[\w-]{30,}|\bEAA[A-Za-z0-9]{30,}/g },
  { kind: "api_key", re: /\bbearer\s+[\w.~+/-]{20,}|\b(?:api[ _-]?key|api[ _-]?secret|access[ _-]?token|token|secret|clave api)\s*[:=]\s*\S{8,}/gi },
  { kind: "api_key", re: /\b[\w-]{32,}\b/g, ok: (m) => /\d/.test(m) && /[a-z]/.test(m) && /[A-Z]/.test(m) },
  // Con «:» o «=» cuenta cualquier valor
  { kind: "password", re: new RegExp(String.raw`\b${PASSWORD_WORD}${PASSWORD_OF}\s*[:=]\s*\S{3,}`, "giu") },
  // Con cifras o símbolos es una contraseña; una palabra corriente solo cuenta si cierra la frase o es «la mía»
  { kind: "password", re: new RegExp(String.raw`\b${PASSWORD_WORD}${PASSWORD_OF}${PASSWORD_SEP}${NOT_A_PASSWORD}(?=\S*[\d!@#$%^&*_?])\S{4,}`, "giu") },
  { kind: "password", re: new RegExp(String.raw`\b${PASSWORD_WORD}${PASSWORD_OF}${PASSWORD_SEP}${NOT_A_PASSWORD}[\p{L}-]{3,}["'»”“]?(?=\s*(?:$|[.,;!)\n]|(?:y|und|and)\s))`, "giu") },
  { kind: "password", re: new RegExp(String.raw`\b(?:mi|mein|my)\s+${PASSWORD_WORD}${PASSWORD_OF}${PASSWORD_SEP}${NOT_A_PASSWORD}\S{3,}`, "giu") },
  { kind: "email", re: new RegExp(String.raw`[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+`, "gu") },
  { kind: "iban", re: /\b[a-z]{2}\d{2}(?:[ -]?[a-z0-9]{4}){2,7}(?:[ -]?[a-z0-9]{1,3})?\b/gi, ok: (m) => digits(m).length >= 10 },
  { kind: "card", re: /\b\d(?:[ -]?\d){12,18}\b/g, ok: (m) => luhn(digits(m)) },
  { kind: "id_document", re: /\b(?:\d{8}-?|[xyz]-?\d{7}-?)[a-z]\b/gi },
  { kind: "id_document", re: /\b\d{8} [A-Z]\b/g },
  // Con prefijo internacional; nacionales de España y de Alemania. Un importe seguido de moneda no es un teléfono
  { kind: "phone", re: /(?:\+|(?<![\d.,])\b00)\d[\d ().\/-]{6,}\d/g, ok: (m) => digits(m).length >= 8 },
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
