/**
 * «Mejoras sugeridas» y simulador con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): dos empresas nuevas.
 * Comprueba: sin la actualización de tablas la API responde con incidencia de preparación (no se simula nada); aislamiento entre
 * empresas; solo administradores; los datos personales se redactan ANTES de persistir; aprobar crea una entrada
 * pending_review sin clasificar que ningún canal recupera, no modifica las existentes y queda auditado; no se aprueba dos veces.
 * La actualización de las tablas viaja como SQL pendiente de numerar (no está en db/migrations): se aplica aquí en la BD de prueba.
 * Sin modelo, sin red, datos sintéticos.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeAll } from "vitest";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const SQL = readFileSync(path.resolve(__dirname, "../db/migrations/0118_knowledge_suggestions.sql"), "utf8");
const DOWN = readFileSync(path.resolve(__dirname, "../db/migrations/0118_knowledge_suggestions.down.sql"), "utf8");
const statements = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").split(";").map((x) => x.trim()).filter(Boolean);

describe.skipIf(!URL_)("Mejoras sugeridas y simulador · aplicación real, dos empresas", () => {
  let ess: EssentialApp;
  let adA: string; let agA: string; let adB: string;
  const m = (proc: string, input: unknown, cookie: string, co: "a" | "b" = "a") => ess.m(co, `knowledge.${proc}`, input, cookie);
  const q = (proc: string, input: unknown, cookie: string, co: "a" | "b" = "a") => ess.q(co, `knowledge.${proc}`, input, cookie);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => { const r = await p; if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`); return data(r); };

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "mejoras");
    // Knowledge va incluido con las funciones de IA: estas empresas de prueba las tienen contratadas
    for (const co of ["a", "b"] as const) for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
    adA = await ess.login("a", "admin"); agA = await ess.login("a", "agente"); adB = await ess.login("b", "admin");
  }, 900_000);

  it("sin las tablas: incidencia de preparación explícita, nada simulado", async () => {
    // La migración 0118 ya viene aplicada por el arranque del entorno: se revierte para simular una empresa sin actualizar.
    for (const s of statements(DOWN)) await ess.sql("a", s);
    const r = await q("improvements.list", {}, adA);
    expect(r.status).not.toBe(200);
    expect(errCode(r)).toBe("PRECONDITION_FAILED");
    expect(r.status).toBe(412);
    expect(r.json?.error?.json?.message).toBe("Las mejoras sugeridas todavía no están preparadas en esta empresa. Contacta con el soporte de Big Elephant.");
    // El mensaje llega al panel: no puede filtrar nombres de tablas ni de migraciones.
    expect(r.text).not.toMatch(/knowledge_suggestion|migraci|0118/i);
  });

  it("la actualización es aditiva y reversible (up, down, up)", async () => {
    for (const co of ["a", "b"] as const) {
      for (const s of statements(SQL)) await ess.sql(co, s);
      for (const s of statements(DOWN)) await ess.sql(co, s);
      for (const s of statements(SQL)) await ess.sql(co, s);
      const t = await ess.sql(co, "SHOW TABLES LIKE 'knowledge_suggestion%'");
      expect(t.length).toBe(3);
    }
  });

  it("solo administradores", async () => {
    const r = await q("improvements.list", {}, agA);
    expect(r.status).not.toBe(200);
    expect(["FORBIDDEN", "UNAUTHORIZED"]).toContain(errCode(r));
    const w = await m("improvements.propose", { title: "x" }, agA);
    expect(w.status).not.toBe(200);
  });

  it("datos personales: se redactan antes de persistir (verificado en la tabla)", async () => {
    const r = await ok(m("improvements.propose", { title: "Cliente Ana pide factura", question: "Escribid a ana.lopez@correo.com", detail: "Teléfono +34 600 123 456, vive en calle Mayor 12" }, adA));
    expect(r.redacted).toBe(true);
    const rows = await ess.sql("a", "SELECT * FROM knowledge_suggestions WHERE id = ?", [r.id]);
    expect(JSON.stringify(rows)).not.toMatch(/ana\.lopez|600 123|Mayor 12/);
    expect(rows[0].state).toBe("pending_review");
  });

  it("aislamiento entre empresas y aprobar no publica ni clasifica", async () => {
    const p = await ok(m("improvements.propose", { title: "Falta el aparcamiento APARCA-ZZ", question: "¿Hay aparcamiento APARCA-ZZ?" }, adA));
    // La otra empresa no la ve ni puede actuar sobre ella.
    const listB = await ok(q("improvements.list", {}, adB, "b"));
    expect(JSON.stringify(listB)).not.toContain("APARCA-ZZ");
    const cross = await m("improvements.approve", { id: p.id, question: "¿Hay aparcamiento?", answer: "Sí." }, adB, "b");
    expect(cross.status).not.toBe(200);
    expect(["NOT_FOUND", "BAD_REQUEST"]).toContain(errCode(cross));
    expect((await ess.sql("a", "SELECT state FROM knowledge_suggestions WHERE id = ?", [p.id]))[0].state).toBe("pending_review");

    // Datos personales en la respuesta: se rechaza y sigue pendiente.
    const bad = await m("improvements.approve", { id: p.id, question: "¿Hay aparcamiento APARCA-ZZ?", answer: "Llama al 600 123 456" }, adA);
    expect(bad.status).not.toBe(200);

    const before = (await ok(q("list", {}, adA))).length;
    const a = await ok(m("improvements.approve", { id: p.id, question: "¿Hay aparcamiento APARCA-ZZ?", answer: "Sí, gratuito, APARCA-ZZ-OK." }, adA));
    expect(a.status).toBe("pending_review");
    const entries = await ess.sql("a", "SELECT status, level, channels, source, origin FROM knowledge_entries WHERE id = ?", [a.entryId]);
    expect(entries[0]).toMatchObject({ status: "pending_review", level: null, source: "learning" });
    expect((await ok(q("list", {}, adA))).length).toBe(before + 1);

    // Ningún canal (público ni interno) lo recupera: sigue pendiente y sin clasificar.
    for (const channel of ["whatsapp", "voice", "web_chat", "copilot"]) {
      const sim = await ok(q("simulate", { query: "aparcamiento APARCA-ZZ", channel }, adA));
      expect(JSON.stringify(sim.hits)).not.toContain("APARCA-ZZ-OK");
    }
    // La otra empresa no tiene ninguna entrada.
    expect(JSON.stringify(await ok(q("list", {}, adB, "b")))).not.toContain("APARCA-ZZ");

    // Segunda aprobación y descarte posterior: rechazados.
    expect((await m("improvements.approve", { id: p.id, question: "¿Q?", answer: "A" }, adA)).status).not.toBe(200);
    expect((await m("improvements.dismiss", { id: p.id }, adA)).status).not.toBe(200);
    expect((await ess.sql("a", "SELECT COUNT(*) AS n FROM knowledge_entries WHERE source = 'learning'"))[0].n).toBe(1);

    // Auditoría.
    const audit = await ok(q("improvements.audit", { id: p.id }, adA));
    expect(audit.map((x: any) => x.action)).toEqual(["created", "approved"]);
    expect(typeof audit[1].actor).toBe("number");
  });

  it("descartar no crea entradas; análisis del propio conocimiento idempotente", async () => {
    const p = await ok(m("improvements.propose", { title: "Tema a descartar" }, adA));
    await ok(m("improvements.dismiss", { id: p.id }, adA));
    expect((await ess.sql("a", "SELECT state FROM knowledge_suggestions WHERE id = ?", [p.id]))[0].state).toBe("dismissed");
    const a1 = await ok(m("improvements.analyze", undefined, adA));
    expect(a1.created).toBeGreaterThan(0);
    expect((await ok(m("improvements.analyze", undefined, adA))).created).toBe(0);
    const st = await ok(q("improvements.status", undefined, adA));
    expect(st).toEqual({ signalsFlag: false, signalsReader: false });
    expect((await ok(m("improvements.refreshFromSignals", undefined, adA))).status).toBe("disabled");
  });

  it("simulador por canal: política y estado de conexión reales", async () => {
    const c = await ok(m("create", { kind: "faq", title: "Tarifa interna", question: "¿Tarifa interna?", answer: "Descuento TARIFA-INT-5." }, adA));
    await ok(m("classify", { id: c.id, level: "internal", channels: [] }, adA));
    await ok(m("setStatus", { id: c.id, status: "published" }, adA));
    const wa = await ok(q("simulate", { query: "tarifa interna", channel: "whatsapp" }, adA));
    expect(JSON.stringify(wa.hits)).not.toContain("TARIFA-INT-5");
    expect(wa.policy.external).toBe(true);
    expect(wa.integration).toBe("flag_off");
    const web = await ok(q("simulate", { query: "tarifa interna", channel: "web_chat" }, adA));
    expect(web.integration).toBe("flag_off"); // el chat web lo sirve Reception AI: sigue su bandera (apagada por defecto)
    const cp = await ok(q("simulate", { query: "tarifa interna", channel: "copilot" }, adA));
    expect(JSON.stringify(cp.hits)).toContain("TARIFA-INT-5");
    expect(cp.policy.levels).toContain("internal");
  });
});
