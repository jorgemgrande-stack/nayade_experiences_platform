/**
 * Elephant Studio: vista previa de «Importar HTML». Analiza el HTML (sin ejecutarlo ni cargar nada), valida en
 * servidor cada bloque resultante con las mismas reglas que el guardado y devuelve lo que se guardaría tal cual.
 */
import { importHtml, type ImportItem, type ImportResult } from "../shared/studio/htmlImport";
import { normalizeBlocks, PageBlocksError } from "./_core/pageBlocks";
import type { PageBlock } from "../shared/pageBlocks";

export interface HtmlImportPreview extends Omit<ImportResult, "blocks"> { blocks: PageBlock[] }

export function previewHtmlImport(html: string, opts: { baseUrl?: string; mode: "page" | "section" }): HtmlImportPreview {
  const r = importHtml(html, opts);
  const items: ImportItem[] = [...r.items];
  const kept: PageBlock[] = [];
  // Cada bloque se valida por separado: uno inválido no tumba la importación, pero se avisa de cuál y por qué
  const dropped: number[] = [];
  r.blocks.forEach((b, i) => {
    try {
      kept.push(normalizeBlocks([b])[0]);
    } catch (e) {
      dropped.push(i);
      items.push({ level: "replace", at: i, source: b.type, message: `Bloque no válido, no se importa: ${e instanceof PageBlocksError ? e.message : "no se pudo validar"}` });
    }
  });
  // Las posiciones de los avisos siguen a los bloques que se conservan; los de un bloque descartado pasan al documento
  const fixed = items.map((i) => (i.at === null ? i : dropped.includes(i.at) && !i.before ? { ...i, at: null } : { ...i, at: i.at - dropped.filter((d) => d < i.at!).length }));
  return { ...r, blocks: kept, items: fixed };
}
