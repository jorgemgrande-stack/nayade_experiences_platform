/**
 * Elephant Knowledge con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): dos empresas nuevas desde la
 * baseline y las migraciones de empresa (incluidas la 0111 y la 0112). Gestión solo para administradores, ciclo
 * borrador → clasificado → publicado, nada sin clasificar sale a un canal externo, aislamiento entre empresas y
 * previsualización de la web publicada (solo lectura). Sin modelo, sin red, datos sintéticos.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { startEssentialApp, data, errCode, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Elephant Knowledge · aplicación real, dos empresas", () => {
  let ess: EssentialApp;
  let adA: string;
  let agA: string;
  let adB: string;
  const m = (co: Co, proc: string, input: unknown, cookie: string) => ess.m(co, `knowledge.${proc}`, input, cookie);
  const q = (co: Co, proc: string, input: unknown, cookie: string) => ess.q(co, `knowledge.${proc}`, input, cookie);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => {
    const r = await p;
    if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`);
    return data(r);
  };

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "knowledge");
    // Knowledge va incluido con las funciones de IA: estas empresas de prueba las tienen contratadas
    for (const co of ["a", "b"] as const) for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
    adA = await ess.login("a", "admin");
    agA = await ess.login("a", "agente");
    adB = await ess.login("b", "admin");
  }, 240_000);

  it("sin ningún módulo de IA la API se cierra; al volver a contratar se recupera", async () => {
    for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability("a", cap, "cancelled");
    expect((await q("a", "summary", undefined, adA)).status).toBe(403);
    expect((await q("b", "summary", undefined, adB)).status).toBe(200);
    for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability("a", cap, "active");
    expect((await q("a", "summary", undefined, adA)).status).toBe(200);
  });

  it("solo gestionan los administradores de la empresa", async () => {
    const r = await q("a", "summary", undefined, agA);
    expect(r.status).not.toBe(200);
    expect(["FORBIDDEN", "UNAUTHORIZED"]).toContain(errCode(r));
  });

  it("una empresa nueva responde con las tablas ya instaladas (0111) y sin datos", async () => {
    const s = await ok(q("a", "summary", undefined, adA));
    expect(s).toBeTruthy();
    const list = await ok(q("b", "list", {}, adB));
    expect(Array.isArray(list)).toBe(true);
  });

  it("ciclo completo: nace sin clasificar, no sale a canales externos hasta clasificar y publicar; la otra empresa no lo ve", async () => {
    const created = await ok(m("a", "create", { kind: "faq", title: "¿Admitís mascotas?", question: "¿Admitís mascotas?", answer: "Sí, perros pequeños con reserva previa MASCOTAS-OK-31." }, adA));
    const id = created.id as number;
    expect(id).toBeGreaterThan(0);

    // Borrador sin clasificar: ni el simulador de WhatsApp lo recupera.
    const before = await ok(q("a", "simulate", { query: "mascotas perros", channel: "whatsapp" }, adA));
    expect(JSON.stringify(before.hits)).not.toContain("MASCOTAS-OK-31");

    // Publicar sin nivel está prohibido.
    const bad = await m("a", "setStatus", { id, status: "published" }, adA);
    expect(bad.status).not.toBe(200);

    await ok(m("a", "classify", { id, level: "commercial", channels: ["whatsapp"] }, adA));
    await ok(m("a", "setStatus", { id, status: "published" }, adA));

    const after = await ok(q("a", "simulate", { query: "mascotas perros", channel: "whatsapp" }, adA));
    expect(after.hits.map((h: any) => h.title)).toContain("¿Admitís mascotas?");

    // Otra empresa: ni lista ni recupera.
    const listB = await ok(q("b", "list", {}, adB));
    expect(JSON.stringify(listB)).not.toContain("MASCOTAS-OK-31");
    const simB = await ok(q("b", "simulate", { query: "mascotas perros", channel: "whatsapp" }, adB));
    expect(simB.hits.length).toBe(0);

    // Versionado
    const versions = await ok(q("a", "versions", { id }, adA));
    expect(Array.isArray(versions)).toBe(true);
    expect(versions.length).toBeGreaterThan(0);
  });

  it("lo interno nunca se recupera para un canal externo, aunque esté publicado", async () => {
    const c = await ok(m("a", "create", { kind: "info", title: "Margen comercial", content: "El margen es del 40 % MARGEN-SECRETO-77." }, adA));
    await ok(m("a", "classify", { id: c.id, level: "internal", channels: [] }, adA));
    await ok(m("a", "setStatus", { id: c.id, status: "published" }, adA));
    const r = await ok(q("a", "simulate", { query: "margen comercial", channel: "whatsapp" }, adA));
    expect(JSON.stringify(r)).not.toContain("MARGEN-SECRETO-77");
  });

  it("las fuentes nacen desactivadas y la previsualización de la web no escribe nada", async () => {
    const sources = await ok(q("a", "sources", undefined, adA));
    expect(sources.map((s: any) => s.source)).toEqual(expect.arrayContaining(["studio", "catalog"]));
    for (const s of sources) expect(s.enabled).toBe(false);
    // Sin activar la fuente, aplicar no escribe nada
    const blocked = await ok(m("a", "syncStudio", undefined, adA));
    expect(blocked.applied).toBe(false);
    expect(blocked.blocked).toBe("source_disabled");
    // Activada la fuente, aplicar funciona y anota la sincronización (la web de una empresa nueva está vacía)
    await ok(m("a", "setSource", { source: "studio", enabled: true }, adA));
    const applied = await ok(m("a", "syncStudio", undefined, adA));
    expect(applied.applied).toBe(true);
    const after2 = await ok(q("a", "sources", undefined, adA));
    expect(after2.find((s: any) => s.source === "studio").lastStatus).toBe("ok");
    await ok(m("a", "setSource", { source: "studio", enabled: false }, adA));
    const before = await ok(q("a", "list", {}, adA));
    const prev = await ok(m("a", "previewStudio", undefined, adA));
    expect(prev.counts).toBeTruthy();
    const after = await ok(q("a", "list", {}, adA));
    expect(after.length).toBe(before.length);
  });
});
