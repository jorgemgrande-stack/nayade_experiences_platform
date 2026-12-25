import { describe, expect, it } from "vitest";
import { PHONE_SCHEMA_REQUIREMENTS, evaluatePhoneSchema, migrationForZadarmaTable } from "../../shared/phoneSchema";
import { ZadarmaNotInstalled, isMissingZadarmaTable, missingZadarmaTableName } from "./store";

const allTables = new Set(PHONE_SCHEMA_REQUIREMENTS.flatMap((r) => r.tables));
const allCols = new Set(PHONE_SCHEMA_REQUIREMENTS.flatMap((r) => (r.columns ?? []).map((c) => `${c.table}.${c.column}`)));

describe("esquema de la centralita por empresa", () => {
  it("con todo aplicado está listo", () => expect(evaluatePhoneSchema(allTables, allCols)).toEqual({ ready: true, missing: [] }));
  it("empresa con 0102-0103 pero sin 0110: no está lista y nombra la 0110, no la 0102", () => {
    const t = new Set([...allTables].filter((x) => !/call_(attempts|followups|notes)/.test(x)));
    const c = new Set<string>();
    const r = evaluatePhoneSchema(t, c);
    expect(r.ready).toBe(false);
    expect(r.missing.map((m) => m.migration)).toEqual(["0110_zadarma_phone_llamadas"]);
    expect(r.missing[0].what).toEqual(expect.arrayContaining(["zadarma_call_attempts", "zadarma_calls.provider", "zadarma_calls.answered_by"]));
  });
  it("empresa sin nada de telefonía: faltan las tres, en orden", () => expect(evaluatePhoneSchema(new Set(), new Set()).missing.map((m) => m.migration)).toEqual(["0102_zadarma_numeracion", "0103_zadarma_call_usage", "0110_zadarma_phone_llamadas"]));
  it("el error de tabla ausente nombra la migración de ESA tabla", () => {
    const err = Object.assign(new Error("Table 'x.zadarma_call_followups' doesn't exist"), { code: "ER_NO_SUCH_TABLE", errno: 1146 });
    expect(isMissingZadarmaTable(err)).toBe(true);
    expect(missingZadarmaTableName(err)).toBe("zadarma_call_followups");
    expect(migrationForZadarmaTable("zadarma_call_followups")).toBe("0110_zadarma_phone_llamadas");
    expect(new ZadarmaNotInstalled(migrationForZadarmaTable("zadarma_call_usage")).message).toContain("0103_zadarma_call_usage");
    expect(new ZadarmaNotInstalled().message).toContain("0102_zadarma_numeracion");
  });
  it("tabla desconocida o socios: mensaje razonable", () => {
    expect(migrationForZadarmaTable("zadarma_partner_clients")).toBe("0107_zadarma_socios");
    expect(migrationForZadarmaTable("")).toBe("0102_zadarma_numeracion");
  });
});
