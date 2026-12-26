import { PDFDocument, StandardFonts } from "pdf-lib";
import { expect, it } from "vitest";
import { PdfExtractor } from "./extractors";

/** PDF sintético generado en memoria con pdf-lib: comprueba que `pdf-parse` carga y extrae sin tocar disco ni red. */
it("PdfExtractor con pdf-parse real extrae texto de un PDF sintético", async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  page.drawText("Horario de apertura: lunes a viernes de nueve a cinco.", { x: 5, y: 100, size: 8, font: await doc.embedFont(StandardFonts.Helvetica) });
  const { text } = await new PdfExtractor().extract(Buffer.from(await doc.save()));
  expect(text).toContain("Horario de apertura");
}, 30_000);
