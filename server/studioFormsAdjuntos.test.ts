/** Elephant Studio — campos de archivo del formulario a medida: validación, asociación a la oportunidad y aislamiento. */
import { describe, it, expect } from "vitest";
import { createBlock, newFormField, type BlockDataMap } from "../shared/pageBlocks";
import { attachmentName, splitAttachmentName, formatOfName } from "../shared/formFiles";
import { normalizeBlocks } from "./_core/pageBlocks";
import { evaluateFormSubmission, type FormAttachment } from "./_core/studioForms";
import { processStudioSubmission, type SubmitDeps } from "./_core/studioFormsSubmit";
import { policyOf } from "./_core/files/categories";

const PDF = Buffer.from("%PDF-1.4\n%ficticio\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const b64 = (b: Buffer) => b.toString("base64");

const fields = [
  newFormField("email", "Correo", { role: "email", required: "on" }),
  newFormField("file", "Factura de luz"),
  newFormField("file", "Factura de gas"),
];
const form = (f = fields): BlockDataMap["form"] => ({ ...createBlock("form").data, fields: f, consent: "off" });
const evaluate = (f: BlockDataMap["form"], files: Array<{ key: string; name: string; data: Buffer }>) =>
  evaluateFormSubmission(f, { values: { f0: "a@b.es" }, files, elapsedMs: 9000 }, { slug: "estudio" });

describe("campos de archivo · configuración", () => {
  it("cada campo guarda su ayuda, formatos y tamaño; los formatos desconocidos se descartan", () => {
    const [b] = normalizeBlocks([{ id: "f", type: "form", data: { fields: [{ kind: "file", label: "CV", help: "Tu currículum", accept: "exe,jpg,pdf", maxMb: "10" }, { kind: "file", label: "Otro", accept: "exe", maxMb: "999" }] } }]) as any;
    expect(b.data.fields[0]).toMatchObject({ kind: "file", help: "Tu currículum", accept: "pdf,jpg", maxMb: "10" });
    expect(b.data.fields[1]).toMatchObject({ accept: "pdf,jpg", maxMb: "5" });
  });

  it("los adjuntos son privados y solo del equipo con acceso al CRM", () => {
    expect(policyOf("form-attachment")).toMatchObject({ visibility: "private", permission: "crm.view" });
  });

  it("el nombre guardado conserva el campo y la extensión", () => {
    const stored = attachmentName("Factura de luz", "C:\\tmp\\" + "x".repeat(200) + ".pdf");
    expect(stored.length).toBeLessThanOrEqual(120);
    expect(splitAttachmentName(stored)).toEqual({ field: "Factura de luz", name: "x".repeat(60) + ".pdf" });
    expect(formatOfName("foto.JPEG", "pdf,jpg")?.value).toBe("jpg");
    expect(formatOfName("virus.exe", "pdf,jpg")).toBeUndefined();
  });
});

describe("campos de archivo · validación en servidor", () => {
  it("solo luz, solo gas y ambas: cada archivo queda con su campo", () => {
    for (const [keys, names] of [[["f1"], ["Factura de luz"]], [["f2"], ["Factura de gas"]], [["f1", "f2"], ["Factura de luz", "Factura de gas"]]] as const) {
      const r = evaluate(form(), keys.map((key) => ({ key, name: "factura.pdf", data: PDF })));
      expect(r.kind).toBe("ok");
      if (r.kind !== "ok") continue;
      expect(r.files.map((f) => splitAttachmentName(f.storedName).field)).toEqual(names);
      for (const n of names) expect(r.lead.message).toContain(`${n}: factura.pdf`);
    }
  });

  it("rechaza extensión no admitida, contenido que no corresponde, exceso de tamaño y obligatorio vacío", () => {
    const big = Buffer.concat([PDF, Buffer.alloc(3 * 1024 * 1024)]);
    const small = form([fields[0], newFormField("file", "CV", { maxMb: "2", required: "on" })]);
    for (const files of [[{ key: "f1", name: "cv.exe", data: PDF }], [{ key: "f1", name: "cv.pdf", data: Buffer.from("MZ no soy un pdf") }], [{ key: "f1", name: "cv.pdf", data: JPG }], [{ key: "f1", name: "cv.pdf", data: big }], []]) {
      const r = evaluate(small, files);
      expect(r.kind === "invalid" && Object.keys(r.errors)).toEqual(["f1"]);
    }
    expect(evaluate(small, [{ key: "f1", name: "cv.jpg", data: JPG }]).kind).toBe("ok");
  });

  it("un archivo para un campo que no es de archivo se ignora", () => {
    const r = evaluate(form(), [{ key: "f0", name: "x.pdf", data: PDF }, { key: "f9", name: "x.pdf", data: PDF }]);
    expect(r.kind === "ok" && r.files).toEqual([]);
  });
});

function tenant(id: string, over: Partial<SubmitDeps> = {}) {
  const stored = new Map<string, { file: FormAttachment; leadId: number | null }>();
  const leads: string[] = [];
  const deps: SubmitDeps = {
    tenantId: id,
    now: () => 1_800_000_000_000,
    allow: () => true,
    getForm: async (slug) => ({ slug, data: form() }),
    captchaConfig: async () => null,
    verifyCaptcha: async () => true,
    findRecent: async () => null,
    createLead: async (l) => leads.push(l.message),
    addLeadNote: async () => {},
    recordSubmission: async () => {},
    notifyOwner: async () => {},
    saveFiles: async (files) => files.map((file) => { const k = `${id}-${stored.size + 1}`; stored.set(k, { file, leadId: null }); return k; }),
    attachFiles: async (ids, leadId) => ids.forEach((k) => (stored.get(k)!.leadId = leadId)),
    discardFiles: async (ids) => ids.forEach((k) => stored.delete(k)),
    lock: (_k, fn) => fn(),
    ipSecret: "s",
    ...over,
  };
  return { deps, stored, leads };
}
const input = (files: Array<{ key: string; name: string; data: string }>) => ({ slug: "estudio", blockId: "b", values: { f0: "a@b.es" }, elapsedMs: 9000, files });
const invoice = [{ key: "f1", name: "luz.pdf", data: b64(PDF) }];

describe("campos de archivo · recorrido", () => {
  it("los archivos quedan unidos a la oportunidad creada, y solo en su empresa", async () => {
    const a = tenant("a");
    const b = tenant("b");
    await processStudioSubmission(input(invoice), "1.1.1.1", a.deps);
    expect([...a.stored.values()].map((s) => s.leadId)).toEqual([1]);
    expect(b.stored.size).toBe(0);
  });

  it("si el almacén falla no se crea la oportunidad; si falla la oportunidad no quedan archivos", async () => {
    const sin = tenant("a", { saveFiles: async () => { throw new Error("caído"); } });
    const r = await processStudioSubmission(input(invoice), "1.1.1.1", sin.deps);
    expect(r.ok === false && r.errors.files).toBeTruthy();
    expect(sin.leads).toHaveLength(0);
    const crm = tenant("a", { createLead: async () => { throw new Error("BD"); } });
    await expect(processStudioSubmission(input(invoice), "1.1.1.1", crm.deps)).rejects.toThrow("BD");
    expect(crm.stored.size).toBe(0);
  });

  it("un envío automático (campo trampa) no guarda nada", async () => {
    const t = tenant("a");
    await processStudioSubmission({ ...input(invoice), website: "spam" }, "1.1.1.1", t.deps);
    expect(t.stored.size).toBe(0);
  });
});
