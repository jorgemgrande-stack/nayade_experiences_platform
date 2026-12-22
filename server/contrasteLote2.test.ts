import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const P = "client/src/pages/admin/";
const lineas = (f: string) => readFileSync(P + f, "utf8").replace(/\r\n/g, "\n").split("\n");
const con = (f: string, needle: string) => lineas(f).filter((l) => l.includes(needle));

describe("contraste lote 2: clases atenuadas retiradas de las instancias medidas", () => {
  it("insignia «Borrador» del presupuesto usa el texto atenuado del tema", () => {
    const b = con("crm/shared/crmCommon.tsx", "bg-slate-500/15");
    expect(b.length).toBeGreaterThan(0);
    for (const l of b) expect(l).not.toContain("text-slate-400");
    expect(b.some((l) => l.includes("text-muted-foreground"))).toBe(true);
  });
  it("contador de las pestañas de Restaurant-net sin velo fuerte", () => {
    expect(con("restaurantNet/RestaurantNetParts.tsx", "tabular-nums")).not.toEqual([]);
    for (const l of con("restaurantNet/RestaurantNetParts.tsx", "{o.count}")) expect(l).not.toContain("bg-primary-foreground/20");
  });
  it("contadores de Actividades del día sin opacity-60", () => {
    for (const l of con("operations/DailyActivities.tsx", "ml-1.5")) expect(l).not.toContain("opacity-60");
  });
  it("separadores y valores vacíos de Personal sin foreground/30 ni /40", () => {
    for (const f of ["hr/PayslipsManager.tsx", "hr/BonusManager.tsx", "hr/HRFiscalLedger.tsx", "hr/EmployeeDetail.tsx", "hr/BatchDetail.tsx"]) {
      for (const l of lineas(f)) {
        if (/>\s*(·|—)\s*<\/span>/.test(l)) {
          expect(l, f).not.toMatch(/text-foreground\/[34]0/);
          expect(l, f).toContain("text-muted-foreground");
        }
      }
    }
  });
});
