/**
 * Un 403 del servidor no debe reintentarse (retrasaba ~7 s el mensaje de error en el panel). Prueba pura de la
 * función y contrato sobre los fuentes: las queries de las tres pantallas la usan.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { retryUnlessDenied } from "../client/src/lib/retryUnlessDenied";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
const err = (code: string) => ({ data: { code } });

describe("retryUnlessDenied", () => {
  it("no reintenta FORBIDDEN, UNAUTHORIZED ni NOT_FOUND", () => {
    for (const c of ["FORBIDDEN", "UNAUTHORIZED", "NOT_FOUND"]) expect(retryUnlessDenied(0, err(c))).toBe(false);
  });
  it("reintenta el resto hasta 3 veces", () => {
    expect(retryUnlessDenied(0, err("INTERNAL_SERVER_ERROR"))).toBe(true);
    expect(retryUnlessDenied(2, err("INTERNAL_SERVER_ERROR"))).toBe(true);
    expect(retryUnlessDenied(3, err("INTERNAL_SERVER_ERROR"))).toBe(false);
  });
  it("tolera errores sin data, null y undefined", () => {
    expect(retryUnlessDenied(0, new Error("red"))).toBe(true);
    expect(retryUnlessDenied(0, null)).toBe(true);
    expect(retryUnlessDenied(0, undefined)).toBe(true);
    expect(retryUnlessDenied(3, new Error("red"))).toBe(false);
  });
});

describe("contrato: las pantallas usan retryUnlessDenied", () => {
  it("UsersManager", () => {
    expect(read("client/src/components/admin/UsersManager.tsx")).toMatch(/admin\.getUsers\.useQuery\(undefined, \{ retry: retryUnlessDenied \}\)/);
  });
  it("ExperiencesManager", () => {
    const src = read("client/src/pages/admin/products/ExperiencesManager.tsx");
    for (const q of ["getAll", "getCategories", "getLocations"]) {
      expect(src).toMatch(new RegExp(`products\\.${q}\\.useQuery\\(undefined, \\{ retry: retryUnlessDenied \\}\\)`));
    }
  });
  it("Integrations: reintentos y rama de error antes de technicalTeam", () => {
    const src = read("client/src/pages/admin/settings/Integrations.tsx");
    expect(src).toMatch(/integrations\.available\.useQuery\(undefined, \{ retry: retryUnlessDenied \}\)/);
    expect(src).toMatch(/integrations\.list\.useQuery\(undefined, \{[^}]*retry: retryUnlessDenied/);
    expect(src.indexOf("avail.isError")).toBeGreaterThan(-1);
    expect(src.indexOf("avail.isError")).toBeLessThan(src.indexOf("integrations.technicalTeam"));
  });
});
