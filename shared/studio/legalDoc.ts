/**
 * Elephant Studio — bloque «Documento legal» (CAP-17): reglas puras y compartidas (editor, web y servidor).
 *
 * El bloque NO trae ningún texto legal: la persona autorizada escribe o pega el texto revisado por su asesoría. Aquí solo hay
 * estructura: índice lateral generado de los H2/H3, anclas estables, versión y fecha de actualización, enlaces entre documentos
 * y la referencia de «versión aceptada» que un formulario guarda junto al consentimiento.
 *
 * El HTML guardado nunca lleva `id` (el saneado los quita); los ids se calculan al pintar con `buildLegalToc`, siempre con el
 * mismo resultado para el mismo texto, de modo que un enlace `/privacidad#cookies` no cambia mientras el título no cambie.
 * Para mantener un ancla aunque se reescriba el título, el apartado puede terminar en `{#mi-ancla}` (no se muestra).
 */

/** Marcador de texto de ejemplo: mientras aparezca en el documento, la revisión previa a la publicación lo bloquea. */
export const LEGAL_EXAMPLE_MARKER = "[EJEMPLO";

export const LEGAL_DOC_DEFAULTS = {
  title: "Título del documento",
  versionLabel: "Versión",
  versionCode: "",
  updatedLabel: "Última actualización",
  updatedAt: "",
  tocTitle: "Contenido",
  tocLevels: "h2" as "h2" | "h3",
  relatedTitle: "Otros documentos",
};

export interface LegalTocItem {
  id: string;
  level: 2 | 3;
  text: string;
}

const strip = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, " ").trim();

/** Ancla estable a partir de un texto: minúsculas, sin acentos, solo letras, números y guiones. */
export function headingSlug(text: string): string {
  const s = text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " y ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return s || "apartado";
}

const EXPLICIT = /\{#([a-z0-9][a-z0-9-]{0,59})\}\s*$/i;
const HEADING = /<h([23])((?:\s[^>]*)?)>([\s\S]*?)<\/h\1>/gi;

/**
 * Añade ids a los H2 (y H3 si `levels` es «h3») y devuelve el índice. Un apartado con `{#ancla}` al final usa esa ancla (y el
 * marcador se quita del texto); los demás, el texto del título; si dos coinciden, el segundo lleva «-2», «-3»… Un H3 se
 * incluye en el índice solo con `levels: "h3"`. Los ids existentes en el HTML se sustituyen (no se confía en ellos).
 */
export function buildLegalToc(html: string, levels: "h2" | "h3" = "h2"): { html: string; toc: LegalTocItem[] } {
  const used = new Set<string>();
  // 1.º los anclajes explícitos (mandan sobre los calculados, aunque aparezcan más abajo)
  html.replace(HEADING, (_m, _l, _a, inner: string) => {
    const e = EXPLICIT.exec(strip(inner));
    if (e) used.add(e[1].toLowerCase());
    return "";
  });
  const claimed = new Set(used);
  const emitted = new Set<string>();
  const toc: LegalTocItem[] = [];
  const out = html.replace(HEADING, (_m, lvl: string, attrs: string, inner: string) => {
    const level = Number(lvl) as 2 | 3;
    const plainText = strip(inner);
    const e = EXPLICIT.exec(plainText);
    const text = e ? plainText.replace(EXPLICIT, "").trim() : plainText;
    const cleanInner = e ? inner.replace(/\s*\{#[a-z0-9][a-z0-9-]*\}/gi, "") : inner;
    let id: string;
    if (e && !emitted.has(e[1].toLowerCase())) id = e[1].toLowerCase();
    else {
      const base = headingSlug(text);
      id = base;
      for (let n = 2; claimed.has(id) || used.has(id) || emitted.has(id); n++) id = `${base}-${n}`;
      used.add(id);
    }
    emitted.add(id);
    if (level === 2 || levels === "h3") toc.push({ id, level, text: text || id });
    const rest = attrs.replace(/\s+id\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    return `<h${level}${rest} id="${id}">${cleanInner}</h${level}>`;
  });
  return { html: out, toc };
}

/** «AAAA-MM-DD» válido (fecha real), o "". */
export function cleanUpdatedAt(v: unknown): string {
  if (typeof v !== "string") return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? v.trim() : "";
}

/** Fecha de actualización en el idioma de la página («26 de diciembre de 2026»); si no es una fecha válida, "". */
export function formatUpdatedAt(iso: string, locale = "es"): string {
  const ok = cleanUpdatedAt(iso);
  if (!ok) return "";
  const [y, m, d] = ok.split("-").map(Number);
  try {
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
  } catch {
    return ok;
  }
}

/** Código de versión legible y seguro («2026-12», «v2», «1.3»): corto, sin espacios ni caracteres raros. */
export function cleanVersionCode(v: unknown): string {
  if (typeof v !== "string") return "";
  return v.trim().replace(/\s+/g, "-").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 40);
}

/**
 * Referencia de «versión aceptada» que se guarda con el consentimiento de un formulario: dirección del documento (sin dominio ni
 * parámetros ni ancla), código de versión y fecha de actualización. Es lo que permite demostrar QUÉ texto vio la persona.
 */
export interface LegalDocRef {
  slug: string;
  version: string;
  updatedAt: string;
}

/** Ruta de un documento del propio sitio («/privacidad», «/es/privacidad#cookies», «https://x.es/privacidad») → «privacidad»; otra cosa → null. */
export function legalDocSlugFromUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  let path = url.trim();
  if (!path) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
  }
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  path = path.split(/[?#]/)[0].replace(/\/+$/, "");
  const parts = path.split("/").filter(Boolean);
  if (parts[0] && /^[a-z]{2}$/.test(parts[0]) && parts.length > 1) parts.shift(); // prefijo de idioma
  const slug = parts.join("/").toLowerCase();
  return /^[a-z0-9][a-z0-9/-]{0,127}$/.test(slug) ? slug : null;
}

/** Texto corto para la ficha de consentimiento: «privacidad · v2026-12 · actualizado 2026-12-01». */
export function describeLegalDocRef(r: LegalDocRef): string {
  return [r.slug, r.version ? `v${r.version}` : "sin versión", r.updatedAt ? `actualizado ${r.updatedAt}` : ""].filter(Boolean).join(" · ");
}

/** Enlaces entre documentos: solo los de dirección válida y con texto; máximo 12. */
export function relatedDocs(items: ReadonlyArray<{ label?: unknown; url?: unknown }> | undefined): Array<{ label: string; url: string }> {
  return (items ?? [])
    .map((i) => ({ label: typeof i.label === "string" ? i.label.trim() : "", url: typeof i.url === "string" ? i.url.trim() : "" }))
    .filter((i) => i.label && i.url)
    .slice(0, 12);
}

/** ¿Queda texto de ejemplo en el documento? (bloquea la publicación) */
export function hasExampleText(d: { title?: unknown; html?: unknown }): boolean {
  return [d.title, d.html].some((v) => typeof v === "string" && v.toUpperCase().includes(LEGAL_EXAMPLE_MARKER));
}
