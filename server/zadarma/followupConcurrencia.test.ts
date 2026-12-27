/**
 * Seguimientos y SMS: el bloqueo de fila (FOR UPDATE) solo vale dentro de una transacción. Estas pruebas reproducen los dos fallos
 * de la auditoría MySQL sin base real: (1) la lectura-modificación-escritura debe ocurrir DENTRO de db.transaction; (2) un cierre
 * automático calculado con una lectura obsoleta no puede pisar una asignación manual ni un intento ya anotados.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ inTx: false, seenOutsideTx: [] as string[], row: {} as Record<string, unknown>, sms: {} as Record<string, unknown> }));
vi.mock("../_core/dbRegistry", () => {
  const text = (q: unknown) => JSON.stringify(q);
  const exec = async (q: unknown) => {
    const t = text(q);
    if (!state.inTx && /FOR UPDATE|UPDATE zadarma_/.test(t)) state.seenOutsideTx.push(t.slice(0, 60));
    if (/SELECT \* FROM zadarma_call_followups/.test(t)) return [[state.row]];
    if (/SELECT \* FROM zadarma_sms/.test(t)) return [[state.sms]];
    return [{ affectedRows: 1 }];
  };
  const db = {
    execute: exec,
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      state.inTx = true;
      try { return await fn({ execute: exec }); } finally { state.inTx = false; }
    },
  };
  return { getTenantDatabase: async () => db };
});

import { TenantDbZadarmaStore, MemoryZadarmaStore, applyFollowupPatch, type FollowupRow } from "./store";

const base = (): Record<string, unknown> => ({ id: 1, call_key: "k1", reason: "missed", state: "pending", assigned_to: null, attempts: 0, auto_resolved: 0 });
beforeEach(() => { state.inTx = false; state.seenOutsideTx = []; state.row = base(); state.sms = { id: 5, status: "queued", direction: "out", sender: "a", recipient: "b", body: "x" }; });

describe("bloqueo de fila dentro de transacción", () => {
  it("updateFollowup lee con FOR UPDATE y escribe dentro de la misma transacción", async () => {
    await new TenantDbZadarmaStore().updateFollowup("k1", { addAttempt: true });
    expect(state.seenOutsideTx).toEqual([]);
  });
  it("updateSmsStatus también", async () => {
    await new TenantDbZadarmaStore().updateSmsStatus(5, "sent", null, "ref-1");
    expect(state.seenOutsideTx).toEqual([]);
  });
});

describe("el cierre automático no pisa una gestión humana", () => {
  const f = (o: Partial<FollowupRow> = {}): FollowupRow => ({ id: 1, callKey: "k", reason: "missed", state: "pending", assignedTo: null, attempts: 0, lastAttemptAt: null, autoResolved: false, resolvedBy: null, resolvedAt: null, ...o } as FollowupRow);
  it("sin tocar: se cierra solo", () => {
    const x = f(); applyFollowupPatch(x, { state: "resolved", auto: true }, "t");
    expect(x).toMatchObject({ state: "resolved", autoResolved: true });
  });
  it.each([["asignado", { assignedTo: 7 }], ["con un intento", { attempts: 1 }], ["con otro motivo", { reason: "manual" as const }], ["ya resuelto", { state: "resolved" as const }]])("%s: el cierre automático no cambia nada", (_n, o) => {
    const x = f(o as Partial<FollowupRow>); const antes = { ...x };
    applyFollowupPatch(x, { state: "resolved", auto: true }, "t");
    expect(x).toEqual(antes);
  });
  it("un cierre manual sí se aplica siempre", () => {
    const x = f({ assignedTo: 7, attempts: 2 }); applyFollowupPatch(x, { state: "resolved", by: 7 }, "t");
    expect(x).toMatchObject({ state: "resolved", autoResolved: false });
  });
  it("almacén en memoria: asignación manual entre la lectura y el cierre automático sigue pendiente", async () => {
    const s = new MemoryZadarmaStore();
    await s.ensureFollowup("c1", "missed");
    await s.updateFollowup("c1", { assignedTo: 9 }); // la persona se lo asigna después de que el sistema leyó «sin tocar»
    await s.updateFollowup("c1", { state: "resolved", auto: true });
    expect((await s.followups({}))[0]).toMatchObject({ state: "pending", assignedTo: 9 });
  });
});
