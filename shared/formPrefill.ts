/**
 * CAP-07 — Precarga de un formulario desde parámetros de la URL (diseño y lectura segura; no envía nada).
 *
 * La web actual precarga sus formularios con enlaces como `/contacto?tipo=extension&ext=connect-ai&motivo=proposal`.
 * Aquí se define qué parámetros se aceptan y cómo se validan. Regla general: **lo que no está en la lista se ignora** y
 * ningún dato personal ni casilla de consentimiento se precarga jamás desde una URL.
 *
 * Parámetros aceptados (lista cerrada):
 * - `sector`, `plan`, `periodo`: solo si el formulario tiene ese campo de selección y el valor coincide con una opción
 *   (sin mayúsculas ni tildes; `sector` admite que la opción empiece por el valor).
 * - `tipo` (`extension` | `modulo` | `configuracion`), `ext`, `modulo`: contexto del enlace; `ext` y `modulo` deben existir en el
 *   catálogo que aporte el formulario, o se ignoran.
 * - `motivo`: de una lista cerrada de motivos con su texto; abre el mensaje.
 * - `asunto`: texto libre corto (hasta 120 caracteres, sin etiquetas ni saltos de línea) que va al mensaje.
 * - `aviso` (`1`) y `solicitud` (`presupuesto`): frases fijas del mensaje.
 * - `items`: claves del catálogo separadas por comas (hasta 20, las desconocidas se descartan).
 * - `usuarios`, `sedes`, `almacenamiento`: enteros dentro de un rango.
 *
 * Nunca se precargan: nombre, correo, teléfono, empresa, casillas de consentimiento, el campo trampa, ni nada desconocido.
 * Los parámetros `utm_*` no son precarga: los recoge la atribución, con consentimiento.
 * El mensaje solo se rellena si está vacío: lo que la persona ya escribió no se pisa. Todo se pinta como texto, nunca como HTML.
 */

export const PREFILL_FORBIDDEN = ["nombre", "name", "email", "correo", "telefono", "phone", "empresa", "company", "privacidad", "comerciales", "consent", "website", "password", "token"] as const;

export interface PrefillSpec {
  /** Opciones de los campos de selección del formulario (`sector`, `plan`, `periodo`). Sin la clave, ese parámetro se ignora. */
  selects?: Record<string, readonly string[]>;
  /** Claves del catálogo que pueden aparecer en `ext`, `modulo` e `items`. */
  catalog?: ReadonlySet<string>;
  /** Nombre visible de cada clave del catálogo (para el mensaje: «Me interesa: Elephant IA»). */
  names?: Readonly<Record<string, string>>;
  /** Texto de cada `motivo` permitido. */
  reasons?: Readonly<Record<string, string>>;
  /** ¿El formulario tiene mensaje y está vacío? Solo entonces se compone `message`. */
  messageEmpty?: boolean;
}

export interface PrefillResult {
  values: Record<string, string>;
  context: { kind?: "extension" | "modulo" | "configuracion"; ext?: string; modulo?: string; items: string[]; users?: number; sites?: number; storageGb?: number; quote?: boolean };
  message?: string;
  /** Parámetros recibidos y descartados (por estar fuera de la lista, ser ilegibles o prohibidos). */
  ignored: string[];
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const plain = (s: string, max: number) => s.replace(/<[^>]*>/g, " ").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const int = (s: string | null, lo: number, hi: number) => (s != null && /^\d{1,6}$/.test(s) && Number(s) >= lo && Number(s) <= hi ? Number(s) : undefined);

export function readPrefill(search: string | URLSearchParams, spec: PrefillSpec = {}): PrefillResult {
  const q = typeof search === "string" ? new URLSearchParams(search.replace(/^\?/, "")) : search;
  const out: PrefillResult = { values: {}, context: { items: [] }, ignored: [] };
  const used = new Set<string>();
  const catalog = spec.catalog ?? new Set<string>();

  for (const field of ["sector", "plan", "periodo"] as const) {
    const raw = q.get(field), options = spec.selects?.[field];
    if (raw == null) continue;
    used.add(field);
    const want = norm(raw);
    const hit = options && want ? options.find((o) => norm(o) === want) ?? (field === "sector" ? options.find((o) => norm(o).startsWith(want)) : undefined) : undefined;
    if (hit) out.values[field] = hit;
    else out.ignored.push(field);
  }

  const tipo = q.get("tipo");
  if (tipo != null) {
    used.add("tipo");
    if (tipo === "extension" || tipo === "modulo" || tipo === "configuracion") out.context.kind = tipo;
    else out.ignored.push("tipo");
  }
  for (const k of ["ext", "modulo"] as const) {
    const v = q.get(k);
    if (v == null) continue;
    used.add(k);
    if (KEY.test(v) && catalog.has(v)) out.context[k] = v;
    else out.ignored.push(k);
  }
  const items = q.get("items");
  if (items != null) {
    used.add("items");
    out.context.items = Array.from(new Set(items.split(",").map((x) => x.trim()))).filter((x) => KEY.test(x) && catalog.has(x)).slice(0, 20);
    if (!out.context.items.length) out.ignored.push("items");
  }
  for (const [param, key, lo, hi] of [["usuarios", "users", 1, 10000], ["sedes", "sites", 1, 500], ["almacenamiento", "storageGb", 1, 100000]] as const) {
    const raw = q.get(param);
    if (raw == null) continue;
    used.add(param);
    const n = int(raw, lo, hi);
    if (n === undefined) out.ignored.push(param);
    else out.context[key] = n;
  }

  const reasonKey = q.get("motivo");
  if (reasonKey != null) used.add("motivo");
  const reason = reasonKey != null && Object.prototype.hasOwnProperty.call(spec.reasons ?? {}, reasonKey) ? spec.reasons![reasonKey] : undefined;
  if (reasonKey != null && !reason) out.ignored.push("motivo");
  const subject = q.has("asunto") ? plain(q.get("asunto") ?? "", 120) : "";
  if (q.has("asunto")) { used.add("asunto"); if (!subject) out.ignored.push("asunto"); }
  const notify = q.get("aviso") === "1";
  const quote = q.get("solicitud") === "presupuesto";
  for (const k of ["aviso", "solicitud"] as const) if (q.has(k)) { used.add(k); if (k === "aviso" ? !notify : !quote) out.ignored.push(k); }
  out.context.quote = quote || undefined;

  if (spec.messageEmpty !== false) {
    const key = out.context.ext ?? out.context.modulo;
    const topic = (key && spec.names?.[key]) || subject || undefined;
    if (reason && topic) out.message = `${reason}: ${topic}\n`;
    else if (notify && topic) out.message = `Quiero que me aviséis cuando esté disponible: ${topic}\n`;
    else if (quote) out.message = "Solicito un presupuesto para esta configuración. ";
    else if (topic) out.message = `Me interesa: ${topic}\n`;
  }

  q.forEach((_v, k) => {
    if (!used.has(k) && !/^utm_/.test(k)) out.ignored.push(k);
  });
  out.ignored = Array.from(new Set(out.ignored));
  return out;
}
