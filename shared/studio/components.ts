/**
 * Elephant Studio · ES-039: componentes personalizados y variantes (funciones puras, sin DOM, base de datos ni red).
 *
 * Un COMPONENTE es un bloque global (CAP-20, `studio_global_blocks`) cuyo primer bloque lleva la definición en la propiedad
 * opcional `comp.def` del registro `blockExt`:
 *   - PROPIEDADES EXPUESTAS: nombre, tipo (texto, imagen, color, enlace, visibilidad), valor por defecto y a qué campo de qué
 *     bloque del componente se enlazan;
 *   - VARIANTES: «Normal», «Seleccionado», «Desactivado»…; cada una cambia campos de contenido, el diseño o la visibilidad de
 *     bloques concretos del componente.
 * Una INSTANCIA es la referencia `global_ref` de la página, con `comp.inst`: valores de las propiedades expuestas, variante fija
 * y, opcionalmente, una clave de estado de ES-038 (`tab:<bloque>` o propia) que elige la variante según el estado de la página.
 *
 * Reglas:
 *   - editar el componente maestro actualiza todas las instancias (la expansión del global ya lo hace); la instancia solo
 *     sobrescribe lo expuesto, nunca el resto del contenido;
 *   - un componente NO puede contener otros globales ni componentes (regla de CAP-20): sin ciclos por construcción; aun así
 *     `componentCycle` lo comprueba sobre datos que vinieran de fuera;
 *   - los valores se sanean al guardar y otra vez al aplicarlos; solo se pueden enlazar campos de texto, enlace, imagen y color
 *     reconocidos por su nombre (nunca HTML ni código);
 *   - «desvincular» aplica la instancia y deja bloques normales.
 */
import { DEFAULT_BLOCK_STYLE, BLOCK_BACKGROUNDS, BLOCK_BORDERS, BLOCK_RADII, BLOCK_SHADOWS, BLOCK_TONES, type BlockOf, type BlockStyle, type PageBlock } from "../pageBlocks";
import { isPartColor } from "./parts";
import { walk } from "./tree";

export const COMP_PROP_TYPES = ["text", "image", "color", "link", "visibility", "icon"] as const;
export type CompPropType = (typeof COMP_PROP_TYPES)[number];
export const COMP_PROP_TYPE_LABELS: Record<CompPropType, string> = { text: "Texto", image: "Imagen", color: "Color", link: "Enlace", visibility: "Visibilidad", icon: "Icono" };
export const COMP_LIMITS = { props: 24, variants: 8, overrides: 24, binds: 12, name: 60, text: 600, url: 500, value: 60, repeaters: 4, rows: 24 } as const;
export const COMP_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const BLOCK_ID_RE = /^[a-z0-9_-]{1,64}$/i;
const FIELD_RE = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const STATE_KEY_RE = /^(?:[a-z0-9][a-z0-9_-]{0,39}|(?:vis|tab):@?[a-z0-9_-]{1,64})$/i;

