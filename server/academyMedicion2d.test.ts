/**
 * Academy · Fase 2D: la medición VISIBLE de recursos de Academy se liga a la licencia `learning` (fila de módulo o capacidad).
 * Solo visibilidad: sin cuotas, sin bloqueos, sin alertas. Datos sintéticos.
 */
import { describe, it, expect } from "vitest";
import { METRIC_CATALOG, academyLicensedOf, tenantMetrics, type TenantDbProbe } from "./_core/erm/tenantMetrics";
import { MemoryUsageStore, hourOf } from "./_core/erm/usage";
import { DEFAULT_QUOTAS } from "./_core/erm/quota";
import { BUSINESS_POLICIES } from "./_core/erm/policy";
import { tenantModules } from "./_core/modules/catalog";
import { BUILTIN_MODULES } from "./_core/modules/builtin";

const base = { dbSizeBytes: 1, usersEnabled: 1, usersActive30d: 0 };
const probeOf = (extra: Record<string, number | null>): TenantDbProbe => async () => ({ ...base, ...extra });
const academyIds = (r: { metrics: Array<{ id: string }> }) => r.metrics.map((m) => m.id).filter((i) => i.startsWith("academy."));
const ALL = METRIC_CATALOG.filter((m) => m.id.startsWith("academy.")).map((m) => m.id);
const now = Date.parse("2026-11-20T12:00:00Z");
const EMPTY = { academyStorageBytes: 0, academyStorageFiles: 0, academyStoragePendingBytes: 0, academyStorageRetainedBytes: 0, academyStudentsActive: 0 };

describe("2D: licencia de Academy (función pura)", () => {
  it("módulo incluido o activo, o capacidad en cualquier estado salvo cancelada", () => {
    expect(academyLicensedOf({ moduleState: "active" })).toBe(true);
    expect(academyLicensedOf({ moduleState: "included" })).toBe(true);
    for (const status of ["contracted", "pending_setup", "active", "read_only", "suspended"]) expect(academyLicensedOf({ moduleState: "inactive", grants: [{ capabilityId: "learning", status }] })).toBe(true);
    expect(academyLicensedOf({ moduleState: "inactive", grants: [{ capabilityId: "learning", status: "cancelled" }] })).toBe(false);
    expect(academyLicensedOf({ moduleState: "inactive", grants: [{ capabilityId: "crm", status: "active" }] })).toBe(false);
    expect(academyLicensedOf({ moduleState: "expired" })).toBe(false);
    expect(academyLicensedOf({})).toBe(false);
  });
  it("el módulo real `learning` del manifiesto se resuelve desde su fila de entitlement (Quantum)", () => {
    const ent = (status: string) => [{ moduleId: "learning", status, validUntil: null }] as never;
    const st = (e: never) => tenantModules(BUILTIN_MODULES, e, now).find((m) => m.id === "learning")!.state;
    expect(academyLicensedOf({ moduleState: st(ent("active")) })).toBe(true);
    expect(academyLicensedOf({ moduleState: st([] as never) })).toBe(false);
    expect(academyLicensedOf({ moduleState: st(ent("suspended")) })).toBe(false);
  });
});

describe("2D: visibilidad de las métricas academy.*", () => {
  const usage = new MemoryUsageStore();
  const run = (licensed: boolean | null | "throws" | undefined, extra: Record<string, number | null>, u = usage) =>
    tenantMetrics({ usage: u, probe: probeOf(extra), academyLicensed: licensed === undefined ? undefined : async () => { if (licensed === "throws") throw new Error("x"); return licensed; } }, "t", now, 30);

  it("con licencia: se muestran las 6 filas, incluso a cero (0, no «sin dato»)", async () => {
    const r = await run(true, EMPTY);
    expect(academyIds(r).sort()).toEqual([...ALL].sort());
    for (const id of ALL) expect(r.metrics.find((m) => m.id === id)).toMatchObject({ value: 0 });
  });
  it("con licencia pero sin tablas en la base (sonda sin dato): filas visibles con motivo, sin cifra inventada", async () => {
    const r = await run(true, { academyStorageBytes: null, academyStudentsActive: null });
    expect(academyIds(r)).toHaveLength(ALL.length);
    expect(r.metrics.find((m) => m.id === "academy.storage.bytes")).toMatchObject({ value: null });
  });
  it("sin licencia y sin uso: ninguna fila academy.* (aunque la base tenga las tablas a cero); el resto igual", async () => {
    const r = await run(false, EMPTY);
    expect(academyIds(r)).toEqual([]);
    expect(r.metrics.map((m) => m.id)).toEqual(METRIC_CATALOG.filter((m) => !m.id.startsWith("academy.")).map((m) => m.id));
  });
  it("sin licencia pero con uso real (p. ej. Quantum sin fila): sigue viéndolas como hoy", async () => {
    for (const extra of [{ ...EMPTY, academyStudentsActive: 3 }, { ...EMPTY, academyStorageFiles: 2, academyStorageBytes: 10 }, { ...EMPTY, academyStorageRetainedBytes: 5 }]) {
      expect(academyIds(await run(false, extra))).toHaveLength(ALL.length);
    }
    const u = new MemoryUsageStore();
    await u.add([{ tenantId: "t", metric: "academy.delivery.bytes", hourStart: hourOf(now), quantity: 100 }]);
    expect(academyIds(await run(false, EMPTY, u))).toHaveLength(ALL.length);
  });
  it("licencia no consultable (null o error): criterio anterior, nunca se oculta por error", async () => {
    for (const l of [null, "throws"] as const) {
      expect(academyIds(await run(l, EMPTY))).toHaveLength(ALL.length); // tablas presentes
      expect(academyIds(await run(l, {}))).toEqual([]); // sin tablas
    }
  });
  it("sin la consulta (otros llamadores): comportamiento exacto de #1095", async () => {
    expect(academyIds(await run(undefined, EMPTY))).toHaveLength(ALL.length);
    expect(academyIds(await run(undefined, {}))).toEqual([]);
  });
  it("aislamiento: el tráfico de otra empresa no hace visibles las filas de una sin licencia", async () => {
    const u = new MemoryUsageStore();
    await u.add([{ tenantId: "otra", metric: "academy.delivery.bytes", hourStart: hourOf(now), quantity: 9999 }]);
    expect(academyIds(await run(false, EMPTY, u))).toEqual([]);
  });
  it("rótulos de #1095 intactos y sin límites, bloqueos ni alertas", () => {
    expect(METRIC_CATALOG.find((m) => m.id === "academy.storage.bytes")!.label).toContain("ocupado ahora");
    expect(METRIC_CATALOG.find((m) => m.id === "academy.storage.bytes")!.source).toContain("no lo subido este mes");
    for (const id of ALL) {
      expect(DEFAULT_QUOTAS.some((q) => q.metric === id)).toBe(false);
      expect(BUSINESS_POLICIES.some((p) => p.metric === id)).toBe(false);
    }
  });
});
