/**
 * Elephant Knowledge · fuente «web_externa» con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): dos empresas
 * nuevas con las migraciones. Cliente HTTP y DNS SIMULADOS e inyectados (ninguna petición de red real, sin servidores externos).
 * Comprueba: bandera apagada = sin red, la fuente nace desactivada, lo importado nace pendiente y sin clasificar, solo
 * administradores y aislamiento total entre empresas (configuración, entradas, trazas y retirada).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startEssentialApp, data, errCode, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const HA = "empresa-a-laboratorio.es";
const HB = "empresa-b-laboratorio.es";
const LOREM = "Ofrecemos rutas guiadas por la costa con material incluido, seguro de actividad y guía local durante todo el recorrido.";
const html = (t: string, body: string) => `<!doctype html><html lang="es"><head><title>${t}</title></head><body><nav><a href="/">x</a></nav><main>${body}</main><footer>pie</footer></body></html>`;

describe.skipIf(!URL_)("Elephant Knowledge · web externa, dos empresas", () => {
  let ess: EssentialApp;
  let adA: string, agA: string, adB: string;
  let setDeps: (d: any) => void;
  const calls: string[] = [];
  let flag = false;
  let clock = Date.UTC(2026, 11, 26, 10, 0, 0);
  const site: Record<string, { status?: number; body?: string; type?: string }> = {
    [`https://${HA}/robots.txt`]: { type: "text/plain", body: "User-agent: *\nDisallow: /interno" },
    [`https://${HA}/`]: { body: html("Inicio A", `<p>${LOREM}</p><a href="/servicios">s</a><a href="/mi-cuenta">c</a>`) },
    [`https://${HA}/servicios`]: { body: html("Servicios A", `<p>${LOREM} Contacto: ana.garcia@correo-privado.com y 600 123 456 para reservar plaza.</p>`) },
    [`https://${HB}/robots.txt`]: { status: 404 },
    [`https://${HB}/`]: { body: html("Inicio B", `<p>Taller de cerámica con cursos mensuales para adultos y niños, grupos reducidos y materiales incluidos.</p>`) },
  };
  const http = {
    async get(req: any) {
      calls.push(req.url.href);
      const f = site[req.url.href];
      if (!f) return { status: 404, headers: { "content-type": "text/html" }, body: Buffer.from("no"), truncated: false };
      return { status: f.status ?? 200, headers: { "content-type": f.type ?? "text/html" }, body: Buffer.from(f.body ?? ""), truncated: false };
    },
  };
  const m = (co: Co, proc: string, input: unknown, cookie: string) => ess.m(co, `knowledge.${proc}`, input, cookie);
  const q = (co: Co, proc: string, input: unknown, cookie: string) => ess.q(co, `knowledge.${proc}`, input, cookie);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => {
    const r = await p;
    if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`);
    return data(r);
  };

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "knweb");
    // Knowledge va incluido con las funciones de IA: estas empresas de prueba las tienen contratadas
    for (const co of ["a", "b"] as const) for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
    ({ setWebExternaDepsForTests: setDeps } = await import("./knowledge/sources/webExterna/runtime"));
    setDeps({ http, resolve: async () => ["93.184.216.34"], enabled: () => flag, now: () => (clock += 60_000), sleep: async () => {}, delayMs: 0 });
    adA = await ess.login("a", "admin");
    agA = await ess.login("a", "agente");
    adB = await ess.login("b", "admin");
  }, 540_000);

  afterAll(async () => { setDeps?.(null); await ess?.close(); });

  it("solo gestionan los administradores", async () => {
    const r = await q("a", "webExterna.status", undefined, agA);
    expect(r.status).not.toBe(200);
    expect(["FORBIDDEN", "UNAUTHORIZED"]).toContain(errCode(r));
  });

  it("rechaza dominios peligrosos y exige confirmar la titularidad", async () => {
    for (const domain of ["127.0.0.1", "localhost", "169.254.169.254", "http://" + HA]) expect((await m("a", "webExterna.configure", { domain, confirmOwnership: true }, adA)).status, domain).not.toBe(200);
    expect((await m("a", "webExterna.configure", { domain: HA, confirmOwnership: false }, adA)).status).not.toBe(200);
    expect((await ok(q("a", "webExterna.status", undefined, adA))).config).toBeNull();
  });

  it("con la bandera apagada se guarda el dominio pero NO se hace ninguna petición; la fuente nace desactivada", async () => {
    const c = await ok(m("a", "webExterna.configure", { domain: HA, confirmOwnership: true, maxPages: 10, maxDepth: 2 }, adA));
    expect(c.domain).toBe(HA);
    const r = await m("a", "webExterna.preview", undefined, adA);
    expect(r.status).not.toBe(200);
    expect(calls).toHaveLength(0);
    const st = await ok(q("a", "webExterna.status", undefined, adA));
    expect(st).toMatchObject({ flagEnabled: false, sourceEnabled: false });
    const row = await ess.sql("a", "SELECT is_enabled FROM knowledge_sources WHERE source = 'web_externa'", []);
    expect(Number(row[0].is_enabled)).toBe(0);
  });

  it("empresa A: previsualiza sin escribir, importa lo elegido pendiente y sin clasificar, y la fuente desactivada bloquea", async () => {
    flag = true;
    const p = await ok(m("a", "webExterna.preview", undefined, adA));
    expect(p.pages.filter((x: any) => x.status === "ok").map((x: any) => x.url).sort()).toEqual([`https://${HA}/`, `https://${HA}/servicios`]);
    expect(p.pages.find((x: any) => x.url.endsWith("/mi-cuenta"))).toMatchObject({ reason: "private_area" });
    expect((await ok(q("a", "list", { source: "web_externa" }, adA))).length).toBe(0);

    const blocked = await ok(m("a", "webExterna.importPages", { urls: [`https://${HA}/servicios`] }, adA));
    expect(blocked).toMatchObject({ applied: false, blocked: "source_disabled" });

    await ok(m("a", "setSource", { source: "web_externa", enabled: true }, adA));
    const done = await ok(m("a", "webExterna.importPages", { urls: [`https://${HA}/servicios`] }, adA));
    expect(done).toMatchObject({ applied: true, counts: { create: 1 } });
    const rows = await ess.sql("a", "SELECT status, level, origin, source_ref, hash, content FROM knowledge_entries WHERE source = 'web_externa'", []);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending_review", level: null, origin: "imported", source_ref: `https://${HA}/servicios` });
    expect(rows[0].hash).toMatch(/\S/);
    expect(String(rows[0].content)).not.toMatch(/correo-privado|600 123/);
    // Sin clasificar: ningún asistente puede recuperarlo.
    const sim = await ok(q("a", "simulate", { query: "rutas guiadas costa", channel: "whatsapp" }, adA));
    expect(sim.hits.length).toBe(0);
  });

  it("detecta cambios por hash y retira lo que desaparece", async () => {
    site[`https://${HA}/servicios`] = { body: html("Servicios A", `<p>${LOREM} Ahora también ofrecemos rutas nocturnas con guía y frontal incluido.</p>`) };
    const r1 = await ok(m("a", "webExterna.resync", undefined, adA));
    expect(r1.counts.update).toBe(1);
    const ver = await ess.sql("a", "SELECT version, status FROM knowledge_entries WHERE source = 'web_externa'", []);
    expect(Number(ver[0].version)).toBe(2);
    site[`https://${HA}/servicios`] = { status: 404 };
    const r2 = await ok(m("a", "webExterna.resync", undefined, adA));
    expect(r2.counts.obsolete).toBe(1);
    const gone = await ess.sql("a", "SELECT status FROM knowledge_entries WHERE source = 'web_externa'", []);
    expect(gone[0].status).toBe("obsolete");
  });

  it("empresa B: no ve la configuración ni las entradas de A, y la suya no afecta a A", async () => {
    const stB = await ok(q("b", "webExterna.status", undefined, adB));
    expect(stB.config).toBeNull();
    expect(stB.imported + stB.obsolete).toBe(0);
    expect((await ok(q("b", "list", { source: "web_externa" }, adB))).length).toBe(0);
    await ok(m("b", "webExterna.configure", { domain: HB, confirmOwnership: true }, adB));
    await ok(m("b", "setSource", { source: "web_externa", enabled: true }, adB));
    // B no puede importar páginas del dominio de A.
    expect((await m("b", "webExterna.importPages", { urls: [`https://${HA}/`] }, adB)).status).not.toBe(200);
    const doneB = await ok(m("b", "webExterna.importPages", { urls: [`https://${HB}/`] }, adB));
    expect(doneB.counts.create).toBe(1);
    const aRows = await ess.sql("a", "SELECT source_ref FROM knowledge_entries WHERE source = 'web_externa'", []);
    expect(aRows.map((r: any) => r.source_ref)).toEqual([`https://${HA}/servicios`]);
    const bRows = await ess.sql("b", "SELECT source_ref FROM knowledge_entries WHERE source = 'web_externa'", []);
    expect(bRows.map((r: any) => r.source_ref)).toEqual([`https://${HB}/`]);
    const stA = await ok(q("a", "webExterna.status", undefined, adA));
    expect(stA.config.domain).toBe(HA);
    const sumA = await ess.sql("a", "SELECT last_summary FROM knowledge_sources WHERE source = 'web_externa'", []);
    expect(JSON.stringify(sumA[0].last_summary)).not.toContain(HB);
    // Retirar en B no toca A.
    await ok(m("b", "webExterna.retire", { urls: [`https://${HB}/`] }, adB));
    expect((await ess.sql("b", "SELECT status FROM knowledge_entries WHERE source = 'web_externa'", []))[0].status).toBe("obsolete");
    expect((await ess.sql("a", "SELECT status FROM knowledge_entries WHERE source = 'web_externa'", []))[0].status).toBe("obsolete");
    expect(calls.some((u) => u.includes("evil"))).toBe(false);
  });

  it("las lecturas respetan robots y no tocan rutas excluidas ni otros dominios", () => {
    expect(calls.some((u) => /interno|mi-cuenta/.test(u))).toBe(false);
    expect(calls.every((u) => u.startsWith(`https://${HA}/`) || u.startsWith(`https://${HB}/`))).toBe(true);
  });
});
