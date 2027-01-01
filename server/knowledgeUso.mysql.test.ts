/**
 * Uso del contenido sobre MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): antes de 0121 todo sigue igual y solo se guarda
 * información; después, entrenamiento y confidencial no salen por ningún canal, y una empresa no ve lo de otra. Datos sintéticos.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Elephant Knowledge · uso del contenido sobre MySQL", () => {
  let ess: EssentialApp;
  const ad: Record<string, string> = {};
  const m = (co: Co, proc: string, input?: unknown) => ess.m(co, `knowledge.${proc}`, input, ad[co]);
  const q = (co: Co, proc: string, input?: unknown) => ess.q(co, `knowledge.${proc}`, input, ad[co]);
  const ok = async (p: Promise<{ status: number; json: any; text: string }>) => { const r = await p; if (r.status !== 200) throw new Error(`${r.status}: ${r.text.slice(0, 400)}`); return data(r); };
  const secret = { kind: "info", title: "descuento margen", answer: "SYNTH-USO-SECRETO", usage: "confidential" };

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "knowledge-uso");
    for (const co of ["a", "b"] as const) {
      for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability(co, cap, "active");
      ad[co] = await ess.login(co, "admin");
      await ess.sql(co, "ALTER TABLE knowledge_entries DROP COLUMN usage_class").catch(() => undefined);
    }
  }, 300_000);

  it("sin la migración: lo de siempre funciona y lo confidencial se rechaza sin guardarse", async () => {
    await ok(m("a", "create", { kind: "info", title: "Horario", answer: "SYNTH-USO-HORARIO" }));
    expect((await m("a", "create", secret)).status).toBe(400);
    expect(await ok(q("a", "usageReady"))).toBe(false);
    const rows = await ess.sql("a" as Co, "SELECT COUNT(*) AS n FROM knowledge_entries WHERE answer = ?", [secret.answer]);
    expect(Number((rows as any)[0].n)).toBe(0);
  });

  it("con la migración: se guarda, no sale por ningún canal y la otra empresa no lo ve", async () => {
    const up = readFileSync("db/migrations/0121_knowledge_usage.sql", "utf8").replace(/^--.*$/gm, "").trim().replace(/;$/, "");
    for (const co of ["a", "b"] as const) await ess.sql(co, up);
    const c = await ok(m("a", "create", secret));
    await ok(m("a", "setStatus", { id: c.id, status: "published" }));
    const [row] = (await ess.sql("a" as Co, "SELECT usage_class, level, channels FROM knowledge_entries WHERE id = ?", [c.id])) as any[];
    expect([row.usage_class, row.level]).toEqual(["confidential", "restricted"]);
    for (const channel of ["whatsapp", "voice", "web_chat", "copilot"]) {
      const r = await ok(q("a", "simulate", { query: "descuento margen", channel }));
      expect(JSON.stringify(r.hits)).not.toContain(secret.answer);
    }
    expect(JSON.stringify(await ok(q("b", "list", {})))).not.toContain(secret.answer);
  });
});
