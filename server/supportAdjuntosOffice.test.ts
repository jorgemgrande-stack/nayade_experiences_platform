/** DOCX y XLSX como adjuntos: se admiten los documentos normales y se rechazan macros, OLE, ActiveX, enlaces externos y zip bombs. */
import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { inspectOffice, DOCX_MIME, XLSX_MIME } from "./_core/support/officeFiles";
import { sniffMime, safeFileName } from "./_core/support/attachments";

const CT = (main: string, extra = "") => `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="${main}" ContentType="${"__T__"}"/>${extra}</Types>`;
const DOCX_T = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const XLSX_T = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const REL = (type: string, target: string, ext = false) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${ext ? ' TargetMode="External"' : ""}/></Relationships>`;

async function make(kind: "docx" | "xlsx", o: { type?: string; extra?: Record<string, string | Buffer>; rels?: string; ctExtra?: string; store?: boolean } = {}): Promise<Buffer> {
  const z = new JSZip();
  const main = kind === "docx" ? "/word/document.xml" : "/xl/workbook.xml";
  z.file("[Content_Types].xml", CT(main, o.ctExtra).replace("__T__", o.type ?? (kind === "docx" ? DOCX_T : XLSX_T)));
  z.file(kind === "docx" ? "word/document.xml" : "xl/workbook.xml", "<doc>Hola</doc>");
  z.file("_rels/.rels", o.rels ?? REL("officeDocument", main.slice(1)));
  for (const [k, v] of Object.entries(o.extra ?? {})) z.file(k, v);
  return z.generateAsync({ type: "nodebuffer", compression: o.store ? "STORE" : "DEFLATE" });
}

describe("documentos Office de Open XML", () => {
  it("un DOCX y un XLSX normales se reconocen por su contenido", async () => {
    expect(inspectOffice(await make("docx")).kind).toBe("docx");
    expect(inspectOffice(await make("xlsx")).kind).toBe("xlsx");
    expect(inspectOffice(await make("docx", { store: true })).kind).toBe("docx");
    expect(sniffMime(await make("docx"))).toBe(DOCX_MIME);
    expect(sniffMime(await make("xlsx"))).toBe(XLSX_MIME);
    // con hipervínculo externo (normal) y con impresora binaria (normal)
    expect(inspectOffice(await make("docx", { rels: REL("hyperlink", "https://example.com", true), extra: { "word/printerSettings/printerSettings1.bin": Buffer.alloc(40, 1) } })).kind).toBe("docx");
  });
  it("el nombre toma la extensión del tipo real", () => {
    expect(safeFileName("informe.exe", DOCX_MIME)).toBe("informe.docx");
    expect(safeFileName("cuentas.pdf", XLSX_MIME)).toBe("cuentas.xlsx");
  });
  it("macros: .docm/.xlsm, VBA, plantillas y hojas de macros se rechazan aunque se llamen .docx", async () => {
    expect(inspectOffice(await make("docx", { type: "application/vnd.ms-word.document.macroEnabled.main+xml" })).kind).toBeNull();
    expect(inspectOffice(await make("xlsx", { type: "application/vnd.ms-excel.sheet.macroEnabled.main+xml" })).kind).toBeNull();
    expect(inspectOffice(await make("docx", { extra: { "word/vbaProject.bin": Buffer.alloc(20, 7) } })).reason).toBe("parte_prohibida");
    expect(inspectOffice(await make("xlsx", { extra: { "xl/vbaProject.bin": Buffer.alloc(20, 7) } })).reason).toBe("parte_prohibida");
    expect(inspectOffice(await make("docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml" })).kind).toBeNull();
    expect(inspectOffice(await make("xlsx", { extra: { "xl/macrosheets/sheet1.xml": "<x/>" } })).reason).toBe("parte_prohibida");
  });
  it("OLE, ActiveX, personalización de la cinta y libros externos se rechazan", async () => {
    expect(inspectOffice(await make("docx", { extra: { "word/embeddings/oleObject1.bin": Buffer.alloc(20, 1) } })).reason).toBe("parte_prohibida");
    expect(inspectOffice(await make("docx", { extra: { "word/activeX/activeX1.xml": "<x/>" } })).reason).toBe("parte_prohibida");
    expect(inspectOffice(await make("docx", { extra: { "customUI/customUI.xml": "<x/>" } })).reason).toBe("parte_prohibida");
    expect(inspectOffice(await make("xlsx", { extra: { "xl/externalLinks/externalLink1.xml": "<x/>" } })).reason).toBe("parte_prohibida");
    expect(inspectOffice(await make("docx", { rels: REL("oleObject", "x.bin") })).reason).toBe("relacion_prohibida");
  });
  it("plantilla remota, imagen remota y recursos externos que no son hipervínculos se rechazan", async () => {
    expect(inspectOffice(await make("docx", { rels: REL("attachedTemplate", "https://evil.example/t.dotm", true) })).kind).toBeNull();
    expect(inspectOffice(await make("docx", { rels: REL("image", "https://evil.example/pixel.gif", true) })).reason).toBe("recurso_externo");
  });
  it("ZIP malformado o peligroso: nombres con ruta, duplicados, cifrado, tamaño falso, bomba y no-OOXML", async () => {
    expect(inspectOffice(await make("docx", { extra: { "../evil.txt": "x" } })).kind).toBeNull();
    expect(inspectOffice(await make("docx", { extra: { "/abs.txt": "x" } })).kind).toBeNull();
    // un ZIP cualquiera (sin [Content_Types].xml) no es Office
    const plain = await new JSZip().file("a.txt", "hola").generateAsync({ type: "nodebuffer" });
    expect(inspectOffice(plain).reason).toBe("sin_content_types");
    // tamaño declarado falso en el directorio central
    const ok = await make("docx", { store: true });
    const lie = Buffer.from(ok);
    for (let i = 0; i < lie.length - 4; i++) if (lie.readUInt32LE(i) === 0x02014b50) { lie.writeUInt32LE(lie.readUInt32LE(i + 24) + 5, i + 24); break; }
    expect(inspectOffice(lie).reason).toBe("entrada_corrupta");
    // bomba: 60 MB de ceros comprimidos
    const bomb = await make("docx", { extra: { "word/media/a.xml": Buffer.alloc(30 * 1024 * 1024), "word/media/b.xml": Buffer.alloc(30 * 1024 * 1024) } });
    expect(bomb.length).toBeLessThan(200_000);
    expect(inspectOffice(bomb).kind).toBeNull();
    // cifrado (bit 0 de las banderas)
    const enc = Buffer.from(ok);
    for (let i = 0; i < enc.length - 4; i++) if (enc.readUInt32LE(i) === 0x02014b50) { enc.writeUInt16LE(enc.readUInt16LE(i + 8) | 1, i + 8); break; }
    expect(inspectOffice(enc).reason).toBe("zip_cifrado");
    // basura
    expect(inspectOffice(Buffer.from("PK\x03\x04basura-que-no-es-zip-de-verdad-123456789")).kind).toBeNull();
    expect(inspectOffice(Buffer.alloc(10)).kind).toBeNull();
  }, 30_000); // la bomba se infla hasta el tope: con la máquina cargada supera los 5 s por defecto
  it("el .doc/.xls antiguo (OLE) y un PPTX no se admiten", async () => {
    expect(sniffMime(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600, 1)]))).toBeNull();
    const pptx = new JSZip();
    pptx.file("[Content_Types].xml", CT("/ppt/presentation.xml").replace("__T__", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"));
    pptx.file("ppt/presentation.xml", "<p/>");
    expect(sniffMime(await pptx.generateAsync({ type: "nodebuffer" }))).toBeNull();
  });
});
