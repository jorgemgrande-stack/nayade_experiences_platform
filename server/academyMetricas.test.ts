/**
 * Academy: métricas de Resource Manager (#95). SOLO medición: sin cuota, sin vigilancia de anomalías, sin avisos.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { METRIC_CATALOG, tenantMetrics, type TenantDbProbe } from "./_core/erm/tenantMetrics";
import { MemoryUsageStore, hourOf } from "./_core/erm/usage";
import { DEFAULT_QUOTAS } from "./_core/erm/quota";
import { detectAnomalies } from "./_core/erm/insights";
import { InMemoryMeterSink, Metrics, meter, setMeterSink } from "./_core/metering";
import { BUSINESS_POLICIES } from "./_core/erm/policy";

const STORAGE_EXTRA = ["academy.storage.files", "academy.storage.pending.bytes", "academy.storage.retained.bytes"];
const ACADEMY = ["academy.storage.bytes", ...STORAGE_EXTRA, "academy.delivery.bytes", "academy.students.active"];
const base = { dbSizeBytes: 1, usersEnabled: 1, usersActive30d: 0 };
const probeOf = (extra: Record<string, number | null>): TenantDbProbe => async () => ({ ...base, ...extra });
const ids = (r: { metrics: Array<{ id: string }> }) => r.metrics.map((m) => m.id);

describe("Academy: métricas de Resource Manager", () => {
  it("catálogo: recursos de Academy (almacenamiento con detalle), en los grupos existentes (el CRM los muestra sin cambios)", () => {
    const rows = METRIC_CATALOG.filter((m) => m.id.startsWith("academy."));
    expect(rows.map((m) => m.id).sort()).toEqual([...ACADEMY].sort());
    expect(rows.find((m) => m.id === "academy.storage.bytes")).toMatchObject({ kind: "calculated", unit: "bytes", group: "almacenamiento" });
    expect(rows.find((m) => m.id === "academy.delivery.bytes")).toMatchObject({ kind: "measured", unit: "bytes", group: "trafico" });
    expect(rows.find((m) => m.id === "academy.students.active")).toMatchObject({ kind: "calculated", unit: "count", group: "usuarios" });
    expect(Metrics.ACADEMY_DELIVERY_BYTES).toBe("academy.delivery.bytes");
  });

  it("sin límites ni alertas: no hay cuota por defecto, ni cuota de negocio, ni vigilancia de anomalías", () => {
    for (const id of ACADEMY) {
      expect(DEFAULT_QUOTAS.some((q) => q.metric === id)).toBe(false);
      expect(BUSINESS_POLICIES.some((p) => p.metric === id)).toBe(false);
    }
    // Un pico enorme de tráfico de aula no produce anomalía
    const daily = new Map<string, Record<string, number>>();
    daily.set("2026-11-20", { "academy.delivery.bytes": 9e12 });
    expect(detectAnomalies("t", daily, "2026-11-20").filter((a) => a.metric.startsWith("academy."))).toEqual([]);
  });

  it("empresa con Academy: calculadas desde su base y medida desde el consumo; solo suma lo suyo", async () => {
    const now = Date.parse("2026-11-20T12:00:00Z");
    const usage = new MemoryUsageStore();
    await usage.add([
      { tenantId: "a", metric: "academy.delivery.bytes", hourStart: hourOf(now), quantity: 1000 },
      { tenantId: "a", metric: "academy.delivery.bytes", hourStart: hourOf(now - 3_600_000), quantity: 500 },
      { tenantId: "b", metric: "academy.delivery.bytes", hourStart: hourOf(now), quantity: 99_999 },
    ]);
    const r = await tenantMetrics({ usage, probe: probeOf({ academyStorageBytes: 4096, academyStudentsActive: 7 }) }, "a", now, 30);
    const get = (id: string) => r.metrics.find((m) => m.id === id)!;
    expect(get("academy.delivery.bytes").value).toBe(1500);
    expect(get("academy.storage.bytes").value).toBe(4096);
    expect(get("academy.students.active").value).toBe(7);
    // Idempotente: leer dos veces da lo mismo y no cambia nada
    const again = await tenantMetrics({ usage, probe: probeOf({ academyStorageBytes: 4096, academyStudentsActive: 7 }) }, "a", now, 30);
    expect(again.metrics).toEqual(r.metrics);
    // Otra empresa sin Academy: ni filas ni consumo de la primera
    const b = await tenantMetrics({ usage: new MemoryUsageStore(), probe: probeOf({ academyStorageBytes: null, academyStudentsActive: null }) }, "q", now, 30);
    expect(ids(b).filter((i) => i.startsWith("academy."))).toEqual([]);
  });

  it("sin Academy (sin sus tablas, sin sonda o sin medición) no aparece ninguna fila; el resto queda igual", async () => {
    const now = Date.now();
    const without = await tenantMetrics({ usage: new MemoryUsageStore(), probe: probeOf({}) }, "q", now, 30);
    const none = await tenantMetrics({}, "q", now, 30);
    for (const r of [without, none]) expect(ids(r).filter((i) => i.startsWith("academy."))).toEqual([]);
    expect(ids(without)).toEqual(METRIC_CATALOG.filter((m) => !m.id.startsWith("academy.")).map((m) => m.id));
  });

  it("con Academy pero aún sin alumnos ni ficheros: 0, no «sin dato»", async () => {
    const r = await tenantMetrics({ usage: new MemoryUsageStore(), probe: probeOf({ academyStorageBytes: 0, academyStorageFiles: 0, academyStoragePendingBytes: 0, academyStorageRetainedBytes: 0, academyStudentsActive: 0 }) }, "a", Date.now(), 30);
    for (const id of ACADEMY) expect(r.metrics.find((m) => m.id === id)).toMatchObject({ value: 0 });
  });

  describe("emisión", () => {
    const sink = new InMemoryMeterSink();
    beforeEach(() => { sink.clear(); setMeterSink(sink); });
    it("meter() de tráfico de aula atribuye a la empresa y nunca lanza", () => {
      meter(Metrics.ACADEMY_DELIVERY_BYTES, 2048, "byte", { via: "stream" }, "quantum");
      meter(Metrics.ACADEMY_DELIVERY_BYTES, Number.NaN, "byte", undefined, "quantum");
      expect(sink.events).toHaveLength(1);
      expect(sink.events[0]).toMatchObject({ tenantId: "quantum", metric: "academy.delivery.bytes", quantity: 2048, unit: "byte" });
      setMeterSink(null);
    });
  });
});
