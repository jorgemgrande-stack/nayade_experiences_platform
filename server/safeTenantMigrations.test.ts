/** Selección de empresa piloto, copia obligatoria y verificación de esquema (sin base de datos). */
import { describe, it, expect } from "vitest";
import path from "node:path";
import fs from "node:fs";
import { loadMigrations } from "../scripts/db/migrationLib";
import { migrateTenantsSafely } from "./_core/ops/safeTenantMigrations";
import { expectedSchema, splitTopLevel, VERIFY_FROM } from "./_core/ops/schemaVerify";

const copy = { copyId: "20261228T101500Z-1a2b3c4d", manifestKey: "m", createdAt: "", tables: 1, rows: 1, bytes: 1 };

function world(o: { pending?: string[]; failApply?: boolean; failCopy?: boolean; problems?: string[] } = {}) {
  const calls: string[] = [];
  const tenants = ["big", "piloto", "otra"].map((id) => ({ id, status: "active" }));
  const deps = {
    reader: { listTenants: async () => tenants } as never,
    registry: { getActiveDsn: async (id: string) => `mysql://x/${id}`, setSchemaVersion: async (id: string) => void calls.push(`version:${id}`) } as never,
    schema: {
      plan: async (dsn: string) => (dsn.endsWith("/big") ? [] : (o.pending ?? ["0106_x"])),
      apply: async (dsn: string) => {
        calls.push(`apply:${dsn.split("/").pop()}`);
        if (o.failApply) throw new Error("Duplicate column name");
        return { baselineVersion: "0000_baseline", schemaVersion: "0106_x" };
      },
    } as never,
    actor: { type: "operator" as const, id: "t" },
    beforeApply: async (id: string) => {
      calls.push(`copy:${id}`);
      if (o.failCopy) throw new Error("Copia previa NO verificada");
      return copy;
    },
    afterApply: async () => o.problems ?? [],
  };
  return { deps, calls };
}

describe("migración de empresas: empresa piloto obligatoria y copia previa", () => {
  it("sin elegir empresa y con pendientes no aplica nada", async () => {
    const w = world();
    await expect(migrateTenantsSafely(w.deps, { apply: true })).rejects.toThrow(/Sin empresa piloto/);
    expect(w.calls).toEqual([]);
  });
  it("sin elegir empresa y sin pendientes pasa sin copiar ni aplicar", async () => {
    const w = world({ pending: [] });
    const r = await migrateTenantsSafely(w.deps, { apply: true });
    expect(r.every((x) => x.outcome === "up_to_date")).toBe(true);
    expect(w.calls).toEqual([]);
  });
  it("rechaza dos empresas, una desconocida y el bloque fuera del entorno de pruebas", async () => {
    const w = world();
    await expect(migrateTenantsSafely(w.deps, { apply: true, only: ["piloto", "otra"] })).rejects.toThrow(/UNA empresa/);
    await expect(migrateTenantsSafely(w.deps, { apply: true, only: ["pilot"] })).rejects.toThrow(/no existe/);
    for (const environmentName of ["production", undefined]) await expect(migrateTenantsSafely(w.deps, { apply: true, testEnvironmentBulk: true, environmentName })).rejects.toThrow(/entorno de pruebas/);
    expect(w.calls).toEqual([]);
  });
  it("solo la elegida, con copia antes de aplicar", async () => {
    const w = world();
    const r = await migrateTenantsSafely(w.deps, { apply: true, only: ["piloto"] });
    expect(w.calls).toEqual(["copy:piloto", "apply:piloto", "version:piloto"]);
    expect(r).toMatchObject([{ tenantId: "piloto", outcome: "migrated", copy }]);
  });
  it("si la copia falla no se toca el esquema", async () => {
    const w = world({ failCopy: true });
    const r = await migrateTenantsSafely(w.deps, { apply: true, only: ["piloto"] });
    expect(r[0].outcome).toBe("failed");
    expect(w.calls).toEqual(["copy:piloto"]);
  });
  it("un fallo al aplicar o al verificar conserva el identificador de la copia y no anota la versión", async () => {
    for (const o of [{ failApply: true }, { problems: ["falta la tabla x"] }]) {
      const w = world(o);
      const r = await migrateTenantsSafely(w.deps, { apply: true, only: ["piloto"] });
      expect(r[0]).toMatchObject({ outcome: "failed", copy });
      expect(w.calls).not.toContain("version:piloto");
    }
  });
  it("también en bloque (pruebas) cada empresa se copia antes", async () => {
    const w = world();
    await migrateTenantsSafely(w.deps, { apply: true, testEnvironmentBulk: true, environmentName: "live" });
    expect(w.calls.filter((c) => c.startsWith("copy:")).sort()).toEqual(["copy:otra", "copy:piloto"]);
  });
  it("una retenida solo se pide para UNA empresa, también en pruebas", async () => {
    const w = world();
    for (const o of [{}, { only: ["piloto", "otra"] }, { testEnvironmentBulk: true, environmentName: "live" }])
      await expect(migrateTenantsSafely(w.deps, { apply: true, includeHeld: ["0119_x"], ...o })).rejects.toThrow(/retenida/);
    expect(w.calls).toEqual([]);
  });
  it("la orden de operación aplica solo por esta vía", () => {
    const src = fs.readFileSync("server/controlPlane/backupJob.ts", "utf8");
    expect(src).toContain("migrateTenantsSafely(");
    expect(src).not.toContain("migrateAllTenants");
  });
});

describe("verificación del esquema a partir de las migraciones", () => {
  const all = loadMigrations(path.resolve(__dirname, "../db/migrations")).migrations.filter((m) => m.number >= VERIFY_FROM);

  it("interpreta TODAS las sentencias de 0106 en adelante (una migración nueva que no entienda rompe aquí)", () => {
    expect(all.length).toBeGreaterThanOrEqual(13);
    expect(expectedSchema(all).unrecognized).toEqual([]);
  });
  it("recoge el estado final: regla de cobros, columnas añadidas y ensanchadas", () => {
    const e = expectedSchema(all);
    expect(e.tables.get("payment_checkouts")!.constraints.get("chk_payment_checkouts_kind")).toEqual(["quote", "shop_order", "contribution", "contribution_subscription"]);
    expect(e.tables.get("whatsapp_ai_log")!.columns.get("outcome")).toMatchObject({ type: "varchar(32)" });
    expect(e.tables.get("zadarma_calls")!.columns.has("answered_by")).toBe(true);
  });
  it("lo que no sabe comprobar lo dice", () => {
    expect(expectedSchema([{ id: "0200_x", up: "UPDATE t SET a = 1;" }]).unrecognized).toHaveLength(1);
    expect(expectedSchema([{ id: "0200_x", up: "ALTER TABLE t RENAME COLUMN a TO b;" }]).unrecognized).toHaveLength(1);
    expect(splitTopLevel("a INT, b DECIMAL(10,2) DEFAULT ',', KEY k (a,b)")).toHaveLength(3);
  });
});
