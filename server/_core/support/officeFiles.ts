/**
 * Inspección de documentos Office de Open XML (DOCX y XLSX) para los adjuntos de soporte.
 *
 * Un DOCX/XLSX es un ZIP. Se admite SOLO si, leyendo su contenido real (no su extensión ni su tipo declarado):
 *  - es un ZIP «normal»: sin cifrar, sin ZIP64 ni varios discos, sin nombres con ruta (`..`, `/` inicial, `\`), sin
 *    duplicados, con pocas entradas y con tamaños descomprimidos coherentes y acotados (anti «zip bomb»);
 *  - su parte principal es un documento (`word/document.xml`) u hoja de cálculo (`xl/workbook.xml`) con su tipo de
 *    contenido ESTÁNDAR: se rechazan los que habilitan macros (`.docm`/`.xlsm`) y las plantillas (`.dotx`/`.xltx`);
 *  - no contiene macros VBA, controles ActiveX, objetos OLE incrustados, personalización de la cinta (`customUI`),
 *    hojas de macros de Excel 4 ni vínculos a libros externos;
 *  - ninguna relación apunta a un recurso externo salvo los hipervínculos (plantillas remotas, imágenes remotas y
 *    marcos externos se rechazan).
 * Los formatos antiguos (.doc, .xls: OLE binario) NO se admiten: no hay forma fiable de comprobar que no llevan macros.
 */
import zlib from "node:zlib";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const OFFICE_LIMITS = { entries: 1000, totalBytes: 50 * 1024 * 1024, entryBytes: 25 * 1024 * 1024, xmlBytes: 2 * 1024 * 1024 } as const;

interface Entry { name: string; method: number; comp: number; size: number; offset: number }

const FORBIDDEN_PART = /(vbaproject|vbadata|\/activex\/|\/embeddings\/|macrosheets\/|dialogsheets\/|externallinks\/|customui|oleobject|\.ocx$|\.exe$|\.dll$|\.js$|\.vbs$|\.bat$|\.cmd$|\.ps1$)/i;
const FORBIDDEN_TYPE = /(macroenabled|vbaproject|activex|oleobject|externallink|customui|\.template\b|ms-office\.vba)/i;
const FORBIDDEN_REL = /(vbaproject|oleobject|activex|externallink|attachedtemplate|customui|\/package|\/frame|subdocument|\/macrosheet|\/vbadata)/i;

export type OfficeKind = "docx" | "xlsx";
export interface OfficeResult { kind: OfficeKind | null; reason?: string }

const reject = (reason: string): OfficeResult => ({ kind: null, reason });

function readEntries(b: Buffer): Entry[] | string {
  const from = Math.max(0, b.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = b.length - 22; i >= from; i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return "zip_sin_directorio";
  const disk = b.readUInt16LE(eocd + 4), cdDisk = b.readUInt16LE(eocd + 6), n = b.readUInt16LE(eocd + 10), cdSize = b.readUInt32LE(eocd + 12), cdOff = b.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0) return "zip_varios_discos";
  if (n === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) return "zip64";
  if (n === 0 || n > OFFICE_LIMITS.entries) return "zip_entradas";
  if (cdOff + cdSize > eocd) return "zip_directorio_invalido";
  const out: Entry[] = [];
  let p = cdOff;
  for (let i = 0; i < n; i++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) return "zip_directorio_invalido";
    const flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10), comp = b.readUInt32LE(p + 20), size = b.readUInt32LE(p + 24);
    const nl = b.readUInt16LE(p + 28), el = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), offset = b.readUInt32LE(p + 42);
    if (p + 46 + nl + el + cl > b.length) return "zip_directorio_invalido";
    if (flags & 1) return "zip_cifrado";
    if (method !== 0 && method !== 8) return "zip_metodo";
    if (comp === 0xffffffff || size === 0xffffffff) return "zip64";
    const name = b.toString("utf8", p + 46, p + 46 + nl);
    out.push({ name, method, comp, size, offset });
    p += 46 + nl + el + cl;
  }
  return out;
}

