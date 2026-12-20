/** Alertas del antivirus: una por causa, recuperación única, sin duplicados tras reinicio y sin contenido de documentos. */
import { describe, expect, it } from "vitest";
import { ADMIN_ALERTS } from "./adminAlerts/catalog";
import { AntivirusWatcher, type AvStatus } from "./adminAlerts/antivirus";
import { MemoryAdminAlertStore } from "./adminAlerts/store";

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 16, 10);
const base = (): AvStatus => ({ scanner: { up: true, signaturesAt: T0 }, queue: { pending: 0, oldestPendingAt: null, blocked: 0, failed: 0 }, metrics: { scanned: 0, blocked: 0, failed: 0, retried: 0, lastLatencyMs: 300 }, signaturesStale: false });

function rig() {
  const store = new MemoryAdminAlertStore();
  const raised: Array<{ id: string; f: any }> = [];
  let now = T0;
  let st: AvStatus | null = base();
  const mk = () => new AntivirusWatcher({ status: async () => st, store, raise: async (id, f) => void raised.push({ id, f }), now: () => now });
  return { store, raised, mk, set: (s: AvStatus | null) => (st = s), at: (m: number) => (now = T0 + m * MIN), get st() { return st!; } };
}
const ids = (r: ReturnType<typeof rig>) => r.raised.map((x) => x.id);

describe("alertas del antivirus", () => {
  it("el catálogo las trae numeradas y con el estado conectado", () => {
    const av = ADMIN_ALERTS.filter((a) => a.id.startsWith("admin.antivirus_"));
    expect(av.map((a) => a.n)).toEqual([51, 52, 53, 54, 55, 56, 57]);
    expect(av.every((a) => a.state === "conectada" && a.section === "operaciones")).toBe(true);
    expect(av.find((a) => a.id === "admin.antivirus_down")!.locked).toBe(true); // crítica: no se puede silenciar
  });

  it("caída: avisa una sola vez tras 5 minutos, no repite la cola como alerta aparte y avisa UNA recuperación", async () => {
    const r = rig();
    const w = r.mk();
    r.set({ ...base(), scanner: { up: false, signaturesAt: null }, queue: { pending: 40, oldestPendingAt: T0 - 30 * MIN, blocked: 0, failed: 0 } });
    for (const m of [0, 2, 4]) (r.at(m), await w.tick());
    expect(ids(r)).toEqual([]); // aún no son 5 minutos
    for (const m of [5, 6, 20]) (r.at(m), await w.tick());
    expect(ids(r)).toEqual(["admin.antivirus_down"]); // una sola, y sin «cola acumulada» (es consecuencia)
    // un reinicio de la réplica no repite el aviso (el estado está en la tabla)
    const w2 = r.mk();
    r.at(25);
    await w2.tick();
    expect(ids(r)).toEqual(["admin.antivirus_down"]);
    // vuelve el servicio: un solo aviso de recuperación
    r.set(base());
    r.at(30);
    await w2.tick();
    r.at(31);
    await w2.tick();
    expect(ids(r)).toEqual(["admin.antivirus_down", "admin.antivirus_recovered"]);
  });

  it("firmas, cola, errores reiterados y saturación: una alerta por causa y recuperación al normalizarse", async () => {
    const r = rig();
    const w = r.mk();
    r.set({ ...base(), signaturesStale: true });
    await w.tick();
    r.at(1);
    r.set({ ...base(), signaturesStale: true, queue: { pending: 3, oldestPendingAt: T0 - 20 * MIN, blocked: 0, failed: 0 } });
    await w.tick();
    r.at(2);
    r.set({ ...base(), signaturesStale: true, queue: { pending: 3, oldestPendingAt: T0 - 20 * MIN, blocked: 0, failed: 0 }, metrics: { ...base().metrics, retried: 6 } });
    await w.tick(); // 6 errores entre la primera muestra y esta
    for (const m of [3, 4, 5]) (r.at(m), r.set({ ...base(), signaturesStale: true, queue: { pending: 3, oldestPendingAt: T0 - 20 * MIN, blocked: 0, failed: 0 }, metrics: { ...base().metrics, retried: 6, lastLatencyMs: 25_000 } }), await w.tick());
    expect(ids(r).sort()).toEqual(["admin.antivirus_backlog", "admin.antivirus_saturation", "admin.antivirus_signatures_stale", "admin.antivirus_timeouts"]);
    r.at(6);
    r.set(base());
    await w.tick();
    expect(ids(r)).not.toContain("admin.antivirus_recovered"); // la ventana de errores aún no está limpia (30 min)
    r.at(40);
    await w.tick();
    r.at(41);
    await w.tick();
    expect(ids(r).filter((i) => i === "admin.antivirus_recovered")).toHaveLength(1);
  });

  it("un hallazgo avisa con cifras y la firma, sin nombres de archivo ni datos de empresas", async () => {
    const r = rig();
    const w = r.mk();
    await w.tick(); // primera lectura: fija el recuento
    r.at(1);
    r.set({ ...base(), metrics: { ...base().metrics, blocked: 2 } });
    await w.tick();
    expect(ids(r)).toEqual(["admin.antivirus_threat"]);
    const json = JSON.stringify(r.raised[0].f);
    expect(json).toContain("2 archivo");
    expect(json).not.toMatch(/\.(png|pdf|docx|xlsx|csv)|tenant|empresa-/i);
    r.at(2);
    await w.tick(); // sin nuevos bloqueos: nada
    expect(ids(r)).toHaveLength(1);
  });

  it("sin antivirus configurado no hay nada que vigilar", async () => {
    const r = rig();
    r.set(null);
    expect(await r.mk().tick()).toBe(0);
  });
});