export interface CompBinding {
  /** Bloque del componente (identificador en el maestro) */
  block: string;
  /** Campo de `data` del bloque; vacío en una propiedad de visibilidad (se enlaza el bloque entero) */
  field: string;
}
/** Colección repetible: un bloque del componente (con lo que lleva dentro) que cada instancia repite tantas veces como filas tenga. */
export interface CompRepeater {
  id: string;
  name: string;
  /** Bloque del maestro que se repite */
  block: string;
  /** Máximo de filas por instancia */
  max: number;
}
export interface CompProp {
  id: string;
  /** Si la propiedad pertenece a una colección repetible, su identificador: su valor es distinto en cada fila */
  repeat?: string;
  name: string;
  type: CompPropType;
  /** Valor por defecto (visibilidad: «shown» o «hidden») */
  default: string;
  binds: CompBinding[];
}
export interface CompOverride {
  block: string;
  data?: Record<string, string>;
  style?: Partial<BlockStyle>;
  hidden?: boolean;
}
export interface CompVariant {
  id: string;
  name: string;
  /** Valor de la clave de estado que activa esta variante (por defecto, su identificador) */
  value?: string;
  overrides: CompOverride[];
}
export interface CompDef {
  props: CompProp[];
  variants: CompVariant[];
  /** Variante con la que nace cada instancia ("" = el aspecto base) */
  defaultVariant?: string;
  repeaters?: CompRepeater[];
}
export interface CompInstance {
  values?: Record<string, string>;
  /** Filas de cada colección repetible (identificador del repetidor → valores por propiedad); sin entrada, el bloque no se repite */
  rows?: Record<string, Array<Record<string, string>>>;
  variant?: string;
  /** Clave de estado de ES-038 que elige la variante: `tab:@<bloque del componente>` (sus pestañas), `tab:<bloque de la página>` o una clave propia */
  stateKey?: string;
}
export interface BlockComp {
  def?: CompDef;
  inst?: CompInstance;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const cut = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

// ─── Campos enlazables y saneado por tipo ─────────────────────────────────────

export type CompFieldKind = "text" | "image" | "color" | "link" | "icon";
const IMAGE_FIELD = /^src$|(?:image|img|logo|photo|cover|poster|avatar)(?:url|src)?$/i;
const LINK_FIELD = /^(?:url|href|link)$|(?:Url|Href|Link)$/;
const ICON_FIELD = /^icon$|^(?:left|right|before|after|start|end)Icon$/;
const COLOR_FIELD = /(?:Color|color)$/;
const TEXT_FIELD = /^(?:title|subtitle|intro|text|heading|eyebrow|label|caption|description|quote|message|name|role|alt)$|(?:Title|Subtitle|Intro|Text|Heading|Label|Caption|Description|Message|Alt)$/;

/** Tipo de un campo de `data` por su nombre (null = no se puede exponer: HTML, listas, ajustes…). */
export function fieldKind(field: string): CompFieldKind | null {
  if (!FIELD_RE.test(field) || /^(?:html|code|script|css|embed|svg)$/i.test(field)) return null;
  if (ICON_FIELD.test(field)) return "icon";
  if (IMAGE_FIELD.test(field)) return "image";
  if (COLOR_FIELD.test(field)) return "color";
  if (LINK_FIELD.test(field)) return "link";
  if (TEXT_FIELD.test(field)) return "text";
  return null;
}

/** Tipo de propiedad que admite un campo (texto/enlace/imagen/color). */
export const propTypeOfKind = (k: CompFieldKind): CompPropType => k;

export function safeText(v: unknown): string {
  // eslint-disable-next-line no-control-regex
  return typeof v === "string" ? v.replace(/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, COMP_LIMITS.text) : "";
}
/** Campo dinámico: un único «enlace a campo» de ficha de colección (`{{campo.clave}}`), que se resuelve al pintar la ficha. */
const DYNAMIC_TOKEN = /^\{\{\s*campo\.(?:[a-z][a-z0-9_]*|titulo|categoria|url|slug)(?:\.(?:url|alt|label|texto))?\s*\}\}$/;
export const isDynamicToken = (v: unknown): v is string => typeof v === "string" && DYNAMIC_TOKEN.test(v.trim());
/** Campos que toda ficha ofrece como dinámicos (los demás son los de su colección, que se escriben con su clave). */
export const DYNAMIC_BASE_FIELDS = [{ key: "titulo", label: "Título de la ficha" }, { key: "categoria", label: "Categoría de la ficha" }, { key: "url", label: "Dirección de la ficha" }, { key: "slug", label: "Identificador de la ficha" }] as const;
export const dynamicToken = (key: string, part?: string): string => `{{campo.${key}${part ? `.${part}` : ""}}}`;
export function safeIconName(v: unknown): string {
  const s = cut(v, 40);
  return /^[a-z][a-z0-9-]{0,39}$/.test(s) ? s : "";
}
export function safeLink(v: unknown): string {
  if (isDynamicToken(v)) return (v as string).trim();
  const s = cut(v, COMP_LIMITS.url).replace(/\s+/g, "");
  return /^(?:https?:\/\/[^\s"'<>]+|\/(?!\/)[^\s"'<>]*|#[a-z0-9_-]{1,64}|mailto:[^\s"'<>]+|tel:[+0-9 ()-]{3,30})$/i.test(s) ? s : "";
}
export function safeImageUrl(v: unknown): string {
  if (isDynamicToken(v)) return (v as string).trim();
  const s = cut(v, COMP_LIMITS.url).replace(/\s+/g, "");
  return /^(?:https?:\/\/[^\s"'<>]+|\/(?!\/)[^\s"'<>]*)$/i.test(s) ? s : "";
}
export function safeColor(v: unknown): string {
  return isPartColor(v) ? v : "";
}
export function sanitizeByKind(kind: CompFieldKind, v: unknown): string {
  return kind === "text" ? safeText(v) : kind === "link" ? safeLink(v) : kind === "image" ? safeImageUrl(v) : kind === "icon" ? safeIconName(v) : safeColor(v);
}
/** Valor de una propiedad saneado según su tipo ("" = no válido; en visibilidad solo «shown»/«hidden»). */
export function sanitizeProp(type: CompPropType, v: unknown): string {
  return type === "visibility" ? (v === "hidden" ? "hidden" : v === "shown" ? "shown" : "") : sanitizeByKind(type, v);
}

const STYLE_ENUMS: Record<string, readonly string[]> = { background: BLOCK_BACKGROUNDS, border: BLOCK_BORDERS, radius: BLOCK_RADII, shadow: BLOCK_SHADOWS, tone: BLOCK_TONES };
const STYLE_COLORS = ["bgColor", "bgColor2", "textColor", "accentColor"] as const;
/** Campos de diseño que una variante puede cambiar (la interfaz los ofrece con selectores, sin JSON). */
export const COMP_STYLE_FIELDS = [...Object.keys(STYLE_ENUMS), ...STYLE_COLORS] as const;
export const COMP_STYLE_OPTIONS = STYLE_ENUMS;

function cleanStyle(raw: unknown): Partial<BlockStyle> | undefined {
  if (!isObj(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const k of Object.keys(STYLE_ENUMS)) if (typeof raw[k] === "string" && STYLE_ENUMS[k].includes(raw[k] as string)) out[k] = raw[k] as string;
  for (const k of STYLE_COLORS) if (safeColor(raw[k])) out[k] = raw[k] as string;
  return Object.keys(out).length ? (out as Partial<BlockStyle>) : undefined;
}

// ─── Saneado (registro blockExt) ──────────────────────────────────────────────

const cleanId = (v: unknown, taken: Set<string>): string | null => {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (!COMP_ID_RE.test(s) || taken.has(s)) return null;
  taken.add(s);
  return s;
};

function normalizeRepeaters(raw: unknown): CompRepeater[] {
  const taken = new Set<string>();
  const out: CompRepeater[] = [];
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, COMP_LIMITS.repeaters)) {
    if (!isObj(r) || typeof r.block !== "string" || !BLOCK_ID_RE.test(r.block)) continue;
    const id = cleanId(r.id, taken);
    const name = cut(r.name, COMP_LIMITS.name);
    if (!id || !name) continue;
    const max = typeof r.max === "number" && Number.isFinite(r.max) ? Math.min(COMP_LIMITS.rows, Math.max(1, Math.round(r.max))) : 12;
    out.push({ id, name, block: r.block, max });
  }
  return out;
}

function normalizeProps(raw: unknown, repeaters: readonly CompRepeater[] = []): CompProp[] {
  const taken = new Set<string>();
  const out: CompProp[] = [];
  for (const p of (Array.isArray(raw) ? raw : []).slice(0, COMP_LIMITS.props)) {
    if (!isObj(p) || !(COMP_PROP_TYPES as readonly string[]).includes(p.type as string)) continue;
    const type = p.type as CompPropType;
    const id = cleanId(p.id, taken);
    const name = cut(p.name, COMP_LIMITS.name);
    if (!id || !name) continue;
    const binds: CompBinding[] = [];
    for (const b of (Array.isArray(p.binds) ? p.binds : []).slice(0, COMP_LIMITS.binds)) {
      if (!isObj(b) || typeof b.block !== "string" || !BLOCK_ID_RE.test(b.block)) continue;
      const field = typeof b.field === "string" ? b.field : "";
      if (type === "visibility" ? field !== "" : fieldKind(field) !== type) continue;
      binds.push({ block: b.block, field });
    }
    if (!binds.length) continue;
    const repeat = typeof p.repeat === "string" && repeaters.some((r) => r.id === p.repeat) ? p.repeat : undefined;
    out.push({ id, ...(repeat ? { repeat } : {}), name, type, default: sanitizeProp(type, p.default), binds });
  }
  return out;
}

function normalizeVariants(raw: unknown): CompVariant[] {
  const taken = new Set<string>();
  const out: CompVariant[] = [];
  for (const v of (Array.isArray(raw) ? raw : []).slice(0, COMP_LIMITS.variants)) {
    if (!isObj(v)) continue;
    const id = cleanId(v.id, taken);
    const name = cut(v.name, COMP_LIMITS.name);
    if (!id || !name) continue;
    const overrides: CompOverride[] = [];
    for (const o of (Array.isArray(v.overrides) ? v.overrides : []).slice(0, COMP_LIMITS.overrides)) {
      if (!isObj(o) || typeof o.block !== "string" || !BLOCK_ID_RE.test(o.block)) continue;
      const data: Record<string, string> = {};
      if (isObj(o.data)) for (const f of Object.keys(o.data).slice(0, 12)) {
        const kind = fieldKind(f);
        const val = kind ? sanitizeByKind(kind, o.data[f]) : "";
        if (kind && (val || typeof o.data[f] === "string")) data[f] = val;
      }
      const style = cleanStyle(o.style);
      const ov: CompOverride = { block: o.block };
      if (Object.keys(data).length) ov.data = data;
      if (style) ov.style = style;
      if (o.hidden === true) ov.hidden = true;
      if (ov.data || ov.style || ov.hidden) overrides.push(ov);
    }
    const value = cut(v.value, COMP_LIMITS.value);
    out.push({ id, name, ...(value && value !== id ? { value } : {}), overrides });
  }
  return out;
}

/** Saneado de `comp` de un bloque (registro `blockExt`): sin valor válido no se guarda. */
export function normalizeComp(raw: unknown): BlockComp | undefined {
  if (!isObj(raw)) return undefined;
  const out: BlockComp = {};
  if (isObj(raw.def)) {
    const repeaters = normalizeRepeaters(raw.def.repeaters);
    const props = normalizeProps(raw.def.props, repeaters);
    const variants = normalizeVariants(raw.def.variants);
    const dv = typeof raw.def.defaultVariant === "string" ? raw.def.defaultVariant : "";
    if (props.length || variants.length || repeaters.length) out.def = { props, variants, ...(repeaters.length ? { repeaters } : {}), ...(variants.some((v) => v.id === dv) ? { defaultVariant: dv } : {}) };
  }
  if (isObj(raw.inst)) {
    const inst: CompInstance = {};
    if (isObj(raw.inst.values)) {
      const values: Record<string, string> = {};
      for (const k of Object.keys(raw.inst.values).slice(0, COMP_LIMITS.props)) {
        // Tipo aún desconocido (vive en la definición): el saneado más estricto; el definitivo se repite al aplicar
        const v = raw.inst.values[k];
        if (COMP_ID_RE.test(k) && typeof v === "string") values[k] = v === "hidden" || v === "shown" ? v : safeText(v);
      }
      if (Object.keys(values).length) inst.values = values;
    }
    if (isObj(raw.inst.rows)) {
      const rows: Record<string, Array<Record<string, string>>> = {};
      for (const rid of Object.keys(raw.inst.rows).slice(0, COMP_LIMITS.repeaters)) {
        const list = raw.inst.rows[rid];
        if (!COMP_ID_RE.test(rid) || !Array.isArray(list)) continue;
        rows[rid] = list.slice(0, COMP_LIMITS.rows).map((row) => {
          const o: Record<string, string> = {};
          if (isObj(row)) for (const k of Object.keys(row).slice(0, COMP_LIMITS.props)) if (COMP_ID_RE.test(k) && typeof row[k] === "string") o[k] = row[k] === "hidden" || row[k] === "shown" ? (row[k] as string) : safeText(row[k]);
          return o;
        });
      }
      if (Object.keys(rows).length) inst.rows = rows;
    }
    const variant = typeof raw.inst.variant === "string" && COMP_ID_RE.test(raw.inst.variant) ? raw.inst.variant : "";
    if (variant) inst.variant = variant;
    const sk = cut(raw.inst.stateKey, 80);
    if (sk && STATE_KEY_RE.test(sk)) inst.stateKey = sk;
    if (inst.values || inst.rows || inst.variant || inst.stateKey) out.inst = inst;
  }
  return out.def || out.inst ? out : undefined;
}

// ─── Lectura ──────────────────────────────────────────────────────────────────

/** Definición de un componente: la del primer bloque del global que la lleve. */
export function defOf(blocks: readonly PageBlock[]): CompDef | undefined {
  for (const b of blocks) if (b.comp?.def) return b.comp.def;
  return undefined;
}

/** Bloques del componente sin sus marcas `comp` (lo que se ve en una página o en una copia). */
export function stripComp<T extends PageBlock>(blocks: readonly T[]): T[] {
  const strip = (b: PageBlock): PageBlock => {
    const { comp: _c, ...rest } = b;
    const out = rest as PageBlock;
    if (out.type === "section" || out.type === "modal") return { ...out, data: { ...out.data, columns: out.data.columns.map((c) => ({ blocks: c.blocks.map(strip) })) } } as PageBlock;
    return out;
  };
  return blocks.map((b) => strip(b) as T);
}

/** Bloques del componente en orden de lectura (con su identificador, tipo y profundidad). */
export function flatBlocks(blocks: readonly PageBlock[]): PageBlock[] {
  const out: PageBlock[] = [];
  walk(blocks as PageBlock[], ({ block }) => out.push(block));
  return out;
}

/** Campos que se pueden exponer de un bloque (los que ya tienen texto, enlace, imagen o color). */
export function candidateFields(block: PageBlock): Array<{ field: string; kind: CompFieldKind; value: string }> {
  if (block.type === "section" || block.type === "modal" || block.type === "global_ref") return [];
  const out: Array<{ field: string; kind: CompFieldKind; value: string }> = [];
  const d = block.data as unknown as Record<string, unknown>;
  for (const field of Object.keys(d)) {
    const kind = fieldKind(field);
    if (kind && typeof d[field] === "string" && (d[field] as string).trim()) out.push({ field, kind, value: d[field] as string });
  }
  return out;
}

/** Une una propiedad a cada selección de la interfaz y devuelve el componente (el primer bloque lleva la definición). */
export interface ExposeChoice { name: string; type: CompPropType; block: string; field: string; default?: string; repeat?: string }
export function buildDef(blocks: readonly PageBlock[], choices: readonly ExposeChoice[], variants: readonly CompVariant[] = [], repeaters: readonly CompRepeater[] = []): CompDef {
  const ids = new Set(flatBlocks(blocks).map((b) => b.id));
  const taken = new Set<string>();
  const props: CompProp[] = [];
  for (const c of choices) {
    if (!ids.has(c.block)) continue;
    const base = c.name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "prop";
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
    taken.add(id);
    props.push({ id, ...(c.repeat && repeaters.some((r) => r.id === c.repeat) ? { repeat: c.repeat } : {}), name: c.name.trim().slice(0, COMP_LIMITS.name) || id, type: c.type, default: c.default ?? "", binds: [{ block: c.block, field: c.type === "visibility" ? "" : c.field }] });
  }
  return { props, variants: [...variants], ...(repeaters.length ? { repeaters: repeaters.filter((r) => ids.has(r.block)) } : {}) };
}

/** Pone la definición en el primer bloque (y la quita de los demás). */
export function withDef(blocks: readonly PageBlock[], def: CompDef | undefined): PageBlock[] {
  return blocks.map((b, i) => {
    const { comp: _c, ...rest } = b;
    return (i === 0 && def ? { ...rest, comp: { def } } : rest) as PageBlock;
  });
}

/** Quita lo que la definición enlaza a bloques o campos que ya no existen (se llama al guardar el maestro). */
export function pruneDef(blocks: readonly PageBlock[]): PageBlock[] {
  const def = defOf(blocks);
  if (!def) return [...blocks];
  const ids = new Set(flatBlocks(blocks).map((b) => b.id));
  const repeaters = (def.repeaters ?? []).filter((r) => ids.has(r.block));
  const props = def.props.filter((p) => !p.repeat || repeaters.some((r) => r.id === p.repeat)).map((p) => ({ ...p, binds: p.binds.filter((b) => ids.has(b.block)) })).filter((p) => p.binds.length);
  const variants = def.variants.map((v) => ({ ...v, overrides: v.overrides.filter((o) => ids.has(o.block)) }));
  const next: CompDef = { props, variants, ...(repeaters.length ? { repeaters } : {}), ...(def.defaultVariant && variants.some((v) => v.id === def.defaultVariant) ? { defaultVariant: def.defaultVariant } : {}) };
  return withDef(blocks, props.length || variants.length || repeaters.length ? next : undefined);
}

// ─── Aplicar una instancia ────────────────────────────────────────────────────

/** Valor de estado que activa una variante. */
export const variantValue = (v: CompVariant): string => v.value || v.id;

/** Clave de estado con la marca `@` resuelta (sus pestañas internas → `tab:<bloque>`; luego la expansión le pone el prefijo del uso). */
export function resolveStateKey(key: string): string {
  return key.replace(/^(vis|tab):@/i, (_m, p: string) => `${p.toLowerCase()}:`);
}

/**
 * El componente tal como se ve en una instancia: variante fija, valores de las propiedades expuestas y, con clave de estado,
 * una reacción de ES-038 por variante en cada bloque que esta cambia. Puro; nunca modifica el maestro.
 */
export function applyComponent(blocks: readonly PageBlock[], def: CompDef | undefined, inst: CompInstance | undefined): PageBlock[] {
  if (!def) return stripComp(blocks);
  const patches = new Map<string, { data: Record<string, string>; style: Partial<BlockStyle>; hidden: boolean }>();
  const patch = (id: string) => {
    let p = patches.get(id);
    if (!p) patches.set(id, (p = { data: {}, style: {}, hidden: false }));
    return p;
  };
  const staticVariant = def.variants.find((v) => v.id === (inst?.variant ?? def.defaultVariant ?? ""));
  for (const o of staticVariant?.overrides ?? []) {
    const p = patch(o.block);
    Object.assign(p.data, o.data ?? {});
    Object.assign(p.style, o.style ?? {});
    if (o.hidden) p.hidden = true;
  }
  const values = inst?.values ?? {};
  for (const prop of def.props) {
    // Visibilidad: sin valor propio, el de serie de la propiedad («hidden» la oculta); el resto de valores de serie son los del propio maestro
    if (prop.repeat) continue; // las propiedades de una colección repetible llevan el valor de cada fila
    if (!(prop.id in values) && !(prop.type === "visibility" && prop.default === "hidden")) continue;
    const v = sanitizeProp(prop.type, prop.id in values ? values[prop.id] : prop.default);
    for (const b of prop.binds) {
      const p = patch(b.block);
      if (prop.type === "visibility") p.hidden = v === "hidden";
      else if (v || values[prop.id] === "") p.data[b.field] = v;
    }
  }
  // Colecciones repetibles: el bloque se repite una vez por fila (ids con sufijo `-rN`; lo definido para el original vale para cada copia)
  const copyBase = new Map<string, string>();
  const active = (def.repeaters ?? []).filter((r) => inst?.rows?.[r.id]);
  let source: readonly PageBlock[] = blocks;
  if (active.length) {
    const suffixed = (b: PageBlock, suffix: string, ids: Set<string>): PageBlock => {
      const id = `${b.id}${suffix}`;
      copyBase.set(id, b.id);
      ids.add(b.id);
      const copy = { ...b, id } as PageBlock;
      if (copy.type === "section" || copy.type === "modal") return { ...copy, data: { ...copy.data, columns: copy.data.columns.map((c) => ({ blocks: c.blocks.map((x) => suffixed(x, suffix, ids)) })) } } as PageBlock;
      return copy;
    };
    const expand = (list: readonly PageBlock[]): PageBlock[] => list.flatMap((b) => {
      const r = active.find((x) => x.block === b.id);
      if (r) {
        return (inst!.rows![r.id] ?? []).slice(0, r.max).map((row, i) => {
          const suffix = `-r${i + 1}`;
          const inside = new Set<string>();
          const copy = suffixed(b, suffix, inside);
          for (const prop of def.props) {
            if (prop.repeat !== r.id || !(prop.id in row)) continue;
            const v = sanitizeProp(prop.type, row[prop.id]);
            for (const bd of prop.binds) {
              if (!inside.has(bd.block)) continue;
              const p = patch(`${bd.block}${suffix}`);
              if (prop.type === "visibility") p.hidden = v === "hidden";
              else if (v || row[prop.id] === "") p.data[bd.field] = v;
            }
          }
          return copy;
        });
      }
      if (b.type === "section" || b.type === "modal") return [{ ...b, data: { ...b.data, columns: b.data.columns.map((c) => ({ blocks: expand(c.blocks) })) } } as PageBlock];
      return [b];
    });
    source = expand(blocks);
  }
  const pFor = (id: string) => {
    const own = patches.get(id);
    const base = copyBase.has(id) ? patches.get(copyBase.get(id)!) : undefined;
    return base && own ? { data: { ...base.data, ...own.data }, style: { ...base.style, ...own.style }, hidden: own.hidden || base.hidden } : own ?? base;
  };
  // Reacciones por estado: una por variante y bloque
  const reactions = new Map<string, NonNullable<NonNullable<PageBlock["interact"]>["react"]>>();
  const stateKey = inst?.stateKey ? resolveStateKey(inst.stateKey) : "";
  if (stateKey) {
    for (const v of def.variants) for (const o of v.overrides) {
      const list = reactions.get(o.block) ?? [];
      list.push({ key: stateKey, is: variantValue(v), ...(o.data ? { data: { ...o.data } } : {}), ...(o.style ? { style: { ...o.style } } : {}), ...(o.hidden ? { hidden: true } : {}) });
      reactions.set(o.block, list);
    }
  }
  const apply = (list: readonly PageBlock[]): PageBlock[] => {
    const out: PageBlock[] = [];
    for (const b of list) {
      const p = pFor(b.id);
      if (p?.hidden) continue;
      const { comp: _c, ...rest } = b;
      let next = rest as PageBlock;
      if (p && Object.keys(p.data).length && next.type !== "section" && next.type !== "modal") next = { ...next, data: { ...next.data, ...p.data } } as PageBlock;
      if (p && Object.keys(p.style).length) next = { ...next, style: { ...DEFAULT_BLOCK_STYLE, ...(next.style ?? {}), ...p.style } } as PageBlock;
      const react = reactions.get(copyBase.get(b.id) ?? b.id);
      if (react) next = { ...next, interact: { ...(next.interact ?? {}), react: [...(next.interact?.react ?? []), ...react] } } as PageBlock;
      if (next.type === "section" || next.type === "modal") next = { ...next, data: { ...next.data, columns: next.data.columns.map((c) => ({ blocks: apply(c.blocks) })) } } as PageBlock;
      out.push(next);
    }
    return out;
  };
  return apply(source);
}

// ─── Identificadores de ES-038 dentro de un componente expandido ──────────────

const KEY_ID_RE = /^(vis|tab):([a-z0-9_-]{1,64})$/i;

/**
 * Reescribe las referencias de interacciones (destinos de acciones y claves `vis:`/`tab:`) con `map`. Sirve cuando los bloques de un
 * componente cambian de identificador (prefijo del uso o copia independiente) para que sus iconos sigan moviendo SUS pestañas.
 */
export function remapInteractIds<T extends PageBlock>(blocks: readonly T[], map: (id: string) => string | undefined): T[] {
  const key = (k: string | undefined): string | undefined => {
    const m = k ? KEY_ID_RE.exec(k) : null;
    const to = m ? map(m[2]) : undefined;
    return m && to ? `${m[1].toLowerCase()}:${to}` : k;
  };
  const one = (b: PageBlock): PageBlock => {
    let next = b;
    const ix = b.interact;
    if (ix && (ix.on?.length || ix.react?.length)) {
      next = {
        ...b,
        interact: {
          ...ix,
          ...(ix.on ? { on: ix.on.map((r) => ({ ...r, ...(r.key ? { key: key(r.key) } : {}), do: r.do.map((a) => ({ ...a, ...(a.target ? { target: map(a.target) ?? a.target } : {}), ...(a.key ? { key: key(a.key) } : {}) })) })) } : {}),
          ...(ix.react ? { react: ix.react.map((r) => ({ ...r, key: key(r.key) as string })) } : {}),
        },
      } as PageBlock;
    }
    if (next.vec) {
      const re = <V extends { react?: Array<{ key: string }> }>(x: V): V => (x.react ? { ...x, react: x.react.map((r) => ({ ...r, key: key(r.key) as string })) } : x);
      next = { ...next, vec: { ...next.vec, ...(next.vec.shapes ? { shapes: next.vec.shapes.map(re) } : {}), ...(next.vec.connectors ? { connectors: next.vec.connectors.map(re) } : {}) } } as PageBlock;
    }
    if (next.type === "section" || next.type === "modal") return { ...next, data: { ...next.data, columns: next.data.columns.map((c) => ({ blocks: c.blocks.map(one) })) } } as PageBlock;
    return next;
  };
  return blocks.map((b) => one(b) as T);
}

/** Copia con identificadores nuevos: lleva las interacciones internas a los bloques de la copia (mismo orden de lectura). */
export function remapToCopy(source: readonly PageBlock[], copies: readonly PageBlock[]): PageBlock[] {
  const a = flatBlocks(source);
  const b = flatBlocks(copies);
  const ids = new Map<string, string>();
  a.forEach((x, i) => b[i] && ids.set(x.id, b[i].id));
  return remapInteractIds(copies, (id) => ids.get(id));
}

// ─── Avisos ───────────────────────────────────────────────────────────────────

/** Entrada mínima de un global para comprobar una instancia (la misma que usa la expansión). */
export interface CompLookupEntry { key: string; name: string; status: string; published: PageBlock[] | null }

export interface CompIssue {
  blockId: string;
  message: string;
  params?: Record<string, string | number>;
  blocking?: boolean;
}

function refsOf(blocks: readonly PageBlock[]): Array<{ id: string; key: string }> {
  const out: Array<{ id: string; key: string }> = [];
  for (const b of flatBlocks(blocks)) if (b.type === "global_ref") out.push({ id: b.id, key: b.data.globalKey });
  return out;
}

/** ¿El global `key` se contiene a sí mismo, directa o indirectamente (A → B → A)? */
export function componentCycle(key: string, lookup: (k: string) => CompLookupEntry | undefined): boolean {
  const visiting = new Set<string>();
  const done = new Set<string>();
  const dfs = (k: string): boolean => {
    if (visiting.has(k)) return true;
    if (done.has(k)) return false;
    visiting.add(k);
    const e = lookup(k);
    for (const r of e?.published ? refsOf(e.published) : []) if (r.key && dfs(r.key)) return true;
    visiting.delete(k);
    done.add(k);
    return false;
  };
  return dfs(key);
}

/**
 * Avisos de las instancias de componentes de una página (para la revisión previa a publicar). Las referencias rotas o sin publicar ya
 * las bloquea el servidor; aquí: ciclos, valores o variantes que el componente ya no tiene y claves de estado sin destino.
 */
export function componentIssues(blocks: readonly PageBlock[], lookup: (k: string) => CompLookupEntry | undefined): CompIssue[] {
  const out: CompIssue[] = [];
  for (const b of flatBlocks(blocks)) {
    if (b.type !== "global_ref") continue;
    const e = b.data.globalKey ? lookup(b.data.globalKey) : undefined;
    if (!e) continue;
    if (componentCycle(e.key, lookup)) {
      out.push({ blockId: b.id, blocking: true, message: "El componente «{name}» se contiene a sí mismo (ciclo): no se puede publicar así.", params: { name: e.name } });
      continue;
    }
    const inst = b.comp?.inst;
    if (!inst) continue;
    const def = e.published ? defOf(e.published) : undefined;
    if (!def) {
      out.push({ blockId: b.id, message: "«{name}» ya no es un componente con propiedades: se ignoran los valores de esta instancia.", params: { name: e.name } });
      continue;
    }
    const gone = Object.keys(inst.values ?? {}).filter((k) => !def.props.some((p) => p.id === k));
    if (gone.length) out.push({ blockId: b.id, message: "Esta instancia de «{name}» guarda {n} valor(es) de propiedades que el componente ya no tiene; se ignoran.", params: { name: e.name, n: gone.length } });
    if (inst.variant && !def.variants.some((v) => v.id === inst.variant)) out.push({ blockId: b.id, message: "La variante elegida en «{name}» ya no existe: se usa el aspecto base.", params: { name: e.name } });
    if (inst.stateKey) {
      const m = /^tab:@(.+)$/i.exec(inst.stateKey);
      const inner = m ? flatBlocks(e.published ?? []).find((x) => x.id === m[1]) : undefined;
      if (m && inner?.type !== "tabs") out.push({ blockId: b.id, message: "La variante de «{name}» sigue unas pestañas internas que ya no existen.", params: { name: e.name } });
      if (!def.variants.length) out.push({ blockId: b.id, message: "«{name}» no tiene variantes: la clave de estado de esta instancia no hace nada.", params: { name: e.name } });
    }
  }
  return out;
}

/** Tipos de bloque del componente que sirven de origen de estado (pestañas). */
export const stateSources = (blocks: readonly PageBlock[]): Array<{ id: string; label: string }> =>
  flatBlocks(blocks).filter((b): b is BlockOf<"tabs"> => b.type === "tabs").map((b) => ({ id: b.id, label: b.label || b.data.title || "Pestañas" }));
