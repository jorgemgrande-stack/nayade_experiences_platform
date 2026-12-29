/**
 * Academy · almacenamiento por empresa: rotulado «ocupado ahora» frente a «subido en el periodo» (ES/DE), detalle del
 * aula y aviso INFORMATIVO interno (apagado por defecto; nunca bloquea ni toca cuotas ni avisa a clientes).
 */
import { describe, it, expect } from "vitest";
import { METRIC_CATALOG, tenantMetrics, type TenantDbProbe } from "./_core/erm/tenantMetrics";
import { MemoryUsageStore } from "./_core/erm/usage";
import { DEFAULT_QUOTAS } from "./_core/erm/quota";
import { IncidentService, MemoryIncidentStore } from "./_core/ops/incidents";
import { academyStorageInfoBytes, runAlerts } from "./_core/ops/alerts";
import type { Tenant } from "./_core/tenantRegistry/contract";

const GB = 1024 ** 3;
const tenant = (id: string, status: Tenant["status"] = "active"): Tenant => ({ id, displayName: id.toUpperCase(), status, statusReason: null, baselineVersion: null, schemaVersion: null, registryVersion: 1, createdAt: new Date(0), updatedAt: new Date(0) });

describe("rotulado ocupado ahora / subido en el periodo", () => {
  const byId = (id: string) => METRIC_CATALOG.find((m) => m.id === id)!;
  it("distingue el stock del flujo y lo dice en ES y DE", () => {
    expect(byId("storage.write.bytes").label).toMatch(/periodo/);
    expect(byId("storage.write.bytes").source).toMatch(/NO es lo ocupado ahora/);
    expect(byId("storage.total.bytes").label).toMatch(/ahora/);
    expect(byId("academy.storage.bytes").label).toMatch(/ocupado ahora/);
    for (const id of ["storage.write.bytes", "storage.total.bytes", "academy.storage.bytes", "academy.storage.files", "academy.storage.pending.bytes", "academy.storage.retained.bytes"]) {
      expect(byId(id).labelDe, id).toBeTruthy();
      expect(byId(id).sourceDe, id).toBeTruthy();
      // trato de «du»: nunca «Sie»
      expect(`${byId(id).labelDe} ${byId(id).sourceDe}`).not.toMatch(/\bSie\b|\bIhr/);
    }
    expect(byId("academy.storage.bytes").labelDe).toMatch(/jetzt/);
  });
  it("sigue sin haber cuota por defecto sobre las métricas nuevas", () => {
    for (const id of ["academy.storage.files", "academy.storage.pending.bytes", "academy.storage.retained.bytes"]) expect(DEFAULT_QUOTAS.some((q) => q.metric === id)).toBe(false);
  });
  it("el detalle del aula sale de la sonda de cada empresa y no se mezcla", async () => {
    const probe: TenantDbProbe = async (t) => ({
      dbSizeBytes: 1,
      usersEnabled: 1,
      usersActive30d: 0,
      academyStudentsActive: 0,
      ...(t === "a"
        ? { academyStorageBytes: 100, academyStorageFiles: 2, academyStoragePendingBytes: 10, academyStorageRetainedBytes: 7 }
        : { academyStorageBytes: 5, academyStorageFiles: 1, academyStoragePendingBytes: 0, academyStorageRetainedBytes: 0 }),
    });
    const a = await tenantMetrics({ usage: new MemoryUsageStore(), probe }, "a", Date.now(), 30);
    const b = await tenantMetrics({ usage: new MemoryUsageStore(), probe }, "b", Date.now(), 30);
    const v = (r: typeof a, id: string) => r.metrics.find((m) => m.id === id)!.value;
    expect([v(a, "academy.storage.bytes"), v(a, "academy.storage.files"), v(a, "academy.storage.pending.bytes"), v(a, "academy.storage.retained.bytes")]).toEqual([100, 2, 10, 7]);
    expect([v(b, "academy.storage.bytes"), v(b, "academy.storage.files")]).toEqual([5, 1]);
  });
});

describe("aviso informativo de almacenamiento del aula", () => {
  const run = async (thr: number | null | undefined, used: Record<string, number | null>, tenants = [tenant("a"), tenant("b"), tenant("c", "suspended")]) => {
    const store = new MemoryIncidentStore();
    const sent: string[] = [];
    const incidents = new IncidentService(store, { notify: async (i) => void sent.push(i.dedupeKey) });
    const res = await runAlerts({ reader: { listTenants: async () => tenants }, incidents, academyStorage: { thresholdBytes: thr, read: async (t) => used[t] ?? null } });
    return { res: { ...res, active: res.active.filter((k) => k.startsWith("academy.")) }, sent: sent.filter((k) => k.startsWith("academy.")), store };
  };
  it("apagado por defecto: sin umbral no se lee ni se avisa", async () => {
    expect(academyStorageInfoBytes({})).toBeNull();
    expect(academyStorageInfoBytes({ ACADEMY_STORAGE_INFO_GB: "" })).toBeNull();
    expect(academyStorageInfoBytes({ ACADEMY_STORAGE_INFO_GB: "0" })).toBeNull();
    expect(academyStorageInfoBytes({ ACADEMY_STORAGE_INFO_GB: "abc" })).toBeNull();
    expect(academyStorageInfoBytes({ ACADEMY_STORAGE_INFO_GB: "12,5" })).toBe(12.5 * GB);
    const r = await run(null, { a: 99 * GB });
    expect(r.res.active).toEqual([]);
    expect(r.sent).toEqual([]);
  });
  it("con umbral: solo la empresa que lo supera, severidad info, sin cuota ni bloqueo", async () => {
    const r = await run(10 * GB, { a: 15.5 * GB, b: 3 * GB, c: 50 * GB });
    expect(r.res.active).toEqual(["academy.storage_info:a"]);
    // Por tipo y no por posición: la empresa suspendida abre otro aviso y el orden depende del milisegundo
    const inc = (await r.store.list({ limit: 10 })).find((i) => i.kind === "academy.storage_info")!;
    expect(inc).toMatchObject({ kind: "academy.storage_info", severity: "info", tenantId: "a" });
    expect(inc.details).toMatchObject({ informationalOnly: true });
    expect(inc.title).toMatch(/15\.5 GB/);
  });
  it("lectura fallida o empresa sin Academy (null): sin aviso; al bajar del umbral se cierra solo", async () => {
    expect((await run(1 * GB, { a: null })).res.active).toEqual([]);
    const store = new MemoryIncidentStore();
    const incidents = new IncidentService(store);
    const base = { reader: { listTenants: async () => [tenant("a")] }, incidents };
    await runAlerts({ ...base, academyStorage: { thresholdBytes: GB, read: async () => 2 * GB } });
    const after = await runAlerts({ ...base, academyStorage: { thresholdBytes: GB, read: async () => GB / 2 } });
    expect(after.resolved).toBe(1);
    const throwing0 = await runAlerts({
      ...base,
      academyStorage: {
        thresholdBytes: GB,
        read: async () => {
          throw new Error("x");
        },
      },
    });
    const throwing = { active: throwing0.active.filter((k) => k.startsWith("academy.")) };
    expect(throwing.active).toEqual([]);
  });
});
