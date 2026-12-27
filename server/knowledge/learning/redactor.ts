/**
 * Redactor de datos personales (puro, determinista, sin red). Se aplica a TODA pregunta antes de agruparla o guardarla.
 * Es una defensa en profundidad, no una garantía: lo que no reconoce (p. ej. un nombre sin pista previa) lo frena además
 * el umbral de interlocutores distintos y la revisión humana obligatoria. Se prefiere sobre-redactar a dejar pasar.
 */
export const PLACEHOLDERS = ["[email]", "[iban]", "[telefono]", "[numero]", "[documento]", "[enlace]", "[direccion]", "[cp]", "[nombre]"] as const;

const rx = (src: string, flags: string) => new RegExp(src, flags);
const digits = (s: string) => s.replace(/\D/g, "").length;

const RULES: Array<{ re: RegExp; to: string | ((m: string, ...g: string[]) => string) }> = [
  { re: rx(String.raw`[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+`, "giu"), to: "[email]" },
  { re: /https?:\/\/\S+|www\.\S+/gi, to: "[enlace]" },
  { re: /\b[a-z]{2}\d{2}(?:[ -]?[a-z0-9]{4}){2,7}(?:[ -]?[a-z0-9]{1,4})?\b/gi, to: (m) => (digits(m) >= 8 ? "[iban]" : m) },
  { re: /\b\d(?:[ -]?\d){12,18}\b/g, to: "[numero]" },
  { re: /\b[xyz]?\d{7,8}[a-z]\b/gi, to: "[documento]" },
  { re: /(?:\+|00)?\d[\d\s().-]{5,}\d/g, to: (m) => (digits(m) >= 7 ? "[telefono]" : m) },
  { re: rx(String.raw`\b(?:calle|c\/|avenida|avda\.?|av\.|plaza|paseo|camino|carrer|carretera|street|road|avenue)\s+[^,.;\n]{1,40}`, "giu"), to: "[direccion]" },
  { re: rx(String.raw`\b[\p{L}-]+(?:straße|strasse|str\.|weg|gasse|platz|allee)\s*\d*[a-z]?`, "giu"), to: "[direccion]" },
  { re: /\b\d{5}\b/g, to: "[cp]" },
  {
    re: rx(String.raw`\b(me llamo|mi nombre es|mi apellido es|soy|ich hei(?:ß|ss)e|ich bin|mein name ist|my name is|i am|i'm|llamo|sr\.?|sra\.?|don|doña|herr|frau|mr\.?|mrs\.?|ms\.?)\s+\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+){0,3}`, "giu"),
    to: (_m, cue) => `${cue} [nombre]`,
  },
];

export function redactPersonalData(text: string): string {
  let out = text.replace(/\s+/g, " ").trim();
  for (const r of RULES) out = out.replace(r.re, r.to as never);
  return out.replace(/\s+/g, " ").trim();
}

export function containsPersonalData(text: string): boolean {
  return redactPersonalData(text) !== text.replace(/\s+/g, " ").trim();
}

export function placeholderCount(text: string): number {
  return (text.match(/\[(?:email|iban|telefono|numero|documento|enlace|direccion|cp|nombre)\]/g) ?? []).length;
}
