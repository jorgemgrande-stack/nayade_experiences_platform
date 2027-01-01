/**
 * Texto escrito sobre la página. `writeBlockText` solo cambia textos que ya existen; un texto OPCIONAL (antetítulo…)
 * no está en `data` hasta que se rellena, y lo escrito en el lienzo se perdía. Aquí se crea si el módulo lo declara.
 */
import { readBlockText, writeBlockText, type PageBlock } from "../pageBlocks";
import { moduleDef } from "./modules";

const PATH_RE = /^([a-zA-Z][a-zA-Z0-9]{0,39})(?:\.(\d{1,2})\.([a-zA-Z][a-zA-Z0-9]{0,39}))?$/;
const isText = (kind: string | undefined) => kind === "text" || kind === "rich";

export function writeCanvasText<T>(type: PageBlock["type"], data: T, key: string, value: string): T {
  if (readBlockText(data, key) !== undefined) return writeBlockText(data, key, value);
  const m = PATH_RE.exec(key);
  if (!m || !value || !data || typeof data !== "object") return data;
  const d = data as Record<string, unknown>;
  const field = moduleDef(type)?.fields.find((f) => f.key === m[1]);
  if (m[2] === undefined) return d[m[1]] === undefined && isText(field?.kind) ? ({ ...d, [m[1]]: value } as T) : data;
  const list = Array.isArray(d[m[1]]) ? (d[m[1]] as Record<string, unknown>[]) : undefined;
  const item = list?.[Number(m[2])];
  const sub = field && "fields" in field ? field.fields?.find((f) => f.key === m[3]) : undefined;
  if (!item || item[m[3]] !== undefined || !isText(sub?.kind)) return data;
  const next = list!.slice();
  next[Number(m[2])] = { ...item, [m[3]]: value };
  return { ...d, [m[1]]: next } as T;
}