/** Descomprime una entrada con tope y comprueba que el tamaño real es el declarado. */
function inflate(b: Buffer, e: Entry, cap: number): Buffer | null {
  if (e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== 0x04034b50) return null;
  const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
  if (start + e.comp > b.length) return null;
  const raw = b.subarray(start, start + e.comp);
  try {
    const data = e.method === 0 ? raw : zlib.inflateRawSync(raw, { maxOutputLength: Math.min(cap, e.size + 1) });
    return data.length === e.size ? data : null;
  } catch {
    return null;
  }
}

export function inspectOffice(b: Buffer): OfficeResult {
  if (b.length < 30 || b.readUInt32LE(0) !== 0x04034b50) return reject("no_es_zip");
  const entries = readEntries(b);
  if (typeof entries === "string") return reject(entries);
  const seen = new Set<string>();
  let total = 0;
  for (const e of entries) {
    const key = e.name.toLowerCase();
    if (!e.name || /[\u0000-\u001f\\]/.test(e.name) || e.name.startsWith("/") || e.name.split("/").includes("..") || /^[a-z]:/i.test(e.name)) return reject("nombre_invalido");
    if (seen.has(key)) return reject("nombre_duplicado");
    seen.add(key);
    if (FORBIDDEN_PART.test("/" + e.name)) return reject("parte_prohibida");
    if (e.size > OFFICE_LIMITS.entryBytes) return reject("entrada_grande");
    total += e.size;
    if (total > OFFICE_LIMITS.totalBytes) return reject("zip_bomb");
    if (e.size > 1024 * 1024 && e.comp > 0 && e.size / e.comp > 200) return reject("zip_bomb");
  }
  const byName = new Map(entries.map((e) => [e.name, e]));
  const ct = byName.get("[Content_Types].xml");
  if (!ct) return reject("sin_content_types");
  // Todas las entradas deben descomprimirse al tamaño declarado (un tamaño falso es un ataque al lector)
  let budget = OFFICE_LIMITS.totalBytes;
  const xml = new Map<string, string>();
  for (const e of entries) {
    if (e.name.endsWith("/")) continue;
    const data = inflate(b, e, Math.min(budget, OFFICE_LIMITS.entryBytes));
    if (!data) return reject("entrada_corrupta");
    budget -= data.length;
    if (e.name === "[Content_Types].xml" || e.name.endsWith(".rels")) {
      if (data.length > OFFICE_LIMITS.xmlBytes) return reject("xml_grande");
      xml.set(e.name, data.toString("utf8"));
    }
  }
  const types = xml.get("[Content_Types].xml") ?? "";
  if (FORBIDDEN_TYPE.test(types)) return reject("tipo_de_contenido_prohibido");
  for (const [name, rels] of Array.from(xml)) {
    if (name === "[Content_Types].xml") continue;
    for (const m of Array.from(rels.matchAll(/<Relationship\b[^>]*>/gi))) {
      const tag = m[0];
      const type = /\bType="([^"]*)"/i.exec(tag)?.[1] ?? "";
      if (FORBIDDEN_REL.test(type) || FORBIDDEN_REL.test(/\bTarget="([^"]*)"/i.exec(tag)?.[1] ?? "")) return reject("relacion_prohibida");
      if (/\bTargetMode="External"/i.test(tag) && !/\/hyperlink$/i.test(type)) return reject("recurso_externo");
    }
  }
  const main = (part: string) => new RegExp(`<Override\\b[^>]*PartName="/${part.replace(/[.]/g, "\\.")}"[^>]*ContentType="([^"]*)"`, "i").exec(types)?.[1] ?? new RegExp(`<Override\\b[^>]*ContentType="([^"]*)"[^>]*PartName="/${part.replace(/[.]/g, "\\.")}"`, "i").exec(types)?.[1];
  const hasDoc = byName.has("word/document.xml"), hasBook = byName.has("xl/workbook.xml");
  if (hasDoc === hasBook) return reject("tipo_no_reconocido");
  if (hasDoc) return main("word/document.xml") === "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" ? { kind: "docx" } : reject("documento_no_estandar");
  return main("xl/workbook.xml") === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" ? { kind: "xlsx" } : reject("hoja_no_estandar");
}
