/**
 * Formulario ya rellenado desde un enlace: `#solicitud?experiencia=Viaje del Alma` (el enlace de una tarjeta, un botón…).
 * Cada pareja `nombre=valor` rellena el campo cuya pregunta se llama así (sin tildes ni mayúsculas, con guiones: «Experiencia»
 * → `experiencia`, «Tipo de viaje» → `tipo-de-viaje`) SOLO si es un selector o botones de opción y el valor coincide con
 * una de sus opciones (sin distinguir tildes ni mayúsculas). El parámetro puede ser el nombre completo de la pregunta o una
 * de sus palabras si identifica un solo campo («¿Qué experiencia te interesa?» → `experiencia`). Un enlace nunca mete texto libre: los campos de texto
 * solo reciben textos escritos por la empresa (ver `autoText`).
 *
 * CAP-07: el nombre del parámetro es VISIBLE y editable por campo (`param`): si la empresa lo escribe, ese nombre manda y
 * renombrar la pregunta no rompe los enlaces ya repartidos. Sin `param`, se deriva de la pregunta como siempre.
 */
export interface PrefillField {
  kind: string;
  label: string;
  options?: string;
  /** Clave estable del enlace (opcional): se normaliza igual que una pregunta */
  param?: string;
}

const plain = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Nombre del parámetro de un campo, a partir de su pregunta. */
export function fieldParam(label: string): string {
  return plain(label).replace(/ /g, "-").slice(0, 40);
}

/** Parámetro efectivo de un campo: el escrito por la empresa (estable) o, si no hay, el derivado de la pregunta. */
export function fieldKey(f: { label: string; param?: string }): string {
  return fieldParam(f.param ?? "") || fieldParam(f.label);
}

/** Campos que admiten precarga por enlace (solo selectores y botones de opción). */
export const isPrefillable = (kind: string): boolean => kind === "select" || kind === "radio";

/** Campos de texto que admiten un texto inicial elegido por la dirección. */
export const takesAutoText = (kind: string): boolean => kind === "text" || kind === "textarea";

/**
 * Texto inicial de un campo de texto según la dirección. Una regla por línea: `modulo=life-net&aviso=1 => Quiero que me aviséis…`.
 * Los parámetros SOLO eligen entre los textos que escribió la empresa (nada de la dirección llega al formulario) y deben coincidir
 * todos exactamente; gana la primera línea que se cumple. Sin condición antes de `=>`, la línea no hace nada.
 */
export function autoText(raw: string | undefined, query: string): string {
  if (!raw || !query) return "";
  const params = new URLSearchParams(query);
  for (const line of raw.split(/\r?\n/)) {
    const at = line.indexOf("=>");
    if (at < 0) continue;
    const wanted = Array.from(new URLSearchParams(line.slice(0, at).trim()));
    const text = line.slice(at + 2).trim();
    if (wanted.length && text && wanted.every(([k, v]) => v !== "" && params.get(k) === v)) return text;
  }
  return "";
}

/** Parámetros repetidos entre campos (el segundo nunca se alcanzaría): lista de los nombres duplicados. */
export function duplicateParams(fields: Array<{ kind: string; label: string; param?: string }>): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const f of fields) {
    if (!isPrefillable(f.kind)) continue;
    const k = fieldKey(f);
    if (!k) continue;
    if (seen.has(k)) dup.add(k);
    seen.add(k);
  }
  return Array.from(dup);
}

/** Enlace de ejemplo de un campo: `#ancla?experiencia=Opción` (la primera opción) */
export function prefillExample(f: { kind: string; label: string; options?: string; param?: string }, anchor = "formulario"): string {
  const first = (f.options ?? "").split(/\r?\n/).map((o) => o.trim()).find(Boolean) ?? "valor";
  return `#${anchor}?${fieldKey(f) || "campo"}=${encodeURIComponent(first)}`;
}

/** Lo que va tras «?» en un ancla (`#solicitud?experiencia=X` → `experiencia=X`); vacío si no hay. */
export function hashQuery(hash: string): string {
  const i = hash.indexOf("?");
  return i >= 0 ? hash.slice(i + 1) : "";
}

/** Lo que va tras «?» de la dirección (`/contratacion?plan=essential&periodo=anual` → `plan=essential&periodo=anual`); vacío si no hay. */
export function searchQuery(search: string): string {
  return search.startsWith("?") ? search.slice(1) : search;
}

/** Valores por posición de campo (`f0`, `f1`…) que el enlace deja elegidos. */
export function formPrefill(fields: PrefillField[], query: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!query) return out;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(query);
  } catch {
    return out;
  }
  const slugs = fields.map((f) => fieldKey(f));
  // Campo al que apunta un parámetro: el de nombre idéntico o, si no hay, el único con esa palabra en su nombre
  const target = (name: string): number => {
    const exact = slugs.indexOf(name);
    if (exact >= 0) return exact;
    const hits = slugs.flatMap((sl, i) => (sl.split("-").includes(name) ? [i] : []));
    return hits.length === 1 ? hits[0] : -1;
  };
  const wanted = new Map<number, string>();
  params.forEach((value, name) => {
    const i = target(plain(name).replace(/ /g, "-"));
    if (i >= 0 && !wanted.has(i)) wanted.set(i, value);
  });
  fields.forEach((f, i) => {
    if (f.kind !== "select" && f.kind !== "radio") return;
    const want = wanted.get(i);
    if (!want) return;
    const options = (f.options ?? "").split(/\r?\n/).map((o) => o.trim()).filter(Boolean);
    // Coincidencia exacta normalizada; si no, sin espacios («NaturRetreat» = «Natur Retreat», «DíadeNaturaleza» = «Día de Naturaleza»)
    const compact = (x: string): string => plain(x).replace(/ /g, "");
    const hit = options.find((o) => plain(o) === plain(want)) ?? options.find((o) => compact(o) !== "" && compact(o) === compact(want));
    if (hit) out[`f${i}`] = hit;
  });
  return out;
}
