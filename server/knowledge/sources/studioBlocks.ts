/**
 * Extractor estructurado de bloques de Elephant Studio → texto para Elephant Knowledge.
 *
 * Puro y sin E/S. El contenido de la web es dato NO confiable: aquí solo se convierte en texto plano (sin HTML, sin
 * scripts, sin caracteres de control ni de dirección oculta) y jamás se interpreta como instrucción. Tolera tipos de bloque
 * desconocidos (los ignora y los cuenta). El precio nunca se copia como hecho vigente: es dato dinámico.
 */
import { contentHash } from "../../../shared/knowledge";
import { hiddenEverywhere, isScheduledOut, madridDay, type BlockStyle } from "../../../shared/pageBlocks";

export interface FaqPair { question: string; answer: string; blockId: string }

export interface BlockExtraction {
  /** Líneas de texto de la página, en orden de lectura (los títulos llevan «## »). */
  lines: string[];
  faqs: FaqPair[];
  /** Conteo de bloques descartados por motivo (ver `excluded` del resumen). */
  excluded: Record<string, number>;
  /** Tipos de bloque que no conocemos (se ignoran, sin fallar). */
  unknownTypes: Record<string, number>;
}

/** Bloques que recogen datos de visitantes o inician una operación: nunca son conocimiento. */
const FORM_OR_TRANSACTION = new Set(["contact_form", "form", "newsletter", "trial_signup", "contribution", "quote", "configurator"]);
/** Opiniones y reseñas: datos personales de terceros, no hechos de la empresa. */
const PERSONAL_OPINION = new Set(["testimonials", "site_reviews"]);
/** Contenido que cambia solo o se consulta en vivo: no se copia. */
const DYNAMIC = new Set(["blog_posts", "upcoming_dates", "countdown", "announcement"]);
/** Bloques conocidos sin texto útil (solo imagen, espacio, botón…). */
const NO_TEXT = new Set(["separator", "spacer", "button", "button_group", "gallery", "carousel", "slideshow", "logos", "before_after", "icon", "global_ref", "breadcrumbs"]);

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const SECRET = /(?:\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,})|(?:\bBearer\s+[A-Za-z0-9._-]{16,})|(?:\b(?:api[_-]?key|secret|token|password|passwd|contrase[nñ]a|clave)\b\s*[:=]\s*\S{6,})|(?:-----BEGIN [A-Z ]*PRIVATE KEY-----)|(?:\b[A-Za-z0-9]{40,}\b)/i;

/** Quita caracteres de control y de dirección oculta; conserva saltos de línea y tabuladores. */
export function stripControl(s: string): string {
  return s.replace(CONTROL, "");
}

const ENTITIES: Record<string, string> = { nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d{1,6});/g, (_m, n) => { const c = Number(n); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ""; })
    .replace(/&#x([0-9a-f]{1,6});/gi, (_m, n) => { const c = parseInt(n, 16); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ""; })
    .replace(/&(nbsp|lt|gt|quot|apos|amp);/gi, (_m, n) => ENTITIES[String(n).toLowerCase()] ?? "");
}

/** HTML → texto plano. Elimina scripts, estilos, iframes, formularios y objetos incrustados CON su contenido. */
export function htmlToText(input: string): string {
  let s = stripControl(input);
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  s = s.replace(/<(script|style|iframe|noscript|svg|template|object|embed|form|select|textarea|button)\b[\s\S]*?<\/\1\s*>/gi, " ");
  s = s.replace(/<(script|style|iframe|noscript|svg|template|object|embed|form|input|link|meta)\b[^>]*>/gi, " ");
  s = s.replace(/<\s*br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|tr|ul|ol|table|section|blockquote)\s*>/gi, "\n").replace(/<li\b[^>]*>/gi, "- ");
  s = s.replace(/<\/?(p|div|h[1-6]|tr|td|th|ul|ol|table|section|blockquote)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "");
  s = decodeEntities(s);
  s = stripControl(s);
  return s.split("\n").map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim()).filter(Boolean).join("\n");
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const arr = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const plain = (v: unknown): string => htmlToText(str(v));

