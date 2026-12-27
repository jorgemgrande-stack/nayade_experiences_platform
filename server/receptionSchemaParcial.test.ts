/**
 * Esquema parcial (migración 0109 ausente o incompleta, base de datos no disponible): el estado nunca declara operativo un
 * servicio que no puede registrar llamadas, y un fallo al comprobarlo nunca se presenta como «correcto».
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state: { db: unknown; cols: string[] | "throw" } = { db: null, cols: [] };
vi.mock("./db", () => ({ getDb: async () => state.db }));

import { VAPI_CALLS_0109_COLUMNS, vapiCallsSchema } from "./voiceReceptionStates";

const dbWith = () => ({
  execute: async () => {
    if (state.cols === "throw") throw new Error("conexión perdida");
    return [(state.cols as string[]).map((c) => ({ c }))];
  },
});

describe("vapiCallsSchema con esquema parcial", () => {
  beforeEach(() => { state.db = dbWith(); state.cols = [...VAPI_CALLS_0109_COLUMNS]; });

  it("0109 presente: correcto y comprobado", async () => {
    expect(await vapiCallsSchema()).toEqual({ ok: true, missing: [], checked: true });
  });
  it("0109 ausente: no correcto y se listan TODAS las columnas que faltan", async () => {
    state.cols = ["id", "vapiCallId"];
    const r = await vapiCallsSchema();
    expect(r.ok).toBe(false);
    expect(r.checked).toBe(true);
    expect(r.missing).toEqual([...VAPI_CALLS_0109_COLUMNS]);
  });
  it("esquema incompleto: solo faltan las que faltan", async () => {
    state.cols = VAPI_CALLS_0109_COLUMNS.filter((c) => c !== "linkEvidence");
    expect(await vapiCallsSchema()).toEqual({ ok: false, missing: ["linkEvidence"], checked: true });
  });
  it("sin base de datos o con error de lectura: «no comprobado», nunca «correcto»", async () => {
    state.db = null;
    expect(await vapiCallsSchema()).toEqual({ ok: false, missing: [], checked: false });
    state.db = dbWith(); state.cols = "throw";
    expect(await vapiCallsSchema()).toEqual({ ok: false, missing: [], checked: false });
  });
});
