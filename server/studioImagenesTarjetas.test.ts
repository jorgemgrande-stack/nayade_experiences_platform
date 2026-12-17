/** ST-06: tarjetas, diapositivas y carrusel usan la misma regla al cambiar la foto. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
const s = fs.readFileSync(path.join(__dirname, "../client/src/components/admin/studio/Inspector.tsx"), "utf8");
describe("imágenes de elementos de lista", () => {
  it("tarjetas y diapositivas pasan por changeImage con su altKey", () => {
    expect(s).toContain('sub.kind === "image" && k === sub.key && typeof v === "string"');
    expect(s).toContain("changeImage(item as unknown as Record<string, unknown>, k, v, sub.altKey)");
  });
  it("carrusel (fotos y portadas de vídeo) también", () => {
    expect(s).toContain("onChange={(url) => replace(key, siteRelativeFileUrl(url))}");
    expect((s.match(/onChange=\{\(url\) => replace\(key, siteRelativeFileUrl\(url\)\)\}/g) ?? []).length).toBe(2);
  });
});
