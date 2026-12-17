import { describe, it, expect } from "vitest";
import { isFormulaLike, neutralizeCell, sanitizeCsv } from "./_core/csvSafe";

describe("CSV: inyección de fórmulas", () => {
  it("detecta lo que una hoja de cálculo evaluaría y deja pasar números y texto normal", () => {
    for (const v of ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", "\t=1", "\r=1", " =HYPERLINK(\"http://x\")", "=WEBSERVICE(\"http://x\")", "-cmd|' /C calc'!A0", "+34 600 123 456"]) expect(isFormulaLike(v), v).toBe(true); // un teléfono con «+» y espacios también se neutraliza (política segura)
    for (const v of ["hola", "-12,50", "1,5", "-5", "12%", "-1.234,56", "email@x.es", "a=b", "", "—"]) expect(isFormulaLike(v), v).toBe(false);
    expect(neutralizeCell("=1+1")).toBe("'=1+1");
    expect(neutralizeCell("normal")).toBe("normal");
    expect(neutralizeCell("-12,50")).toBe("-12,50");
  });
  it("sanea un CSV: solo toca las celdas peligrosas y respeta comillas, separadores y saltos de línea", () => {
    const src = 'nombre,importe,nota\r\nAna,-12.5,"=cmd|\' /C calc\'!A0"\r\n"=1+1";+x;hola\r\nluis,@sum(1),"línea 1\n=2+2"\r\n';
    const r = sanitizeCsv(src);
    expect(r.neutralized).toBe(4);
    expect(r.text).toBe('nombre,importe,nota\r\nAna,-12.5,"\'=cmd|\' /C calc\'!A0"\r\n"\'=1+1";\'+x;hola\r\nluis,\'@sum(1),"línea 1\n=2+2"\r\n');
    // el «=» de la segunda línea DENTRO de un campo con comillas no es inicio de celda: no se toca
    expect(r.text).toContain("línea 1\n=2+2");
  });
  it("un CSV limpio no cambia ni un byte; el vacío y los finales sin salto de línea funcionan", () => {
    const clean = "a,b\r\n1,2\r\n-3,4";
    expect(sanitizeCsv(clean)).toEqual({ text: clean, neutralized: 0, ambiguous: 0 });
    expect(sanitizeCsv("")).toEqual({ text: "", neutralized: 0, ambiguous: 0 });
    expect(sanitizeCsv("=1").text).toBe("'=1");
    expect(sanitizeCsv("a,=1").text).toBe("a,'=1");
    expect(sanitizeCsv("a,\n=1\n").text).toBe("a,\n'=1\n");
    expect(sanitizeCsv("\"\"\"=x\"\"\",ok").neutralized).toBe(0);
  });
  it("dos pasadas dan lo mismo que una (idempotente)", () => {
    const once = sanitizeCsv("=1,+2,@3\r\n=4").text;
    expect(sanitizeCsv(once)).toEqual({ text: once, neutralized: 0, ambiguous: 0 });
  });
});

import { registerCsv } from "./invoicing/register";
describe("exportaciones de Big Elephant", () => {
  it("el libro registro neutraliza un nombre de cliente con fórmula, incluso con forma «-1+1», y no toca los importes", () => {
    const inv: any = { id: 1, number: "A-1", issueDate: "2026-01-02", operationDate: "2026-01-02", seriesCode: "A", status: "issued", kind: "invoice", paymentStatus: "paid", totalCents: 12100, originalInvoiceId: null, fiscal: { invoiceType: "complete" }, customer: { taxId: "B123", legalName: "-1+cmd|' /C calc'!A0" }, lines: [{ taxRateBp: 2100, baseCents: 10000, taxCents: 2100 }] };
    const csv = registerCsv([inv]);
    expect(csv).toContain("'-1+cmd|");
    expect(csv).not.toMatch(/;-1\+cmd/);
  });
});

import { sanitizeCsvBuffer } from "./_core/csvSafe";
import { sendAttachment } from "./controlPlane/ticketAttachments";

