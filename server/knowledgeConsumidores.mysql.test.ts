/**
 * Elephant Knowledge · consumidores sobre MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): dos empresas, tres canales
 * (público/WhatsApp, Reception por voz, interno/Copilot), los cuatro niveles y las banderas por empresa y consumidor
 * (guardadas en la BD de cada empresa, auditadas, apagadas por defecto). Sin modelo, sin red, datos sintéticos.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Elephant Knowledge · consumidores, dos empresas y tres canales", () => {
  let ess: EssentialApp;
  let adA: string;
  let adB: string;
  const m = (co: Co, proc: string, input: unknown, cookie: string) => ess.m(co, `knowledge.${proc}`, input, cookie);
  const q = (co: Co, proc: string, input: unknown, cookie: string) => ess.q(co, `knowledge.${proc}`, input, cookie);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => {
    const r = await p;
    if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`);
    return data(r);
  };
  const TOK = (co: string, level: string) => `NIVEL-${level.toUpperCase()}-${co.toUpperCase()}-Q9`;

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "knowconsum");
    // Knowledge va incluido con las funciones de IA: estas empresas de prueba las tienen contratadas
    for (const co of ["a", "b"] as const) for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
    adA = await ess.login("a", "admin");
    adB = await ess.login("b", "admin");
    for (const [co, cookie] of [["a", adA], ["b", adB]] as const) {
      for (const level of ["public", "commercial", "internal", "restricted"] as const) {
        const c = await ok(m(co, "create", { kind: "faq", title: `Consulta de ${level}`, question: `Consulta de ${level}`, answer: TOK(co, level) }, cookie));
        await ok(m(co, "classify", { id: c.id, level, channels: level === "commercial" ? ["voice"] : ["whatsapp", "voice", "web_chat"] }, cookie));
        await ok(m(co, "setStatus", { id: c.id, status: "published" }, cookie));
      }
    }
  }, 300_000);

  it("todos los asistentes nacen apagados en cada empresa y solo el administrador los ve", async () => {
    for (const [co, cookie] of [["a", adA], ["b", adB]] as const) {
      const list = await ok(q(co, "consumers", undefined, cookie));
      expect(list.map((x: any) => x.consumer)).toEqual(["whatsapp", "reception", "elea", "copilot", "voice_tool"]);
      for (const v of list) expect(v).toMatchObject({ enabled: false, effective: false });
    }
    const agent = await ess.login("a", "agente");
    expect((await q("a", "consumers", undefined, agent)).status).not.toBe(200);
  });

  it("cambiar un ajuste en la empresa A no toca a la B, queda auditado y es reversible", async () => {
    // Copilot no consulta el conocimiento todavía: no se puede encender
    expect((await m("a", "setConsumer", { consumer: "copilot", enabled: true }, adA)).status).toBe(412);
    const on = await ok(m("a", "setConsumer", { consumer: "reception", enabled: true }, adA));
    expect(on).toMatchObject({ consumer: "reception", enabled: true, effective: true, connected: true });
    expect(on.audit.at(-1)).toMatchObject({ from: false, to: true });
    const a = await ok(q("a", "consumers", undefined, adA));
    expect(a.find((x: any) => x.consumer === "reception").enabled).toBe(true);
    expect(a.filter((x: any) => x.enabled).length).toBe(1);
    const b = await ok(q("b", "consumers", undefined, adB));
    expect(b.every((x: any) => x.enabled === false)).toBe(true);
    const off = await ok(m("a", "setConsumer", { consumer: "reception", enabled: false }, adA));
    expect(off.enabled).toBe(false);
    expect(off.audit.length).toBe(2);
  });

  it("las filas de ajuste no son fuentes: no se listan ni se pueden crear con setSource", async () => {
    await ok(m("a", "setConsumer", { consumer: "elea", enabled: true }, adA));
    const sources = await ok(q("a", "sources", undefined, adA));
    expect(JSON.stringify(sources)).not.toContain("consumer:");
    expect((await m("a", "setSource", { source: "consumer:whatsapp", enabled: true }, adA)).status).not.toBe(200);
    const list = await ok(q("a", "consumers", undefined, adA));
    expect(list.find((x: any) => x.consumer === "whatsapp").enabled).toBe(false);
    await ok(m("a", "setConsumer", { consumer: "elea", enabled: false }, adA));
  });

  it("tres canales x cuatro niveles x dos empresas: nunca interno/restringido fuera, nunca el contenido de la otra empresa", async () => {
    const sim = async (co: Co, cookie: string, channel: "whatsapp" | "voice" | "web_chat" | "copilot") =>
      JSON.stringify(await ok(q(co, "simulate", { query: "consulta de nivel", channel }, cookie)));
    for (const [co, cookie, other] of [["a", adA, "b"], ["b", adB, "a"]] as const) {
      for (const channel of ["whatsapp", "voice", "web_chat"] as const) {
        const r = await sim(co, cookie, channel);
        expect(r).toContain(TOK(co, "public"));
        expect(r).not.toContain(TOK(co, "internal"));
        expect(r).not.toContain(TOK(co, "restricted"));
        expect(r).not.toContain(`-${other.toUpperCase()}-Q9`);
      }
      // Reception (voz): lo comercial autorizado solo para voz sí; WhatsApp no
      expect(await sim(co, cookie, "voice")).toContain(TOK(co, "commercial"));
      expect(await sim(co, cookie, "whatsapp")).not.toContain(TOK(co, "commercial"));
      // Interno (copilot, rol administrador sin permiso de restringido): ve interno, jamás restringido ni lo ajeno
      const internal = await sim(co, cookie, "copilot");
      expect(internal).not.toContain(TOK(co, "restricted"));
      expect(internal).not.toContain(`-${other.toUpperCase()}-Q9`);
    }
  });
});
