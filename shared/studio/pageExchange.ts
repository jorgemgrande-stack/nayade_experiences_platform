/**
 * Elephant Studio: intercambio de páginas (ST-28, v1). Un documento JSON versionado con los bloques de una página y la
 * lista de lo que necesita fuera de ella. Reglas de v1:
 *   - solo bloques (estilos, efectos, anclas, ajustes responsive y jerarquías van dentro de cada bloque);
 *   - ni credenciales, ni permisos, ni datos de la empresa de origen (el documento no dice de quién es);
 *   - los medios NO viajan (v1): se listan como dependencias para volver a elegirlos;
 *   - las referencias a productos o fuentes dinámicas llegan vacías y marcadas: cada empresa decide las suyas, con sus
 *     propios permisos y concesiones;
 *   - importar produce SIEMPRE un borrador, nunca publica.
 * Funciones puras: el servidor las usa tras validar permisos; no leen ni escriben nada.
 */
export const EXCHANGE_FORMAT = "elephant-page";
export const EXCHANGE_VERSION = 1;
export const EXCHANGE_MAX_BYTES = 2_000_000;
export const EXCHANGE_MAX_BLOCKS = 200;

/** Claves que nunca viajan, estén donde estén (defensa; los bloques no deberían llevarlas). */
const SENSITIVE_KEY = /(secret|password|passwd|token|api[-_]?key|credential|authorization|private[-_]?key)/i;
/** Claves que apuntan a datos de la empresa de origen (catálogo, fuentes dinámicas): llegan vacías. */
const DATA_REF_KEYS = new Set(["productSlug", "categorySlug", "productId", "categoryId", "sourceId", "dataSourceId", "collectionId"]);
const MEDIA_KEY = /(url|src|image|poster|logo|icon)$/i;

export interface PageExchangeDependencies {
  /** Imágenes y archivos propios de la empresa de origen (no viajan en v1) */
  media: string[];
  /** Páginas de la web a las que enlaza (por dirección) */
  pages: string[];
  /** Referencias a productos, categorías o fuentes de datos (llegan vacías) */
  dataRefs: Array<{ key: string; value: string }>;
}

export interface PageExchangeDocument {
  format: typeof EXCHANGE_FORMAT;
  version: number;
  exportedAt: string;
  page: { title: string };
  blocks: unknown[];
  dependencies: PageExchangeDependencies;
}