describe("auditoría del saneador: BOM, espacios antes de comillas, campos ambiguos, codificaciones y semántica", () => {
  it("un BOM UTF-8 inicial no oculta una fórmula en la primera celda y se conserva", () => {
    const r = sanitizeCsv("\uFEFF=1+1,ok\r\n");
    expect(r.text).toBe("\uFEFF'=1+1,ok\r\n");
    expect(r.neutralized).toBe(1);
    expect(sanitizeCsv("\uFEFF\"=cmd|' /C calc'!A0\",x").text).toBe("\uFEFF\"'=cmd|' /C calc'!A0\",x");
    expect(sanitizeCsv("\uFEFFa,b\r\n1,2")).toEqual({ text: "\uFEFFa,b\r\n1,2", neutralized: 0, ambiguous: 0 });
  });
  it("espacios antes de las comillas: se protegen las dos lecturas posibles y se marca como ambiguo", () => {
    const a = sanitizeCsv(" \"=cmd|x\",ok");
    expect(a.ambiguous).toBe(1);
    expect(a.text).toContain("'=cmd|x");
    // lectura sin comillas: ` "a,=1"` se vería como dos celdas; la segunda no puede quedar como fórmula
    const b = sanitizeCsv(" \"a,=1+1\"");
    expect(b.ambiguous).toBe(1);
    expect(b.text).toBe(" \"a,'=1+1\"");
    expect(sanitizeCsv("\u00a0\"x\"").ambiguous).toBe(1);
  });
  it("comillas sin cerrar o texto tras la comilla de cierre son ambiguos (no seguros) y aun así se neutraliza lo peligroso", () => {
    const open = sanitizeCsv("a,\"=1+1");
    expect(open.ambiguous).toBe(1);
    expect(open.text).toBe("a,\"'=1+1");
    const tail = sanitizeCsv("\"a\"=1+1,b");
    expect(tail.ambiguous).toBe(1);
    expect(tail.text).toBe("\"a\"'=1+1,b");
    expect(sanitizeCsv("\"a\"x,=2").neutralized).toBe(1);
  });
  it("separadores y escapado: ; y tabulador, comillas dobles escapadas, saltos dentro de comillas, CRLF y LF", () => {
    expect(sanitizeCsv("a;=1\tb;@x\n\"q\"\"=\";+z").text).toBe("a;'=1\tb;'@x\n\"q\"\"=\";'+z");
    expect(sanitizeCsv("\"=a\"\"b\"").text).toBe("\"'=a\"\"b\"");
    expect(sanitizeCsv("x,\"l1\r\n=2\"\r\n=3\r\n").text).toBe("x,\"l1\r\n=2\"\r\n'=3\r\n");
  });
  it("los CSV válidos conservan su semántica: importes negativos, decimales, porcentajes, moneda, fechas y texto", () => {
    const valid = "fecha,concepto,importe,iva,saldo\r\n2026-01-02,Cuota,-12.50,21%,-1.234,56\r\n02/01/2026,Abono,-0,5,+3,1e3\r\n-,sin dato,-12,50 €,€ -3,-$4.5\r\n";
    const r = sanitizeCsv(valid);
    expect(r.ambiguous).toBe(0);
    // «-» suelto, que no es número, es lo único que se neutraliza
    expect(r.neutralized).toBe(1);
    expect(r.text).toBe(valid.replace("\r\n-,sin dato", "\r\n'-,sin dato"));
    for (const v of ["-12,50", "-1.234,56", "+3", "1e3", "-0,5", "12%", "-12,50 €", "-.5", "+0,25 EUR"]) expect(isFormulaLike(v), v).toBe(false);
    for (const v of ["-1+1", "=SUMA(A1)", "+cmd|x", "@SUM(1)", "-2+3", "-12,50 €+A1", "- cmd"]) expect(isFormulaLike(v), v).toBe(true);
  });
  it("codificaciones: Windows-1252 conserva cada byte, UTF-16 (con y sin BOM) se sanea y UTF-8 con BOM se respeta", () => {
    const w = Buffer.from("nombre;importe\r\nJosé Peña;-12,50\r\n=1+1;ñ\r\n", "latin1");
    const rw = sanitizeCsvBuffer(w);
    expect(rw.encoding).toBe("latin1");
    expect(rw.data.toString("latin1")).toBe("nombre;importe\r\nJosé Peña;-12,50\r\n'=1+1;ñ\r\n");
    expect(rw.data.includes(0xe9)).toBe(true); // «é» sigue siendo un byte 0xE9, no U+FFFD
    const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a,b\r\n=1+1,2", "utf16le")]);
    const r16 = sanitizeCsvBuffer(u16);
    expect(r16.encoding).toBe("utf16le");
    expect(Buffer.from(r16.data.subarray(2)).toString("utf16le")).toBe("a,b\r\n'=1+1,2");
    expect(r16.data[0]).toBe(0xff);
    const u16nb = sanitizeCsvBuffer(Buffer.from("a,b\r\n=1+1,2", "utf16le"));
    expect(u16nb.encoding).toBe("utf16le");
    expect(u16nb.data.toString("utf16le")).toBe("a,b\r\n'=1+1,2");
    const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("=2,x", "utf16le").swap16()]);
    const rbe = sanitizeCsvBuffer(be);
    expect(rbe.encoding).toBe("utf16be");
    expect(Buffer.from(rbe.data.subarray(2)).swap16().toString("utf16le")).toBe("'=2,x");
    const u8 = sanitizeCsvBuffer(Buffer.from("\uFEFF=1,ñ", "utf8"));
    expect(u8.encoding).toBe("utf8");
    expect([...u8.data.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // el BOM se conserva byte a byte
    expect(u8.data.subarray(3).toString("utf8")).toBe("'=1,ñ");
  });
  it("la descarga por defecto solo se anuncia como segura si no hay nada ambiguo; el original exige petición expresa y se registra", () => {
    const mk = () => { const h: Record<string, string> = {}; let body: Buffer | null = null; const res: any = { setHeader: (k: string, v: string) => { h[k] = v; }, end: (b: Buffer) => { body = b; } }; return { res, h, get body() { return body; } }; };
    const a = (name: string, text: string) => ({ fileName: name, mime: "text/plain", data: Buffer.from(text, "utf8") });
    const ok = mk(); sendAttachment(ok.res, a("datos.csv", "a,b\r\n=1,2"));
    expect(ok.h["X-Attachment-Variant"]).toBe("safe");
    expect(ok.h["Content-Disposition"]).toContain("versi");
    expect(ok.h["X-Csv-Ambiguous"]).toBe("0");
    expect(ok.body!.toString()).toBe("a,b\r\n'=1,2");
    const amb = mk(); sendAttachment(amb.res, a("datos.csv", "a, \"=1+1\"\r\n"));
    expect(amb.h["X-Attachment-Variant"]).toBe("review");
    expect(amb.h["X-Csv-Ambiguous"]).toBe("1");
    expect(decodeURIComponent(amb.h["Content-Disposition"].split("filename*=UTF-8''")[1])).toContain("revisar antes de abrir");
    expect(decodeURIComponent(amb.h["Content-Disposition"].split("filename*=UTF-8''")[1])).not.toContain("versión segura");
    expect(amb.body!.toString()).toContain("'=1+1");
    let logged = 0;
    for (const variant of [undefined, "ORIGINAL", "original ", 1, "1"]) { const m = mk(); sendAttachment(m.res, a("datos.csv", "=1"), { variant, onOriginalCsv: () => logged++ }); expect(m.h["X-Attachment-Variant"], String(variant)).not.toBe("original"); }
    expect(logged).toBe(0);
    const orig = mk(); sendAttachment(orig.res, a("datos.csv", "=1"), { variant: "original", onOriginalCsv: () => logged++ });
    expect(logged).toBe(1);
    expect(orig.h["X-Attachment-Variant"]).toBe("original");
    expect(orig.body!.toString()).toBe("=1");
    const txt = mk(); sendAttachment(txt.res, { fileName: "nota.pdf", mime: "application/pdf", data: Buffer.from("%PDF=1") });
    expect(txt.h["X-Attachment-Variant"]).toBeUndefined();
  });
});
