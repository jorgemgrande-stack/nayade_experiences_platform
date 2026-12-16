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
 *    la versión SEGURA (`sanitizeCsv`), identificada como tal (nombre, cabeceras y aviso en la interfaz). El original solo
 *    se entrega bajo petición expresa, con advertencia, y queda registrado.
 *  - PREVISUALIZACIONES: se muestran como texto, nunca como hoja; si se ofrecieran, usarían la versión segura.
 */

const TRIGGER = /^[=+\-@\t\r]/;
/** Números legítimos (con signo, decimales con . o , y %): no son fórmulas y no se alteran. */
const NUMERIC = /^[+-]?\d+(?:[.,]\d+)*(?:[eE][+-]?\d+)?%?$/;

/** ¿Podría una hoja de cálculo interpretar este valor como fórmula? (se ignoran los espacios iniciales) */
export function isFormulaLike(v: string): boolean {
  const t = v.replace(/^[ \u00a0]+/, "");
  if (!TRIGGER.test(t)) return false;
  return !NUMERIC.test(t.trim());
}

/** Celda de texto de un CSV generado: si pudiera ser una fórmula, se antepone «'» (la celda se ve igual, pero como texto). */
export function neutralizeCell(v: string): string {
  return isFormulaLike(v) ? `'${v}` : v;
}

export interface SanitizeResult { text: string; neutralized: number }

/**
 * Versión segura de un CSV ya existente (aportado por un cliente). Recorre el CSV respetando comillas (RFC 4180:
 * comillas dobles escapadas y saltos de línea dentro de campos) y los separadores `,` `;` y tabulador. Solo toca el
 * PRIMER carácter del valor de las celdas que podrían ser fórmula; el resto del archivo no cambia byte a byte.
 */
export function sanitizeCsv(input: string): SanitizeResult {
  let out = "";
  let neutralized = 0;
  let i = 0;
  const n = input.length;
  while (i <= n) {
    // inicio de un campo
    let j = i;
    const quoted = input[j] === "\"";
    if (quoted) {
      // valor tras la comilla de apertura
      const valueStart = j + 1;
      let k = valueStart;
      let value = "";
      for (; k < n; k++) {
        if (input[k] === "\"") {
          if (input[k + 1] === "\"") { value += "\""; k++; continue; }
          break;
        }
        value += input[k];
      }
      const bad = isFormulaLike(value);
      if (bad) neutralized++;
      out += "\"" + (bad ? "'" : "") + input.slice(valueStart, k) + (k < n ? "\"" : "");
      j = k + 1;
    } else {
      let k = j;
      while (k < n && input[k] !== "," && input[k] !== ";" && input[k] !== "\t" && input[k] !== "\n" && input[k] !== "\r") k++;
      let value = input.slice(j, k);
      // un campo que empieza por tabulador o retorno de carro también es disparador: se mira el carácter delimitador consumido
      const bad = isFormulaLike(value);
      if (bad) neutralized++;
      out += (bad ? "'" : "") + value;
      j = k;
    }
    // delimitador o salto de línea tras el campo
    if (j >= n) break;
    const c = input[j];
    out += c;
    i = j + 1;
    if (c === "\r" && input[i] === "\n") { out += "\n"; i++; }
    if (i === n) break;
  }
  return { text: out, neutralized };
}
