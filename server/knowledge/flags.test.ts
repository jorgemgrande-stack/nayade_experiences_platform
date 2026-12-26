import { describe, expect, it } from "vitest";
import { ALL_KNOWLEDGE_FLAGS_OFF, KNOWLEDGE_CONSUMERS, effectiveFlags, emergencyOff, makeKnowledgeFlags, resolveFlags, type KnowledgeConsumer } from "./flags";

/** Dos «empresas» con su propia BD de ajustes; la operación en curso decide cuál se lee. */
function world(env: Record<string, string | undefined> = {}) {
  const dbs: Record<string, Partial<Record<KnowledgeConsumer, boolean>>> = { "empresa-a": {}, "empresa-b": {} };
  let current: string | null = "empresa-a";
  let fail = false;
  const calls: string[] = [];
  const flags = makeKnowledgeFlags({
    readSettings: async () => { calls.push(current!); if (fail) throw new Error("BD caída"); return dbs[current!]; },
    currentTenant: () => current,
    env: () => env,
  });
  return { dbs, flags, calls, as: (t: string | null) => { current = t; }, failing: (v: boolean) => { fail = v; } };
}

describe("banderas de Knowledge por empresa y consumidor", () => {
  it("por defecto todo apagado, para cualquier empresa", async () => {
    const w = world();
    expect(await w.flags("empresa-a")).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
    w.as("empresa-b");
    expect(await w.flags("empresa-b")).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
    expect(KNOWLEDGE_CONSUMERS).toEqual(["whatsapp", "reception", "elea", "copilot", "voice_tool"]);
  });

  it("el ajuste de la empresa enciende solo ese consumidor y solo en esa empresa (aislamiento)", async () => {
    const w = world();
    w.dbs["empresa-a"] = { reception: true, voice_tool: true };
    expect(await w.flags("empresa-a")).toEqual({ ...ALL_KNOWLEDGE_FLAGS_OFF, reception: true, voice_tool: true });
    w.as("empresa-b");
    expect(await w.flags("empresa-b")).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
  });

  it("no se puede preguntar por otra empresa distinta de la operación en curso: apagado y sin leer su BD", async () => {
    const w = world();
    w.dbs["empresa-b"] = { whatsapp: true };
    expect(await w.flags("empresa-b")).toEqual(ALL_KNOWLEDGE_FLAGS_OFF); // la operación es de empresa-a
    expect(w.calls).toEqual([]);
    w.as(null);
    expect(await w.flags("empresa-a")).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
    for (const bad of ["", "  ", "../x", "A;B", undefined as unknown as string, 5 as unknown as string]) expect(await w.flags(bad)).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
  });

  it("fail-closed: si falla la lectura todo queda apagado y nunca lanza", async () => {
    const w = world();
    w.dbs["empresa-a"] = { reception: true };
    w.failing(true);
    await expect(w.flags("empresa-a")).resolves.toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
    w.failing(false);
    expect((await w.flags("empresa-a")).reception).toBe(true);
  });

  it("interruptor de emergencia: off/0/false/no fuerza apagado aunque la empresa lo tenga activado", async () => {
    for (const v of ["off", "0", "false", "no", " OFF "]) {
      const w = world({ ES_KNOWLEDGE_RECEPTION: v });
      w.dbs["empresa-a"] = { reception: true, elea: true };
      expect(await w.flags("empresa-a")).toEqual({ ...ALL_KNOWLEDGE_FLAGS_OFF, elea: true });
    }
    expect(emergencyOff("copilot", { ES_KNOWLEDGE_COPILOT: "off" })).toBe(true);
    expect(emergencyOff("copilot", {})).toBe(false);
  });

  it("compatibilidad: los valores históricos on/1/true/lista YA NO encienden nada por sí solos", async () => {
    for (const v of ["on", "1", "true", "*", "empresa-a", "empresa-a,empresa-b"]) {
      const w = world(Object.fromEntries(KNOWLEDGE_CONSUMERS.map((c) => [`ES_KNOWLEDGE_${c.toUpperCase()}`, v])));
      expect(await w.flags("empresa-a")).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
    }
    // y «on» tampoco apaga lo que la empresa sí activó
    const w = world({ ES_KNOWLEDGE_ELEA: "on" });
    w.dbs["empresa-a"] = { elea: true };
    expect((await w.flags("empresa-a")).elea).toBe(true);
  });

  it("solo `=== true` cuenta como ajuste activado", () => {
    expect(effectiveFlags({ elea: 1 as unknown as boolean, copilot: "true" as unknown as boolean, whatsapp: true }, {})).toEqual({ ...ALL_KNOWLEDGE_FLAGS_OFF, whatsapp: true });
    expect(effectiveFlags(null, {})).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
  });

  it("resolveFlags acepta conjunto o función y degrada a apagado si la función falla o devuelve basura", async () => {
    expect((await resolveFlags({ ...ALL_KNOWLEDGE_FLAGS_OFF, elea: true })).elea).toBe(true);
    expect((await resolveFlags(async (t) => ({ ...ALL_KNOWLEDGE_FLAGS_OFF, copilot: t === "x" }), "x")).copilot).toBe(true);
    expect(await resolveFlags(() => { throw new Error("x"); })).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
    expect(await resolveFlags(undefined)).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
    expect(await resolveFlags((() => ({ elea: "yes" })) as never)).toEqual(ALL_KNOWLEDGE_FLAGS_OFF);
  });
});
