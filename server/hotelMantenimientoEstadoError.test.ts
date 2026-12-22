/**
 * Contrato de presentación: Huéspedes del hotel muestra PanelError con reintento si falla la búsqueda (salvo PMS no
 * instalado), y el control de modo mantenimiento no ofrece el interruptor si no se pudo leer el estado real.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

describe("Hotel y mantenimiento: estado de error", () => {
  it("HotelGuests mantiene PMS no instalado y añade PanelError con reintento", () => {
    const src = read("client/src/pages/admin/hotel/HotelGuests.tsx");
    expect(src).toContain("isPmsNotInstalled(q.error) ? <PmsNotInstalled />");
    expect(src).toMatch(/q\.isError \? \(\s*<div className="p-4"><PanelError error=\{q\.error\} onRetry=\{\(\) => \{ void q\.refetch\(\); \}\} \/><\/div>/);
  });

  it("MaintenanceModeControl no muestra el interruptor si falla la lectura y reutiliza claves existentes", () => {
    const src = read("client/src/components/admin/MaintenanceModeControl.tsx");
    expect(src).toContain("const readFailed = settingsQ.isError && !settingsQ.data;");
    expect(src).toMatch(/if \(readFailed\) \{[\s\S]{0,900}settingsQ\.refetch\(\)[\s\S]{0,400}return \(\s*<>/);
    expect(src).toContain('tr("panelStates.errorTitle")');
    expect(src).toContain('tr("panelStates.retry")');
  });
});