const bump = (m: Record<string, number>, k: string, n = 1) => { m[k] = (m[k] ?? 0) + n; };

export interface WalkInput { id: string; type: string; data: unknown; visible?: boolean; style?: unknown }

const TIMED = /\{\{\s*hasta:(\d{4}-\d{2}-\d{2})\|([^{}]*)\}\}/g;
const ANY_TOKEN = /\{\{[^{}]*\}\}/g;
/** Los tokens se resuelven al pintar la web: «hasta:fecha|texto» caduca; el resto ({{nombre}}, {{telefono}}…) no se indexa en crudo. */
export function resolveTokens(s: string, today: string): string {
  if (!s.includes("{{")) return s;
  return s.replace(TIMED, (_a, until: string, text: string) => (today <= until ? text : "")).replace(ANY_TOKEN, "").replace(/\s{2,}/g, " ").trim();
}

const styleOf = (b: WalkInput): Partial<BlockStyle> | undefined => {
  const st = b.style ?? (b.data && typeof b.data === "object" ? (b.data as Record<string, unknown>).style : undefined);
  return st && typeof st === "object" ? (st as Partial<BlockStyle>) : undefined;
};

const MAX_DEPTH = 4;

/** Recorre bloques (con anidamiento en `section`/`modal`) y devuelve el texto y los pares P/R. */
export function extractBlocks(blocks: readonly WalkInput[], now: number = Date.now()): BlockExtraction {
  const out: BlockExtraction = { lines: [], faqs: [], excluded: {}, unknownTypes: {} };
  const push = (...ls: string[]) => { for (const l of ls) { const t = l.trim(); if (t) out.lines.push(t); } };
  const head = (t: string) => { if (t.trim()) out.lines.push(`## ${t.trim()}`); };

  const walk = (list: readonly WalkInput[], depth: number) => {
    for (const b of list) {
      if (b.visible === false) { bump(out.excluded, "block_hidden"); continue; }
      const st = styleOf(b);
      if (hiddenEverywhere(st)) { bump(out.excluded, "block_hidden_all_devices"); continue; }
      if (isScheduledOut(st, now)) { bump(out.excluded, "block_out_of_schedule"); continue; }
      const type = String(b.type ?? "");
      const d = obj(b.data);
      if (FORM_OR_TRANSACTION.has(type)) { bump(out.excluded, "block_form_or_transaction"); continue; }
      if (PERSONAL_OPINION.has(type)) { bump(out.excluded, "block_personal_opinion"); continue; }
      if (DYNAMIC.has(type)) { bump(out.excluded, "block_dynamic"); continue; }
      if (NO_TEXT.has(type)) { bump(out.excluded, "block_without_text"); continue; }
      switch (type) {
        case "hero":
          push(plain(d.eyebrow)); head([plain(d.title), plain(d.titleHighlight)].filter(Boolean).join(" ")); push(plain(d.subtitle));
          break;
        case "heading":
          push(plain(d.eyebrow)); head(plain(d.title)); push(plain(d.subtitle));
          break;
        case "text":
        case "legal_doc":
          head(plain(d.title)); push(plain(d.html));
          break;
        case "columns":
          head(plain(d.title)); push(plain(d.html));
          break;
        case "html":
          // HTML estático ya saneado en servidor; aquí se reduce a texto (scripts e iframes se descartan con su contenido).
          push(plain(d.html));
          break;
        case "cta":
          head(plain(d.title)); push(plain(d.text));
          break;
        case "image":
          push(plain(d.caption) || plain(d.alt));
          break;
        case "video":
          head(plain(d.title)); push(plain(d.caption));
          break;
        case "features":
          head(plain(d.title)); push(plain(d.intro));
          for (const it of arr(d.items)) push([plain(it.title), plain(it.text)].filter(Boolean).join(": "));
          break;
        case "cards":
          head(plain(d.title)); push(plain(d.intro));
          for (const it of arr(d.items)) push([plain(it.title), plain(it.text)].filter(Boolean).join(": "));
          break;
        case "stats":
          head(plain(d.title));
          for (const it of arr(d.items)) push([plain(it.label), `${plain(it.value)}${plain(it.suffix)}`].filter(Boolean).join(": "));
          break;
        case "tabs":
          head(plain(d.title)); push(plain(d.intro));
          for (const it of arr(d.items)) push([plain(it.label), plain(it.title), plain(it.text), plain(it.bullets)].filter(Boolean).join(": "));
          break;
        case "timeline":
          head(plain(d.title)); push(plain(d.intro));
          for (const it of arr(d.items)) push([plain(it.date), plain(it.title), plain(it.text)].filter(Boolean).join(": "));
          break;
        case "podcast":
          head(plain(d.title)); push(plain(d.intro));
          for (const it of arr(d.episodes)) push([plain(it.title), plain(it.text)].filter(Boolean).join(": "));
          break;
        case "filter_list":
          head(plain(d.title)); push(plain(d.intro));
          for (const it of arr(d.items)) push([plain(it.group), plain(it.title), plain(it.text)].filter(Boolean).join(": "));
          break;
        case "collection_list":
          head(plain(d.title)); push(plain(d.intro));
          break;
        case "map":
          head(plain(d.title)); push(plain(d.address));
          break;
        case "faq":
        case "accordion": {
          head(plain(d.title));
          for (const it of arr(d.items)) {
            const q = type === "faq" ? plain(it.question) : plain(it.title);
            const a = type === "faq" ? plain(it.answer) : plain(it.text);
            if (q && a) out.faqs.push({ question: q, answer: a, blockId: b.id });
          }
          break;
        }
        case "pricing": {
          // Solo descripción: el precio, el periodo y los botones son datos dinámicos y NO se copian.
          head(plain(d.title)); push(plain(d.intro));
          for (const p of arr(d.plans)) push([plain(p.name), plain(p.description), plain(p.features).replace(/\n/g, "; ")].filter(Boolean).join(": "));
          push("(Los precios no se copian aquí: consultar siempre el precio vigente.)");
          bump(out.excluded, "price_omitted");
          break;
        }
        case "comparison": {
          head(plain(d.title)); push(plain(d.intro));
          for (const r of arr(d.rows)) {
            if (r.kind === "price") { bump(out.excluded, "price_omitted"); continue; }
            push([plain(r.feature), plain(r.a), plain(r.b), plain(r.c)].filter(Boolean).join(" | "));
          }
          break;
        }
        case "products":
          // Datos reales del catálogo: viven en su propia fuente. Solo el rótulo introductorio.
          head(plain(d.title)); push(plain(d.intro));
          bump(out.excluded, "block_dynamic");
          break;
        case "section":
        case "modal": {
          if (depth >= MAX_DEPTH) { bump(out.excluded, "block_too_deep"); break; }
          if (type === "modal") head(plain(d.title));
          for (const col of arr(d.columns)) {
            const inner = arr(col.blocks).map((x) => ({ id: str(x.id), type: str(x.type), data: x.data, style: x.style, visible: x.visible as boolean | undefined }));
            walk(inner, depth + 1);
          }
          break;
        }
        default:
          bump(out.unknownTypes, type || "(sin tipo)");
          bump(out.excluded, "block_unknown_type");
      }
    }
  };
  walk(blocks, 0);

  // Red de seguridad: una línea que parezca una credencial se descarta (aunque alguien la haya pegado en la web).
  const today = madridDay(now);
  out.lines = out.lines.map((l) => resolveTokens(l, today)).filter(Boolean);
  out.faqs = out.faqs.map((f) => ({ ...f, question: resolveTokens(f.question, today), answer: resolveTokens(f.answer, today) })).filter((f) => f.question && f.answer);
  const keep = (l: string) => { if (SECRET.test(l)) { bump(out.excluded, "secret_line_redacted"); return false; } return true; };
  out.lines = out.lines.filter(keep);
  out.faqs = out.faqs.filter((f) => keep(f.question) && keep(f.answer));
  return out;
}

/** Huella corta y estable de una pregunta, para identificar un par P/R aunque cambie de posición. */
export const questionKey = (q: string): string => contentHash([q]).slice(0, 8);
