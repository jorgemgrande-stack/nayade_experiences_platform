/**
 * Contrato de presentación: si la consulta de la que depende el contenido falla, los modales y la lista de Anulaciones
 * del CRM muestran PanelError con reintento en vez de spinner infinito, modal en blanco o lista vacía.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");
const base = "client/src/pages/admin/crm/";

const modales = [
  "CancellationDetailModal.tsx",
  "modals/LeadDetailModal.tsx",
  "modals/LeadEditModal.tsx",
  "modals/QuoteDetailModal.tsx",
  "modals/QuoteEditModal.tsx",
  "modals/ReservationDetailModal.tsx",
  "CancellationsManager.tsx",
];

describe("CRM: estado de error en modales y Anulaciones", () => {
  for (const f of modales) {
    it(`${f} trata isError con PanelError y reintento`, () => {
      const src = read(base + f);
      expect(src).toContain('import { PanelError } from "@/components/admin/PanelStates"');
      expect(src).toMatch(/const \{ data, isLoading, isError, error, refetch \} = trpc\./);
      expect(src).toMatch(/isError[\s\S]{0,600}<PanelError error=\{error\} onRetry=\{\(\) => \{ void refetch\(\); \}\} \/>/);
    });
  }
});