export interface ImportWarning {
  code: "media" | "pages" | "dataRefs" | "sensitiveRemoved" | "versionNewer" | "globalsRemoved";
  message: string;
  items?: string[];
  /** Para «sensitiveRemoved»: cuántos campos se quitaron (el texto lo compone la interfaz en su idioma) */
  count?: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Copia sin las claves sensibles y sin las referencias a datos de la empresa de origen (opcional). */
function scrub(value: unknown, opts: { dropDataRefs: boolean }, found: { sensitive: number; dataRefs: Array<{ key: string; value: string }> }): unknown {
  if (Array.isArray(value)) return value.map((v) => scrub(v, opts, found));
  if (!isObj(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY.test(k)) { found.sensitive++; continue; }
    if (DATA_REF_KEYS.has(k) && (typeof v === "string" || typeof v === "number") && String(v).trim()) {
      found.dataRefs.push({ key: k, value: String(v) });
      out[k] = opts.dropDataRefs ? (typeof v === "number" ? 0 : "") : v;
      continue;
    }
    out[k] = scrub(v, opts, found);
  }
  return out;
}

function collect(value: unknown, deps: PageExchangeDependencies, key = ""): void {
  if (Array.isArray(value)) return value.forEach((v) => collect(v, deps, key));
  if (isObj(value)) return Object.entries(value).forEach(([k, v]) => collect(v, deps, k));
  if (typeof value !== "string" || !value) return;
  if (/^\/files\//.test(value) || (MEDIA_KEY.test(key) && /^https?:\/\/[^\s]+\.(png|jpe?g|webp|gif|svg|avif|mp4|webm|pdf)(\?|$)/i.test(value))) {
    if (!deps.media.includes(value)) deps.media.push(value);
  } else if (/^\/[a-z0-9][a-z0-9/_-]*$/i.test(value) && /(url|href|link)$/i.test(key) && !deps.pages.includes(value)) {
    deps.pages.push(value);
  }
}

export function buildExport(input: { title: string; blocks: unknown[]; now?: Date }): PageExchangeDocument {
  const found = { sensitive: 0, dataRefs: [] as Array<{ key: string; value: string }> };
  const blocks = scrub(input.blocks, { dropDataRefs: false }, found) as unknown[];
  const dependencies: PageExchangeDependencies = { media: [], pages: [], dataRefs: found.dataRefs };
  collect(blocks, dependencies);
  return { format: EXCHANGE_FORMAT, version: EXCHANGE_VERSION, exportedAt: (input.now ?? new Date()).toISOString(), page: { title: input.title }, blocks, dependencies };
}

export type ValidateResult = { ok: true; document: PageExchangeDocument; warnings: ImportWarning[]; blocks: unknown[] } | { ok: false; error: string };

/** Valida un documento recibido y prepara los bloques para importar (referencias a datos vaciadas, claves sensibles fuera). */
export function validateImport(raw: unknown): ValidateResult {
  let doc: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > EXCHANGE_MAX_BYTES) return { ok: false, error: "El archivo es demasiado grande (máximo 2 MB)." };
    try { doc = JSON.parse(raw); } catch { return { ok: false, error: "El archivo no es un JSON válido." }; }
  }
  if (!isObj(doc) || doc.format !== EXCHANGE_FORMAT) return { ok: false, error: "No es una página de Elephant Studio (formato desconocido)." };
  if (typeof doc.version !== "number" || !Number.isInteger(doc.version) || doc.version < 1) return { ok: false, error: "El archivo no indica su versión." };
  const warnings: ImportWarning[] = [];
  if (doc.version > EXCHANGE_VERSION) warnings.push({ code: "versionNewer", message: "El archivo viene de una versión más nueva del formato: se importa lo que se reconoce y puede faltar contenido." });
  if (!Array.isArray(doc.blocks)) return { ok: false, error: "El archivo no contiene bloques." };
  if (doc.blocks.length > EXCHANGE_MAX_BLOCKS) return { ok: false, error: `Demasiados bloques (máximo ${EXCHANGE_MAX_BLOCKS}).` };
  const found = { sensitive: 0, dataRefs: [] as Array<{ key: string; value: string }> };
  // Un bloque global vinculado es de una sola empresa: una referencia que viniera en el archivo (hecho a mano o de otra versión) nunca se conserva
  const globals = doc.blocks.filter((b) => isObj(b) && b.type === "global_ref");
  const blocks = scrub(doc.blocks.filter((b) => !(isObj(b) && b.type === "global_ref")), { dropDataRefs: true }, found) as unknown[];
  const deps: PageExchangeDependencies = { media: [], pages: [], dataRefs: found.dataRefs };
  collect(blocks, deps);
  if (globals.length) warnings.push({ code: "globalsRemoved", count: globals.length, message: `Se han quitado ${globals.length} bloques globales vinculados: son de la web de origen. Vuelve a insertar los tuyos desde la pestaña Globales.` });
  if (found.sensitive) warnings.push({ code: "sensitiveRemoved", count: found.sensitive, message: `Se han quitado ${found.sensitive} campos que parecían credenciales.` });
  if (deps.media.length) warnings.push({ code: "media", message: "Estas imágenes o archivos son de otra web y no viajan con la página: hay que volver a elegirlos.", items: deps.media });
  if (deps.pages.length) warnings.push({ code: "pages", message: "Estos enlaces apuntan a páginas de la web de origen: comprueba que existen en la tuya.", items: deps.pages });
  if (found.dataRefs.length) warnings.push({ code: "dataRefs", message: "Estas referencias a productos o datos son de la web de origen y se han dejado vacías: elígelas de nuevo.", items: found.dataRefs.map((r) => `${r.key}: ${r.value}`) });
  const title = isObj(doc.page) && typeof doc.page.title === "string" ? doc.page.title : "";
  return { ok: true, blocks, warnings, document: { format: EXCHANGE_FORMAT, version: doc.version, exportedAt: typeof doc.exportedAt === "string" ? doc.exportedAt : "", page: { title }, blocks, dependencies: deps } };
}
