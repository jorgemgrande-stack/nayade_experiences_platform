import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (p: string) => fs.readFileSync(path.join(__dirname, p), "utf8");
const PAGE = read("../client/src/pages/admin/help/SupportTicketsPage.tsx");

describe("archivos «Sin analizar» en el panel de la empresa", () => {
  it("se identifican como «Sin analizar» y la descarga solo sale del diálogo de aviso; nunca se tratan como disponibles", () => {
    expect(PAGE).toContain('a.scan === "unscanned" ? (');
    expect(PAGE).toContain('data-testid="archivo-sin-analizar"');
    expect(PAGE).toMatch(/requestCsvOriginal\(t\("help\.support\.unscannedWarn"\), t\("help\.support\.unscannedConfirm"\), confirmAction, \(\) => download\.mutate\(\{ id, fileId: a\.id, acceptUnscanned: true \}\)\)/);
    expect((PAGE.match(/acceptUnscanned: true/g) ?? []).length).toBe(1); // el único sitio que acepta el aviso es el diálogo
    expect(PAGE).not.toMatch(/download\.mutate\(\{ id, fileId: a\.id, acceptUnscanned: true \}\)\}>/); // ni un clic directo
  });
  it("textos en español y alemán, y el servidor solo reenvía la aceptación explícita", () => {
    for (const l of ["es", "de"]) {
      const h = read(`../shared/i18n/locales/${l}/help.ts`);
      for (const k of ["scan_unscanned", "unscannedWarn", "unscannedConfirm"]) expect(h).toContain(k);
    }
    const r = read("routers/supportRouter.ts");
    expect(r).toContain("acceptUnscanned: z.boolean().optional()");
    expect(r).toContain("acceptUnscanned: input.acceptUnscanned");
    expect(read("commerceClient.ts")).toContain('"ack=unscanned"');
  });
});
