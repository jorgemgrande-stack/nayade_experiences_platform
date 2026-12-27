/**
 * Extractores de texto. Se ejecutan SOLO tras antivirus limpio. Nunca ejecutan macros ni contenido incrustado ni
 * resuelven enlaces externos: DOCX/XLSX pasan antes por `inspectOffice` (macros, OLE, ActiveX, externos, zip-bomb).
 */
import JSZip from "jszip";
import { inspectOffice } from "../../_core/support/officeFiles";
import { DOCUMENT_LIMITS, DOCUMENT_MIMES, ExtractionRejected, type DocumentMime, type TextExtractor } from "./types";

const decodeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff))).replace(/&amp;/g, "&");

export class PlainTextExtractor implements TextExtractor {
  async extract(data: Buffer): Promise<{ text: string }> {
    if (data.includes(0)) throw new ExtractionRejected("texto_binario");
    return { text: data.toString("utf8") };
  }
}

/** CSV: cada fila → «col: valor; …» con la primera fila como cabecera. No interpreta fórmulas (=, +, -, @ quedan como texto). */
export class CsvExtractor implements TextExtractor {
  async extract(data: Buffer): Promise<{ text: string }> {
    if (data.includes(0)) throw new ExtractionRejected("texto_binario");
    const rows = parseCsv(data.toString("utf8"));
    if (rows.length === 0) return { text: "" };
    const head = rows[0];
    const lines = rows.slice(1).map((r) => r.map((v, i) => (v ? `${head[i] || `col${i + 1}`}: ${v}` : "")).filter(Boolean).join("; ")).filter(Boolean);
    return { text: lines.length ? lines.join("\n\n") : head.join("; ") };
  }
}

export function parseCsv(s: string): string[][] {
  const delim = (s.split("\n", 1)[0].match(/;/g)?.length ?? 0) > (s.split("\n", 1)[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; if (rows.length > 20_000) break; }
    else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((v) => v.trim()));
}

/** DOCX: lee solo `word/document.xml` (texto de <w:t>); un párrafo por línea, `Heading*`/`Title` como título markdown. */
export class DocxExtractor implements TextExtractor {
  async extract(data: Buffer): Promise<{ text: string }> {
    const r = inspectOffice(data);
    if (r.kind !== "docx") throw new ExtractionRejected(r.reason ?? "no_es_docx", "quarantine");
    const zip = await JSZip.loadAsync(data);
    const f = zip.file("word/document.xml");
    if (!f) throw new ExtractionRejected("sin_documento");
    const xml = await f.async("string");
    if (xml.length > 8 * 1024 * 1024) throw new ExtractionRejected("texto_excesivo");
    const out: string[] = [];
    for (const p of Array.from(xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g))) {
      const para = p[0];
      const style = /<w:pStyle\b[^>]*w:val="([^"]*)"/.exec(para)?.[1] ?? "";
      const text = Array.from(para.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/g)).map((m) => (m[1] === undefined ? " " : decodeXml(m[1]))).join("").trim();
      if (!text) { out.push(""); continue; }
      out.push(/^(Heading\d|Title|Titulo|T\u00edtulo|Titre|\u00dcberschrift)/i.test(style) ? `# ${text}` : text);
    }
    return { text: out.join("\n") };
  }
}

/** XLSX con la librería `xlsx` ya presente: SOLO valores en caché (sin fórmulas, estilos, HTML ni enlaces externos). */
export class XlsxExtractor implements TextExtractor {
  constructor(private readXlsx?: (data: Buffer) => Promise<{ SheetNames: string[]; Sheets: Record<string, unknown> }>, private toCsv?: (sheet: unknown) => string) {}
  async extract(data: Buffer): Promise<{ text: string }> {
    const r = inspectOffice(data);
    if (r.kind !== "xlsx") throw new ExtractionRejected(r.reason ?? "no_es_xlsx", "quarantine");
    const XLSX: any = this.readXlsx ? null : await import("xlsx");
    const wb = this.readXlsx ? await this.readXlsx(data) : XLSX.read(data, { type: "buffer", cellFormula: false, cellHTML: false, cellStyles: false, cellDates: true, bookVBA: false, sheetRows: 5001 });
    const parts: string[] = [];
    for (const name of wb.SheetNames.slice(0, 20)) {
      const csv = this.toCsv ? this.toCsv(wb.Sheets[name]) : XLSX.utils.sheet_to_csv(wb.Sheets[name], { FS: ";", blankrows: false });
      const { text } = await new CsvExtractor().extract(Buffer.from(csv, "utf8"));
      if (text) parts.push(`# ${name}\n${text}`);
    }
    return { text: parts.join("\n\n") };
  }
}

/**
 * PDF con texto (sin OCR). `pdf-parse` 1.x usa un pdf.js antiguo: se aísla tras este puerto, con tope de tiempo y de
 * tamaño, y solo se invoca tras antivirus limpio. El parser es inyectable (pruebas y, si Dirección lo decide, un
 * proceso aislado). Un PDF cifrado o sin texto → rechazo definitivo (sin OCR).
 */
export class PdfExtractor implements TextExtractor {
  constructor(private parse?: (data: Buffer) => Promise<{ text?: string }>, private timeoutMs: number = DOCUMENT_LIMITS.extractTimeoutMs) {}
  async extract(data: Buffer): Promise<{ text: string }> {
    // Contenido activo en claro (JavaScript, lanzadores, adjuntos incrustados): no se procesa. El antivirus sigue siendo el control principal.
    if (/\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia)\b/.test(data.toString("latin1"))) throw new ExtractionRejected("pdf_contenido_activo", "quarantine");
    const parse = this.parse ?? (async (d: Buffer) => { const spec = "pdf-parse/lib/pdf-parse.js"; const m: any = await import(spec); return (m.default ?? m)(new Uint8Array(d)); }); // pdf.js 1.x falla con Buffer de Node (ignora byteOffset): se le pasa un Uint8Array propio
    let timer: NodeJS.Timeout | undefined;
    try {
      const res = await Promise.race([parse(data), new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new ExtractionRejected("pdf_timeout")), this.timeoutMs); })]);
      const text = res.text ?? "";
      if (text.trim().length < 20) throw new ExtractionRejected("pdf_sin_texto");
      return { text };
    } catch (e) {
      if (e instanceof ExtractionRejected) throw e;
      if (/password|encrypt/i.test(String((e as Error)?.message))) throw new ExtractionRejected("pdf_cifrado");
      throw new ExtractionRejected("pdf_ilegible");
    } finally { if (timer) clearTimeout(timer); }
  }
}

export class DefaultTextExtractor implements TextExtractor {
  constructor(private by: Partial<Record<DocumentMime, TextExtractor>> = {
    [DOCUMENT_MIMES.txt]: new PlainTextExtractor(), [DOCUMENT_MIMES.csv]: new CsvExtractor(), [DOCUMENT_MIMES.docx]: new DocxExtractor(),
    [DOCUMENT_MIMES.xlsx]: new XlsxExtractor(), [DOCUMENT_MIMES.pdf]: new PdfExtractor(),
  }) {}
  extract(data: Buffer, mime: DocumentMime) {
    const x = this.by[mime];
    if (!x) throw new ExtractionRejected("formato_no_admitido");
    return x.extract(data, mime);
  }
}
