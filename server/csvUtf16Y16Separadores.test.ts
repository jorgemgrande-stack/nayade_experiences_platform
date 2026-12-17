import { describe, it, expect } from "vitest";
import { sanitizeCsvBuffer } from "./_core/csvSafe";
import { pnlCsv, cashflowCsv } from "./finance/analysisRules";

const u16 = (s: string, be: boolean) => { const o = Buffer.alloc(s.length * 2); for (let i = 0; i < s.length; i++) be ? o.writeUInt16BE(s.charCodeAt(i), i * 2) : o.writeUInt16LE(s.charCodeAt(i), i * 2); return o; };

describe("UTF-16 malformado: sin excepción, bytes conservados, nunca anunciado como seguro", () => {
  for (const be of [true, false]) {
    const bom = Buffer.from(be ? [0xfe, 0xff] : [0xff, 0xfe]);
    it(`${be ? "BE" : "LE"} con BOM y longitud impar`, () => {
      const body = Buffer.concat([u16("a;=1\r\nb;2", be), Buffer.from([0x41])]);
      const r = sanitizeCsvBuffer(Buffer.concat([bom, body]));
      expect(r.encoding).toBe(be ? "utf16be" : "utf16le");
      expect(r.ambiguous).toBeGreaterThan(0);
      expect(r.neutralized).toBe(1);
      expect(r.data.subarray(0, 2)).toEqual(bom);
      expect(r.data[r.data.length - 1]).toBe(0x41); // byte final suelto conservado
      expect(r.data.subarray(2, r.data.length - 1)).toEqual(u16("a;'=1\r\nb;2", be));
    });
    it(`${be ? "BE" : "LE"} solo BOM y un byte`, () => {
      const r = sanitizeCsvBuffer(Buffer.concat([bom, Buffer.from([0x00])]));
      expect(r.data).toEqual(Buffer.concat([bom, Buffer.from([0x00])]));
      expect(r.ambiguous).toBe(1);
    });
    it(`${be ? "BE" : "LE"} sustituto suelto: se conserva byte a byte`, () => {
      const lone = Buffer.alloc(2); be ? lone.writeUInt16BE(0xd800, 0) : lone.writeUInt16LE(0xd800, 0);
      const input = Buffer.concat([bom, u16("x;", be), lone, u16(";y", be)]);
      const r = sanitizeCsvBuffer(input);
      expect(r.data).toEqual(input);
      expect(r.neutralized).toBe(0);
    });
    it(`${be ? "BE" : "LE"} limpio y válido sigue sin ambiguos`, () => {
      const r = sanitizeCsvBuffer(Buffer.concat([bom, u16("a;=1", be)]));
      expect(r.ambiguous).toBe(0);
      expect(r.data).toEqual(Buffer.concat([bom, u16("a;'=1", be)]));
    });
  }
  it("sin BOM y longitud impar no lanza", () => {
    const b = Buffer.concat([u16("=1;2", true), Buffer.from([0x00])]);
    expect(() => sanitizeCsvBuffer(b)).not.toThrow();
  });
  it("entradas aleatorias nunca lanzan", () => {
    for (let n = 0; n < 300; n++) {
      const len = Math.floor(Math.random() * 40);
      const b = Buffer.alloc(len);
      for (let i = 0; i < len; i++) b[i] = [0, 0xfe, 0xff, 0x3d, 0x22, 0x3b, Math.floor(Math.random() * 256)][Math.floor(Math.random() * 7)];
      if (n % 2 && len >= 2) b.writeUInt16BE(0xfeff, 0);
      expect(() => sanitizeCsvBuffer(b)).not.toThrow();
    }
  });
});

/** Parser CSV mínimo (separador «;», comillas RFC 4180) para comprobar que las columnas no se desplazan. */
function parse(csv: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ""; let q = false;
  const s = csv.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ";") { row.push(cur); cur = ""; }
    else if (c === "\r") { /* */ } else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  return rows;
}

describe("exportaciones del análisis financiero: separadores, comillas y saltos no desplazan columnas", () => {
  const line = (label: string, code: string, name: string) => ({ label, values: [1, 2], totalCents: 3, compareTotalCents: null, variationCents: null, variationPct: null, accounts: [{ code, name, values: [1, 2], totalCents: 3, compareTotalCents: null }] }) as any;
  it("P&G con etiquetas de periodo, partida, código y nombre hostiles", () => {
    const csv = pnlCsv({ periods: [{ label: "a;b" }, { label: 'x"y' }], lines: [line("Venta;\"A\"\nB", "6;0", "=HYPERLINK(\"x\";\"y\")")], compare: null });
    const rows = parse(csv);
    const width = rows[0].length;
    expect(width).toBe(5);
    for (const r of rows) expect(r.length).toBe(width);
    expect(rows[0].slice(2, 4)).toEqual(["a;b", 'x"y']);
    expect(rows[1][0]).toBe('Venta;"A" B');
    expect(rows[2][1]).toBe("6;0");
    expect(rows[2][0]).toBe('\'   =HYPERLINK("x";"y")'); // una sola celda, sin desplazar columnas
  });
  it("tesorería: clave y descripción con separadores", () => {
    const csv = cashflowCsv({ accounts: [{ code: "1;1", name: "Caja;\"x\"", openingCents: 0, inCents: 0, outCents: 0, closingCents: 0 }], totals: { openingCents: 0, inCents: 0, outCents: 0, closingCents: 0 }, byNature: [{ key: "k;1", label: "=1+1", inCents: 0, outCents: 0, netCents: 0 }], months: [{ month: "2026-01", inCents: 0, outCents: 0, netCents: 0 }], forecast: null } as any);
    const rows = parse(csv);
    for (const r of rows) expect(r.length).toBe(7);
    expect(rows[1][1]).toBe("1;1");
    expect(rows[3][1]).toBe("k;1");
    expect(rows[3][2]).toBe("'=1+1");
  });
});
