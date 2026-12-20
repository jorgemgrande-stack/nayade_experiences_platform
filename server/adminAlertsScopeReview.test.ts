/** Aviso de revisión del alcance general de adjuntos: avisa, recuerda cada 7 días, se calla al revisar y no incluye datos de empresas. */
import { describe, expect, it } from "vitest";
import { AttachmentScopeReviewWatcher, SCOPE_REVIEW_REMIND_MS, type ScopeReviewView } from "./adminAlerts/scopeReview";
import { MemoryAdminAlertStore } from "./adminAlerts/store";
import { ADMIN_ALERTS } from "./adminAlerts/catalog";

const T0 = Date.UTC(2026, 11, 20, 10);
const DAY = 24 * 3600_000;

function rig() {
  const store = new MemoryAdminAlertStore();
  const raised: Array<{ id: string; f: any }> = [];
  let now = T0;
  let view: ScopeReviewView | null = { standing: true, reviewDueAt: T0 + 90 * DAY, reviewOverdue: false };
  const mk = () => new AttachmentScopeReviewWatcher({ scope: async () => view, store, raise: async (id, f) => void raised.push({ id, f }), now: () => now });
  return { raised, mk, set: (v: ScopeReviewView | null) => (view = v), at: (ms: number) => (now = T0 + ms) };
}

describe("aviso de revisión del alcance general de adjuntos", () => {
  it("está en el catálogo como alerta conectada de soporte", () => {
    const a = ADMIN_ALERTS.find((x) => x.id === "admin.attachments_scope_review")!;
    expect(a).toMatchObject({ n: 58, section: "soporte", state: "conectada" });
  });

  it("no avisa mientras la revisión no ha vencido ni si el alcance no es el general", async () => {
    const r = rig();
    const w = r.mk();
    expect(await w.tick()).toBe(0);
    r.set({ standing: false, reviewDueAt: null, reviewOverdue: false });
    expect(await w.tick()).toBe(0);
    r.set(null);
    expect(await w.tick()).toBe(0);
    expect(r.raised).toHaveLength(0);
  });

  it("al vencer avisa una vez, recuerda cada 7 días y un reinicio no repite el aviso del mismo periodo", async () => {
    const r = rig();
    const due = T0 + 90 * DAY;
    r.set({ standing: true, reviewDueAt: due, reviewOverdue: true });
    r.at(91 * DAY);
    const w = r.mk();
    expect(await w.tick()).toBe(1);
    expect(await w.tick()).toBe(0);
    r.at(95 * DAY);
    expect(await r.mk().tick()).toBe(0); // réplica nueva, mismo periodo
    r.at(91 * DAY + SCOPE_REVIEW_REMIND_MS + 1);
    expect(await w.tick()).toBe(1);
    expect(r.raised.map((x) => x.id)).toEqual(["admin.attachments_scope_review", "admin.attachments_scope_review"]);
    const f = r.raised[0].f;
    expect(f.summary).toMatch(/sigue funcionando/);
    expect(JSON.stringify(f)).not.toMatch(/empresa-demo|acme/i);
  });

  it("al confirmar la revisión el ciclo se reinicia y el siguiente vencimiento vuelve a avisar", async () => {
    const r = rig();
    r.set({ standing: true, reviewDueAt: T0, reviewOverdue: true });
    r.at(DAY);
    const w = r.mk();
    expect(await w.tick()).toBe(1);
    r.set({ standing: true, reviewDueAt: T0 + 100 * DAY, reviewOverdue: false });
    r.at(2 * DAY);
    expect(await w.tick()).toBe(0);
    r.set({ standing: true, reviewDueAt: T0 + 100 * DAY, reviewOverdue: true });
    r.at(101 * DAY);
    expect(await w.tick()).toBe(1);
    expect(r.raised).toHaveLength(2);
  });
});
