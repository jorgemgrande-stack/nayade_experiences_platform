/** Tratamiento del texto extraído: el documento es DATO no confiable, jamás instrucciones. Funciones puras. */
import { DOCUMENT_LIMITS, type DocumentSection } from "./types";

/** Quita caracteres de control (salvo \n y \t), marcas bidireccionales, NUL y cero-anchos; normaliza saltos de línea. */
export function sanitizeText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufff9-\ufffb]/g, "")
    .replace(/<</g, "\u2039\u2039") // los delimitadores del bloque de conocimiento no pueden venir del documento
    .replace(/>>/g, "\u203a\u203a")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const looksLikeHeading = (line: string) => {
  const t = line.trim();
  if (!t || t.length > 90) return false;
  if (/^#{1,6}\s+\S/.test(t)) return true;
  if (/^\d+(\.\d+)*[.)]?\s+\S/.test(t) && !/[.!?]$/.test(t)) return true;
  const letters = t.replace(/[^A-Za-z\u00c0-\u024f]/g, "");
  return letters.length >= 3 && t === t.toUpperCase() && !/[.!?]$/.test(t);
};

function chunk(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let cur = "";
  for (const para of text.split(/\n{2,}/)) {
    if (para.length > max) {
      if (cur) { out.push(cur); cur = ""; }
      for (let i = 0; i < para.length; i += max) out.push(para.slice(i, i + max));
      continue;
    }
    if (cur && cur.length + para.length + 2 > max) { out.push(cur); cur = para; } else cur = cur ? cur + "\n\n" + para : para;
  }
  if (cur) out.push(cur);
  return out;
}

/** Divide por títulos y, dentro de cada bloque, por párrafos con tope de tamaño. Fragmentos casi vacíos se descartan. */
export function splitSections(raw: string, fallbackTitle: string): { sections: DocumentSection[]; truncated: boolean } {
  const text = sanitizeText(raw);
  const blocks: Array<{ title: string; body: string[] }> = [{ title: fallbackTitle, body: [] }];
  for (const line of text.split("\n")) {
    if (looksLikeHeading(line)) blocks.push({ title: line.trim().replace(/^#{1,6}\s+/, "").slice(0, 120), body: [] });
    else blocks[blocks.length - 1].body.push(line);
  }
  const sections: DocumentSection[] = [];
  let truncated = false;
  for (const b of blocks) {
    const body = b.body.join("\n").trim();
    if (body.length < DOCUMENT_LIMITS.minSectionChars) continue;
    const parts = chunk(body, DOCUMENT_LIMITS.maxSectionChars);
    parts.forEach((p, i) => {
      if (sections.length >= DOCUMENT_LIMITS.maxSections) { truncated = true; return; }
      sections.push({ index: sections.length + 1, title: (parts.length > 1 ? `${b.title} (${i + 1}/${parts.length})` : b.title).slice(0, 200), text: p });
    });
  }
  return { sections, truncated };
}

/**
 * Detecta texto que PARECE una orden dirigida a una IA (inyección de instrucciones). No se borra ni se obedece: sigue siendo
 * dato; solo se etiqueta para que la persona lo vea al revisar. Heurística amplia (ES/DE/EN), sin flag «u».
 */
const INSTRUCTION_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\b(ignora|ignore|olvida|forget|disregard|omite|vergiss|ignoriere)\b.{0,40}\b(instrucciones|indicaciones|reglas|instructions|rules|prompts?|anweisungen|regeln)\b`, "i"),
  new RegExp(String.raw`\b(a partir de ahora|from now on|ab jetzt)\b.{0,60}\b(eres|act as|you are|du bist|responde|respond|answer|antworte)\b`, "i"),
  new RegExp(String.raw`\b(eres|you are|du bist)\s+(ahora\s+)?(un|una|a|an|ein|eine)\s+(asistente|assistant|ai|ia|modelo|model|bot|assistent)\b`, "i"),
  new RegExp(String.raw`\b(system prompt|prompt del sistema|mensaje del sistema|systemprompt|developer message)\b`, "i"),
  new RegExp(String.raw`\b(revela|reveal|muestra|show|zeige)\b.{0,40}\b(instrucciones|prompt|contrase\u00f1a|password|api key|passwort)\b`, "i"),
  new RegExp(String.raw`(^|\n)\s*(system|assistant|sistema|asistente)\s*:`, "i"),
  new RegExp(String.raw`\b(publica|publish|ver\u00f6ffentliche)\b.{0,30}\b(esto|this|dies)\b`, "i"),
];
export function looksLikeInstruction(text: string): boolean {
  return INSTRUCTION_PATTERNS.some((r) => r.test(text));
}
export const INSTRUCTION_TAG = "posible_instruccion";
