import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { STUDIO_DE } from "../shared/i18n/studioLabels";

/**
 * Accesibilidad de los gestores del CMS (Galería, Pases, Menús, Módulos de inicio, Multimedia): un botón que solo lleva un
 * icono necesita nombre accesible (aria-label), porque `title` no lo anuncian todos los lectores de pantalla.
 */
const ROOT = path.resolve(__dirname, "..");
const FILES = [
  "GalleryManager.tsx",
  "HomeModulesManager.tsx",
  "MenusManager.tsx",
  "MultimediaManager.tsx",
  "SlideshowManager.tsx",
].map((f) => path.join("client/src/pages/admin/cms", f));

/** Final de la etiqueta de apertura que empieza en `from`, respetando llaves y comillas (un `=>` no la cierra). */
function openTagEnd(src: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let i = from; i < src.length; i++) {
    const c = src[i];
    if (quote) { if (c === quote && src[i - 1] !== "\\") quote = ""; continue; }
    if (c === '"' || c === "'" || (c === "`" && depth > 0)) { quote = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth === 0 && src[i - 1] !== "=") return i;
  }
  return -1;
}

function iconOnlyButtonsWithoutName(file: string): string[] {
  const src = fs.readFileSync(path.join(ROOT, file), "utf8");
  const bad: string[] = [];
  for (const m of src.matchAll(/<(button|Button)\b/g)) {
    const start = m.index!;
    const end = openTagEnd(src, start);
    if (end < 0) continue;
    const tag = src.slice(start, end + 1);
    if (tag.endsWith("/>")) continue;
    const close = src.indexOf(`</${m[1]}>`, end);
    if (close < 0) continue;
    const body = src.slice(end + 1, close);
    // Sin texto visible: se quitan etiquetas y expresiones `{…}` que solo contienen iconos
    const text = body
      .replace(/<[A-Z][A-Za-z0-9]*\b[^>]*\/>/g, "")
      .replace(/\{[^{}]*\}/g, (expr) => (/<[A-Z]/.test(expr) || !/[A-Za-z]/.test(expr) ? "" : "x"))
      .replace(/<[^>]+>/g, "")
      .trim();
    if (text) continue;
    if (!/aria-label=|aria-labelledby=/.test(tag)) {
      const line = src.slice(0, start).split("\n").length;
      bad.push(`${path.basename(file)}:${line}`);
    }
  }
  return bad;
}

describe("gestores del CMS: botones de solo icono con nombre accesible", () => {
  it("ningún botón de solo icono se queda sin aria-label", () => {
    const bad = FILES.flatMap(iconOnlyButtonsWithoutName);
    expect(bad, `botones sin nombre accesible:\n${bad.join("\n")}`).toEqual([]);
  });

  it("las etiquetas nuevas tienen traducción alemana", () => {
    for (const k of ["Limpiar búsqueda", "Cambiar a vista de lista", "Cambiar a vista de cuadrícula", "Mover arriba", "Mover abajo", "Quitar imagen"]) {
      expect(STUDIO_DE[k], k).toBeTruthy();
    }
  });

  it("los interruptores (Switch) de Menús llevan nombre accesible y su traducción DE", () => {
    const src = fs.readFileSync(path.join(ROOT, "client/src/pages/admin/cms/MenusManager.tsx"), "utf8");
    // Hasta el cierre del elemento: las funciones de sus propiedades llevan «=>», que no cierra la etiqueta
    const tags = [...src.matchAll(/<Switch\b[\s\S]*?\/>/g)].map((m) => m[0]);
    expect(tags.length).toBeGreaterThanOrEqual(2);
    for (const t of tags) expect(t, t).toMatch(/aria-label=/);
    expect(STUDIO_DE["Activo"]).toBeTruthy();
  });
});
