/**
 * Escrituras de conocimiento atómicas sobre MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): ediciones simultáneas de la MISMA
 * entrada (edición manual + sincronización) deben serializarse: versiones consecutivas, una copia de versión por cada versión,
 * sin choque con uq_knowledge_version. Datos sintéticos.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Elephant Knowledge · escrituras atómicas sobre MySQL", () => {
  let ess: EssentialApp;
  let ad: string;
  const m = (proc: string, input?: unknown) => ess.m("a" as Co, `knowledge.${proc}`, input, ad);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => { const r = await p; if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`); return data(r); };
  const sql = (s: string, p: unknown[] = []) => ess.sql("a" as Co, s, p);

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "knowledge-tx");
    // Knowledge va incluido con las funciones de IA: estas empresas de prueba las tienen contratadas
    for (const co of ["a", "b"] as const) for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
    ad = await ess.login("a", "admin");
  }, 300_000);

  it("la creación deja entrada y versión 1 juntas", async () => {
    const c = await ok(m("create", { kind: "faq", title: "Horario", question: "¿Horario?", answer: "SYNTH-TX-0" }));
    const v = await sql("SELECT version FROM knowledge_versions WHERE entry_id = ?", [c.id]);
    expect(v.map((r: any) => Number(r.version))).toEqual([1]);
  });

  it("ediciones simultáneas de la misma entrada: versiones consecutivas, sin huecos ni choques", async () => {
    const c = await ok(m("create", { kind: "faq", title: "Parking", question: "¿Parking?", answer: "SYNTH-TX-A" }));
    const N = 8;
    const res = await Promise.all(Array.from({ length: N }, (_, k) =>
      m("update", { id: c.id, kind: "faq", title: "Parking", question: "¿Parking?", answer: `SYNTH-TX-${k}` })));
    for (const r of res) expect(r.status).toBe(200);
    const [e] = await sql("SELECT version FROM knowledge_entries WHERE id = ?", [c.id]);
    expect(Number(e.version)).toBe(N + 1);
    const vers = (await sql("SELECT version FROM knowledge_versions WHERE entry_id = ? ORDER BY version", [c.id])).map((r: any) => Number(r.version));
    expect(vers).toEqual(Array.from({ length: N + 1 }, (_, k) => k + 1));
  });
});
