/** Cupo de alumnos de Academy: qué licencias lo limitan (shared/academyTiers.ts). */
import { describe, expect, it } from "vitest";
import { studentLimit, studentMark } from "../shared/academyTiers";

const NOW = Date.UTC(2026, 11, 14);
const g = (capabilityId: string, source: string, o: { status?: string; validUntil?: number | null } = {}) => ({ capabilityId, source, status: o.status ?? "active", validUntil: o.validUntil ?? null });

describe("Academy · límite de alumnos según las licencias", () => {
  it("sin marca de tramo no hay límite (incluida en el plan, equipo, cortesía o compra anterior)", () => {
    for (const source of ["operator", "courtesy:4", "subscription:7", "trial:2"]) expect(studentLimit([g("learning", source)], NOW)).toBeNull();
  });
  it("con la compra de un tramo manda su cupo; al ampliar, el mayor", () => {
    expect(studentLimit([g("learning", "subscription:7"), g(studentMark(50), "subscription:7")], NOW)).toBe(50);
    expect(studentLimit([g("learning", "module-purchase:sub_1"), g(studentMark(50), "module-purchase:sub_1"), g(studentMark(150), "module-purchase:sub_1")], NOW)).toBe(150);
  });
  it("una licencia de otro origen no se recorta, y una marca cancelada o caducada no cuenta", () => {
    expect(studentLimit([g("learning", "operator"), g(studentMark(50), "subscription:7")], NOW)).toBeNull();
    expect(studentLimit([g("learning", "subscription:7"), g(studentMark(50), "subscription:7", { status: "cancelled" })], NOW)).toBeNull();
    expect(studentLimit([g("learning", "subscription:7"), g(studentMark(50), "subscription:7", { validUntil: NOW - 1 })], NOW)).toBeNull();
  });
});
