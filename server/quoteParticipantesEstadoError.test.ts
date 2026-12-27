/**
 * Contrato de presentación: si falla la lista de participantes de un presupuesto se muestra PanelError con
 * reintento y no se ofrece «Añadir» hasta que haya una lectura válida (evita superar las plazas).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n");

describe("QuoteParticipantsManager: estado de error", () => {
  const src = read("client/src/pages/admin/learning/QuoteParticipants.tsx");
  it("muestra PanelError con reintento si falla la lista", () => {
    expect(src).toContain("const unreadable = q.isError && !q.data;");
    expect(src).toMatch(/unreadable && <PanelError error=\{q\.error\} onRetry=\{\(\) => \{ void q\.refetch\(\); \}\} \/>/);
  });
  it("no ofrece Añadir sin lectura válida", () => {
    expect(src).toContain("{!full && !unreadable && q.data && (");
  });
});
