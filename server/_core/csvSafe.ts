/**
 * Seguridad de CSV frente a la inyección de fórmulas (CSV/formula injection).
 *
 * Riesgo: una hoja de cálculo evalúa como fórmula una celda cuyo primer carácter es `=`, `+`, `-`, `@`, tabulador o
 * retorno de carro (p. ej. `=HYPERLINK(...)`, `=WEBSERVICE(...)`, DDE `=cmd|' /C ...'!A0`) y puede enviar datos a un
 * tercero o ejecutar una orden al abrir el archivo. «Vista protegida» NO es una garantía (se desactiva con un clic).
 *
 * Política por contexto:
 *  - CSV GENERADOS por Big Elephant (exportaciones, informes): cada celda de TEXTO pasa por `neutralizeCell` (antepone «'»).
 *    Los importes y números se escriben como número, no como texto, y no se tocan.
 *  - CSV APORTADOS por clientes (adjuntos): el original se guarda SIN modificar. Al descargarlo, la variante por defecto es
 *    la versión SEGURA (`sanitizeCsvBuffer`), identificada como tal (nombre, cabeceras y aviso en la interfaz) SOLO si el análisis
 *    no encontró nada ambiguo. Si hay algo ambiguo (comillas sin cerrar, espacios antes de comillas, texto tras comillas)
 *    se neutraliza igualmente lo que parece fórmula pero NO se anuncia como segura: variante «revisar». El original solo
 *    se entrega bajo petición expresa, con advertencia, y queda registrado.
 *  - PREVISUALIZACIONES: se muestran como texto, nunca como hoja; si se ofrecieran, usarían la versión segura.
 */

const TRIGGER = /^[=+\-@\t\r]/;
/**
 * Números legítimos (con signo, decimales con . o ,, miles, %, notación científica y símbolo de moneda opcional):
 * no son fórmulas y no se alteran, así que los importes negativos, decimales y porcentajes conservan su significado.
 */
const NUMERIC = /^[+-]?\s?(?:[€$£]\s?)?(?:\d+(?:[.,]\d+)*|[.,]\d+)(?:[eE][+-]?\d+)?\s?(?:%|[€$£]|EUR|USD)?$/;

/** ¿Podría una hoja de cálculo interpretar este valor como fórmula? (se ignoran los espacios iniciales) */
export function isFormulaLike(v: string): boolean {
  const t = v.replace(/^[  ]+/, "");
  if (!TRIGGER.test(t)) return false;
  return !NUMERIC.test(t.trim());
}

/** Celda de texto de un CSV generado: si pudiera ser una fórmula, se antepone «'» (la celda se ve igual, pero como texto). */
export function neutralizeCell(v: string): string {
  return isFormulaLike(v) ? `'${v}` : v;
}

export interface SanitizeResult {
  text: string;
  /** Celdas en las que se antepuso «'». */
  neutralized: number;
  /** Casos que dos lectores distintos (Excel, LibreOffice…) interpretarían de forma diferente: el resultado NO se anuncia como seguro. */
  ambiguous: number;
}

const BOM = "﻿";
const isDelim = (c: string | undefined) => c === "," || c === ";" || c === "\t" || c === "\n" || c === "\r";

/** Neutraliza, dentro de un tramo ambiguo, cada subcampo que un lector sin comillas vería como fórmula. */
function neutralizeSpan(span: string): { text: string; count: number } {
  let count = 0;
  const text = span
    .split(/([,;\t\n\r])/)
    .map((p, idx) => {
      if (idx % 2 === 1) return p;
      if (idx > 0 && isFormulaLike(p)) {
        count++;
        return `'${p}`;
      }
      return p;
    })
    .join("");
  return { text, count };
}

/**
 * Versión segura de un CSV ya existente (aportado por un cliente). Recorre el CSV respetando comillas (RFC 4180:
 * comillas dobles escapadas y saltos de línea dentro de campos) y los separadores `,` `;` y tabulador. Solo toca el
 * PRIMER carácter del valor de las celdas que podrían ser fórmula; el resto del archivo no cambia byte a byte.
 * Un BOM inicial se conserva y no cuenta como contenido (Excel lo descarta antes de leer la primera celda).
 */
