/**
 * Biblioteca documental de Elephant Knowledge con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): dos
 * empresas nuevas con la migración 0113. Sin antivirus el documento queda en pending_scan (no se extrae ni se publica);
 * con un escáner SIMULADO e inyectado recorre vista previa, aprobación, rechazo y revocación. Aislamiento entre empresas.
 * Sin red, datos sintéticos, almacenamiento en un directorio temporal.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEssentialApp, data, errCode, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const DOC1 = "POLITICA DE CANCELACION\nLas reservas se pueden cancelar hasta 48 horas antes sin coste. Codigo CANCELA-OK-58.\n\nHORARIO DE APERTURA\nAbrimos de lunes a viernes de nueve a diecisiete horas todo el ano.\n";
const DOC2 = "NORMAS DE LA CASA\nNo se admiten fumadores en las habitaciones ni en las zonas comunes interiores.\n";
const DOC3 = "OTRO DOCUMENTO\nContenido de prueba distinto que sera rechazado durante la revision humana de la empresa.\n";

describe.skipIf(!URL_)("Elephant Knowledge · biblioteca documental, dos empresas", () => {
  let ess: EssentialApp;
  let adA: string;
  let agA: string;
  let adB: string;
  let tmp: string;
  let setScanner: (s: any) => void;
  const m = (co: Co, proc: string, input: unknown, cookie: string) => ess.m(co, `knowledge.${proc}`, input, cookie);
  const q = (co: Co, proc: string, input: unknown, cookie: string) => ess.q(co, `knowledge.${proc}`, input, cookie);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => {
    const r = await p;
    if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`);
    return data(r);
  };
  const upload = (co: Co, name: string, content: string, cookie: string) => m(co, "documents.upload", { name, dataBase64: b64(content), mime: "text/plain" }, cookie);

  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kndocs-"));
    process.env.LOCAL_STORAGE_PATH = tmp;
    delete process.env.KNOWLEDGE_DOCUMENTS_SCAN;
    ess = await startEssentialApp(URL_!, "kndocs");
    // Knowledge va incluido con las funciones de IA: estas empresas de prueba las tienen contratadas
    for (const co of ["a", "b"] as const) for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
    ({ setDocumentScannerForTests: setScanner } = await import("./knowledge/documents/runtime"));
    setScanner(null);
    adA = await ess.login("a", "admin");
    agA = await ess.login("a", "agente");
    adB = await ess.login("b", "admin");
  }, 900_000);

  afterAll(async () => {
    setScanner?.(null);
    await ess?.close();
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("solo gestionan los administradores", async () => {
    const r = await q("a", "documents.list", undefined, agA);
    expect(r.status).not.toBe(200);
    expect(["FORBIDDEN", "UNAUTHORIZED"]).toContain(errCode(r));
  });

  it("sin antivirus el documento queda pendiente: sin extracción, sin vista previa y sin conocimiento derivado", async () => {
    const d = await ok(upload("a", "politica.txt", DOC1, adA));
    expect(d.state).toBe("pending_scan");
    expect(d.duplicate).toBe(false);
    expect(await ok(q("a", "documents.preview", { id: d.id }, adA))).toBeNull();
    const again = await ok(m("a", "documents.process", { id: d.id }, adA));
    expect(again.state).toBe("pending_scan");
    const list = await ok(q("a", "list", {}, adA));
    expect(JSON.stringify(list)).not.toContain("CANCELA-OK-58");
    const rows = await ess.sql("a", "SELECT state, sections FROM knowledge_documents WHERE id = ?", [d.id]);
    expect(rows[0].state).toBe("pending_scan");
    expect(Number(rows[0].sections)).toBe(0);
  });

  it("con escáner limpio: vista previa, aprobación con nivel explícito, publicación, aislamiento y revocación", async () => {
    setScanner({ scan: async () => ({ verdict: "clean" }) });
    const pend = (await ok(q("a", "documents.list", undefined, adA))).find((x: any) => x.name === "politica.txt");
    const doc = await ok(m("a", "documents.process", { id: pend.id }, adA));
    expect(doc.state).toBe("pending_review");
    expect(doc.sections).toBeGreaterThan(0);

    const prev = await ok(q("a", "documents.preview", { id: doc.id }, adA));
    expect(prev.sections.length).toBe(doc.sections);
    expect(JSON.stringify(prev)).toContain("CANCELA-OK-58");

    const before = await ok(q("a", "simulate", { query: "cancelar reservas", channel: "whatsapp" }, adA));
    expect(JSON.stringify(before.hits)).not.toContain("CANCELA-OK-58");

    const bad = await m("a", "documents.approve", { id: doc.id }, adA);
    expect(bad.status).not.toBe(200);

    const pub = await ok(m("a", "documents.approve", { id: doc.id, level: "commercial", channels: ["whatsapp"] }, adA));
    expect(pub.state).toBe("published");
    const after = await ok(q("a", "simulate", { query: "cancelar reservas", channel: "whatsapp" }, adA));
    expect(JSON.stringify(after.hits)).toContain("CANCELA-OK-58");

    expect(await ok(q("b", "documents.list", undefined, adB))).toEqual([]);
    const simB = await ok(q("b", "simulate", { query: "cancelar reservas", channel: "whatsapp" }, adB));
    expect(simB.hits.length).toBe(0);
    const inB = await ok(upload("b", "politica.txt", DOC1, adB));
    expect(inB.duplicate).toBe(false);
    expect((await ok(q("a", "documents.list", undefined, adA))).filter((x: any) => x.name === "politica.txt").length).toBe(1);

    const rev = await ok(m("a", "documents.revoke", { id: doc.id }, adA));
    expect(rev).toBeTruthy();
    const gone = await ok(q("a", "simulate", { query: "cancelar reservas", channel: "whatsapp" }, adA));
    expect(JSON.stringify(gone.hits)).not.toContain("CANCELA-OK-58");
    expect((await ok(q("a", "documents.list", undefined, adA))).some((x: any) => x.id === doc.id)).toBe(false);
    const left = await ess.sql("a", "SELECT COUNT(*) AS n FROM knowledge_document_sections WHERE document_id = ?", [doc.id]);
    expect(Number(left[0].n)).toBe(0);
  });

  it("versionado: la versión nueva aprobada reemplaza a la anterior (recuperable solo la nueva) y no cruza empresas", async () => {
    setScanner({ scan: async () => ({ verdict: "clean" }) });
    const v1 = await ok(upload("a", "tarifas.txt", "TARIFAS\nLa entrada general cuesta diez euros por persona. Codigo TARIFA-V1-11.\n", adA));
    await ok(m("a", "documents.approve", { id: v1.id, level: "commercial", channels: ["whatsapp"] }, adA));
    const v2 = await ok(upload("a", "tarifas.txt", "TARIFAS\nLa entrada general cuesta doce euros por persona. Codigo TARIFA-V2-22.\n", adA));
    expect(v2.version).toBe(2);
    await ok(m("a", "documents.approve", { id: v2.id, level: "commercial", channels: ["whatsapp"] }, adA));
    const sim = await ok(q("a", "simulate", { query: "entrada general persona", channel: "whatsapp" }, adA));
    expect(JSON.stringify(sim.hits)).toContain("TARIFA-V2-22");
    expect(JSON.stringify(sim.hits)).not.toContain("TARIFA-V1-11");
    const hist = await ok(q("a", "documents.versions", { id: v2.id }, adA));
    expect(hist.map((h: any) => h.superseded)).toEqual([false, true]);
    const rows = await ess.sql("a", "SELECT state, reason FROM knowledge_documents WHERE id = ?", [v1.id]);
    expect(rows[0].reason).toBe(`reemplazado_por:${v2.id}`);
    expect((await ok(q("b", "documents.list", undefined, adB))).some((x: any) => x.name === "tarifas.txt")).toBe(false);
    const cross = await q("b", "documents.versions", { id: v2.id }, adB);
    expect(cross.status).not.toBe(200);
  });

  it("rechazo en la revisión y archivo infectado → cuarentena", async () => {
    setScanner({ scan: async () => ({ verdict: "clean" }) });
    const d2 = await ok(upload("a", "normas.txt", DOC3, adA));
    expect(d2.state).toBe("pending_review");
    const rej = await ok(m("a", "documents.reject", { id: d2.id }, adA));
    expect(rej.state).toBe("quarantined");
    const entries = await ess.sql("a", "SELECT status FROM knowledge_entries WHERE source = ?", [`document:${d2.id}`]);
    for (const e of entries) expect(e.status).toBe("archived");

    setScanner({ scan: async () => ({ verdict: "infected", signature: "Prueba.Firma" }) });
    const d3 = await ok(upload("a", "malo.txt", DOC2, adA));
    expect(d3.state).toBe("quarantined");
    const none = await ess.sql("a", "SELECT COUNT(*) AS n FROM knowledge_entries WHERE source = ?", [`document:${d3.id}`]);
    expect(Number(none[0].n)).toBe(0);
  });
});
