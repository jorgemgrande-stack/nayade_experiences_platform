/**
 * Contrato de presentación: Huéspedes del hotel muestra PanelError con reintento si falla la búsqueda (salvo PMS no
 * instalado).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

describe("Hotel: estado de error", () => {
  it("HotelGuests mantiene PMS no instalado y añade PanelError con reintento", () => {
    const src = read("client/src/pages/admin/hotel/HotelGuests.tsx");
    expect(src).toContain("isPmsNotInstalled(q.error) ? <PmsNotInstalled />");
    expect(src).toMatch(/q\.isError \? \(\s*<div className="p-4"><PanelError error=\{q\.error\} onRetry=\{\(\) => \{ void q\.refetch\(\); \}\} \/><\/div>/);
  });
});