export function sanitizeCsv(input: string): SanitizeResult {
  let prefix = "";
  if (input.startsWith(BOM)) {
    prefix = BOM;
    input = input.slice(1);
  }
  let out = "";
  let neutralized = 0;
  let ambiguous = 0;
  let i = 0;
  const n = input.length;
  while (i <= n) {
    let j = i;
    const ws = /^[  ]*/.exec(input.slice(j, j + 64))![0].length;
    const quoteAt = j + ws;
    if (input[quoteAt] === "\"") {
      const valueStart = quoteAt + 1;
      let k = valueStart;
      let value = "";
      let closed = false;
      for (; k < n; k++) {
        if (input[k] === "\"") {
          if (input[k + 1] === "\"") { value += "\""; k++; continue; }
          closed = true;
          break;
        }
        value += input[k];
      }
      if (ws > 0 || !closed) {
        // Espacios antes de las comillas o comillas sin cerrar: un lector lo trata como campo entrecomillado y otro como texto suelto.
        ambiguous++;
      }
      const bad = isFormulaLike(value);
      if (bad) neutralized++;
      let field = input.slice(j, quoteAt) + "\"" + (bad ? "'" : "") + input.slice(valueStart, k) + (closed ? "\"" : "");
      if (ws > 0) {
        // Lectura alternativa sin comillas: también se protege cada subcampo que empezaría por un disparador
        const alt = neutralizeSpan(field);
        neutralized += alt.count;
        field = alt.text;
      }
      out += field;
      j = closed ? k + 1 : k;
      // Texto tras la comilla de cierre (p. ej. «"a"=1+1»): ambiguo; se conserva tal cual hasta el delimitador y se revisa como celda
      if (closed && j < n && !isDelim(input[j])) {
        ambiguous++;
        let e = j;
        while (e < n && !isDelim(input[e])) e++;
        const tail = input.slice(j, e);
        const bad2 = isFormulaLike(tail);
        if (bad2) neutralized++;
        out += (bad2 ? "'" : "") + tail;
        j = e;
      }
    } else {
      let k = j;
      while (k < n && !isDelim(input[k])) k++;
      const value = input.slice(j, k);
      const bad = isFormulaLike(value);
      if (bad) neutralized++;
      out += (bad ? "'" : "") + value;
      j = k;
    }
    if (j >= n) break;
    const c = input[j];
    out += c;
    i = j + 1;
    if (c === "\r" && input[i] === "\n") { out += "\n"; i++; }
    if (i === n) break;
  }
  return { text: prefix + out, neutralized, ambiguous };
}

export interface SanitizeBufferResult { data: Buffer; neutralized: number; ambiguous: number; encoding: "utf8" | "utf16le" | "utf16be" | "latin1" }

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** ¿Muchos bytes nulos alternos? (UTF-16 sin BOM, típico del «Texto Unicode» de Excel). Devuelve el extremo o null. */
function bomlessUtf16(b: Buffer): "utf16le" | "utf16be" | null {
  const len = Math.min(b.length, 512);
  if (len < 4) return null;
  let even = 0, odd = 0;
  for (let i = 0; i < len; i++) if (b[i] === 0) (i % 2 === 0 ? even++ : odd++);
  const half = len / 2;
  if (odd > half * 0.3 && even === 0) return "utf16le";
  if (even > half * 0.3 && odd === 0) return "utf16be";
  return null;
}

/**
 * Sanea un CSV a nivel de bytes sin cambiar su codificación: UTF-8 (con o sin BOM), UTF-16 (con o sin BOM) y
 * cualquier otra de un byte por carácter (Windows-1252, ISO-8859-1…), que se recorre como latin1 para que cada byte
 * vuelva idéntico. Antes se asumía UTF-8: un CSV en Windows-1252 perdía las tildes y uno en UTF-16 no se saneaba.
 */
export function sanitizeCsvBuffer(buf: Buffer): SanitizeBufferResult {
  const toBuf = (s: string, enc: BufferEncoding, bom?: Buffer) => (bom ? Buffer.concat([bom, Buffer.from(s, enc)]) : Buffer.from(s, enc));
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    const r = sanitizeCsv(buf.subarray(2).toString("utf16le"));
    return { data: toBuf(r.text, "utf16le", Buffer.from([0xff, 0xfe])), neutralized: r.neutralized, ambiguous: r.ambiguous, encoding: "utf16le" };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const sw = Buffer.from(buf.subarray(2));
    sw.swap16();
    const r = sanitizeCsv(sw.toString("utf16le"));
    const out = Buffer.from(r.text, "utf16le");
    out.swap16();
    return { data: Buffer.concat([Buffer.from([0xfe, 0xff]), out]), neutralized: r.neutralized, ambiguous: r.ambiguous, encoding: "utf16be" };
  }
  const nobom = bomlessUtf16(buf);
  if (nobom === "utf16le") {
    const r = sanitizeCsv(buf.toString("utf16le"));
    return { data: toBuf(r.text, "utf16le"), neutralized: r.neutralized, ambiguous: r.ambiguous, encoding: "utf16le" };
  }
  if (nobom === "utf16be") {
    const sw = Buffer.from(buf);
    if (sw.length % 2 === 1) return { ...sanitizeFallback(buf) };
    sw.swap16();
    const r = sanitizeCsv(sw.toString("utf16le"));
    const out = Buffer.from(r.text, "utf16le");
    out.swap16();
    return { data: out, neutralized: r.neutralized, ambiguous: r.ambiguous, encoding: "utf16be" };
  }
  try {
    const r = sanitizeCsv(UTF8.decode(buf));
    return { data: Buffer.from(r.text, "utf8"), neutralized: r.neutralized, ambiguous: r.ambiguous, encoding: "utf8" };
  } catch {
    return sanitizeFallback(buf);
  }
}

function sanitizeFallback(buf: Buffer): SanitizeBufferResult {
  const r = sanitizeCsv(buf.toString("latin1"));
  return { data: Buffer.from(r.text, "latin1"), neutralized: r.neutralized, ambiguous: r.ambiguous, encoding: "latin1" };
}
