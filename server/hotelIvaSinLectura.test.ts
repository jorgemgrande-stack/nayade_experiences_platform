/**
 * Contrato de presentación: el IVA del alojamiento no se puede guardar sin lectura válida; si la lectura falla
 * (salvo PMS no instalado) se muestra PanelError con reintento y no hay botón Guardar.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

describe("Hotel Informes: IVA sin lectura", () => {
  const src = read("client/src/pages/admin/hotel/HotelReports.tsx");
  const tax = src.slice(src.indexOf("function TaxSetting"), src.indexOf("export default function HotelReports"));
  it("mantiene PMS no instalado y devuelve PanelError con reintento antes del formulario", () => {
    const iNot = tax.indexOf("if (isPmsNotInstalled(q.error)) return null;");
    const iErr = tax.indexOf("if (q.error) {");
    const iForm = tax.indexOf('aria-label="Tipo (%)"');
    expect(iNot).toBeGreaterThan(-1);
    expect(iErr).toBeGreaterThan(iNot);
    expect(iForm).toBeGreaterThan(iErr);
    expect(tax).toMatch(/<PanelError error=\{q\.error\} onRetry=\{\(\) => void q\.refetch\(\)\} \/>/);
  });
  it("Guardar queda deshabilitado mientras no haya datos leídos", () => {
    expect(tax).toContain("disabled={save.isPending || !q.data}");
  });
});
