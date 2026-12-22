/**
 * Contrato de presentación: si fallan el resumen de caja, el plan del TPV o el detalle de un bono, la pantalla
 * muestra PanelError con reintento (no un bloque en blanco ni un spinner infinito) y el cierre de caja no se deja
 * pulsar mientras no haya un resumen válido.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

describe("TPV y Bonos: estado de error", () => {
  it("TpvCloseSession muestra PanelError con reintento y NO cambia la habilitacion de Cerrar Caja", () => {
    const src = read("client/src/pages/admin/tpv/TpvCloseSession.tsx");
    expect(src).toContain('import { PanelError } from "@/components/admin/PanelStates"');
    expect(src).toMatch(/isError: summaryError, error: summaryErr, refetch: refetchSummary \} = trpc\.tpv\.getSessionSummary/);
    expect(src).toMatch(/summaryError && !summary[\s\S]{0,200}<PanelError error=\{summaryErr\} onRetry=\{\(\) => \{ void refetchSummary\(\); \}\} \/>/);
    expect(src).toContain("disabled={closeMut.isPending}");
    expect(src).not.toContain("!summary}");
  });

  it("TpvReports muestra PanelError con reintento si falla planInfo", () => {
    const src = read("client/src/pages/admin/tpv/TpvReports.tsx");
    expect(src).toMatch(/planQ\.isError \? \(\s*<PanelError error=\{planQ\.error\} onRetry=\{\(\) => planQ\.refetch\(\)\}/);
  });

  it("BonosTab muestra PanelError con reintento en el detalle del bono", () => {
    const src = read("client/src/pages/admin/crm/tabs/BonosTab.tsx");
    expect(src).toMatch(/isError: voucherDetailError, error: voucherDetailErr, refetch: refetchVoucherDetail \} = trpc\.cancellations\.getVoucherById/);
    expect(src).toMatch(/voucherDetailError && !voucherDetail \? \(\s*<PanelError error=\{voucherDetailErr\} onRetry=\{\(\) => \{ void refetchVoucherDetail\(\); \}\} \/>/);
  });
});
