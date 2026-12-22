/**
 * Contrato de presentación: en TpvBusiness, si falla la lectura de operadores, devoluciones por autorizar,
 * consolidado o ventas de caja, se muestra PanelError con reintento (no se afirma "cualquier persona usa esta caja",
 * ni se oculta la lista, ni queda en blanco). No se toca la habilitación de ninguna acción de dinero.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

describe("TpvBusiness: estado de error", () => {
  const src = read("client/src/pages/admin/tpv/TpvBusiness.tsx");
  it("operadores: PanelError antes de afirmar que cualquiera usa la caja", () => {
    expect(src).toMatch(/opsQ\.isError && !opsQ\.data\) return <div className="mt-2"><PanelError error=\{opsQ\.error\} onRetry=\{\(\) => \{ void opsQ\.refetch\(\); \}\} \/><\/div>;\s*const ops = opsQ\.data \?\? \[\];/);
  });
  it("devoluciones por autorizar y consolidado: PanelError con reintento antes del return null", () => {
    expect(src).toMatch(/q\.isError && !q\.data\) return <PanelError error=\{q\.error\} onRetry=\{\(\) => \{ void q\.refetch\(\); \}\} \/>;\s*if \(!q\.data\) return null;\s*if \(!q\.data\.enabled\)/);
    expect(src).toMatch(/q\.isError && !q\.data\) return <PanelError error=\{q\.error\} onRetry=\{\(\) => \{ void q\.refetch\(\); \}\} \/>;\s*if \(!q\.data\) return null;\s*return \(\s*<section aria-labelledby="tpv-consolidado"/);
  });
  it("ventas de caja: PanelError con reintento y habilitaciones de dinero intactas", () => {
    expect(src).toMatch(/sales\.isError && !sales\.data && <PanelError error=\{sales\.error\} onRetry=\{\(\) => \{ void sales\.refetch\(\); \}\} \/>/);
    expect(src).toContain('disabled={reason.trim().length < 5 || req.isPending}');
    expect(src).toContain('{s.status === "paid" && !pendingSale.has(s.id) && <TpvReturnRequestButton');
  });
});
