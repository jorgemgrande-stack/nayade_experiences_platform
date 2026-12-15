import { describe, expect, it, vi } from "vitest";
import { missingTables, watchLateMigrations } from "./lateMigrations";

function fakeDb(present: Set<string>) {
  return { query: async (sql: string) => { const t = /FROM (\w+)/.exec(sql)![1]; if (!present.has(t)) throw new Error("no existe"); return []; } };
}

describe("migraciones aplicadas tras el arranque", () => {
  it("lista solo las tablas que faltan", async () => {
    expect(await missingTables(fakeDb(new Set(["a"])), ["a", "b"])).toEqual(["b"]);
  });
  it("si no falta nada, no vigila ni dispara (producción migra antes de desplegar)", async () => {
    const onAppeared = vi.fn();
    const w = watchLateMigrations({ db: fakeDb(new Set()), missingAtStart: [], onAppeared });
    expect(await w.check()).toEqual([]);
    expect(onAppeared).not.toHaveBeenCalled();
    w.stop();
  });
  it("dispara una sola vez cuando aparece una tabla que faltaba", async () => {
    const present = new Set<string>();
    const onAppeared = vi.fn();
    const w = watchLateMigrations({ db: fakeDb(present), missingAtStart: ["tenant_license_class", "otra"], intervalMs: 3_600_000, onAppeared });
    expect(await w.check()).toEqual([]);
    present.add("tenant_license_class");
    expect(await w.check()).toEqual(["tenant_license_class"]);
    expect(onAppeared).toHaveBeenCalledTimes(1);
    present.add("otra");
    expect(await w.check()).toEqual([]);
    expect(onAppeared).toHaveBeenCalledTimes(1);
    w.stop();
  });
  it("un error de lectura no se toma por migración aplicada", async () => {
    const onAppeared = vi.fn();
    const w = watchLateMigrations({ db: { query: async () => { throw new Error("caída"); } }, missingAtStart: ["x"], intervalMs: 3_600_000, onAppeared });
    expect(await w.check()).toEqual([]);
    expect(onAppeared).not.toHaveBeenCalled();
    w.stop();
  });
});
