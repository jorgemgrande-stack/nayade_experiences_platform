import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSemanticAudit, readSemanticSetting, writeSemanticSetting } from "./setting";

let row: { is_enabled: number; last_summary: string } | null = null;
vi.mock("../../_core/dbRegistry", () => ({
  getTenantDatabase: async () => ({
    execute: async (q: any) => {
      // Las cadenas del SQL vienen en trozos; el resto son los parámetros
      const chunks: any[] = q.queryChunks;
      const text = chunks.map((c) => (Array.isArray(c?.value) ? c.value.join("") : "")).join("");
      if (text.trim().startsWith("SELECT")) return [row ? [row] : []];
      const params = chunks.filter((c) => !Array.isArray(c?.value));
      row = { is_enabled: params[1], last_summary: params[3] };
      return [{}];
    },
  }),
}));

describe("ajuste de la búsqueda por significado", () => {
  beforeEach(() => { row = null; });

  it("sin fila está apagada y sin historial", async () => {
    expect([await readSemanticSetting(), await readSemanticAudit()]).toEqual([false, []]);
  });

  it("anota quién, cuándo y el valor anterior y nuevo, y conserva los 20 últimos", async () => {
    await writeSemanticSetting(true, 7, new Date(0));
    await writeSemanticSetting(false, 9, new Date(1000));
    expect(await readSemanticSetting()).toBe(false);
    expect(await readSemanticAudit()).toEqual([
      { at: new Date(0).toISOString(), by: 7, from: false, to: true },
      { at: new Date(1000).toISOString(), by: 9, from: true, to: false },
    ]);
    for (let i = 0; i < 25; i++) await writeSemanticSetting(i % 2 === 0, i);
    const audit = await readSemanticAudit();
    expect([audit.length, audit[19].by]).toEqual([20, 24]);
  });
});
