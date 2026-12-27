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
  it("todo campo imagen de una lista con su descripción hermana declara altKey (diapositivas, tarjetas y su reverso)", async () => {
    const { MODULES } = await import("../shared/studio/modules");
    const miss: string[] = [];
    for (const m of Object.values(MODULES) as any[]) for (const f of m.fields ?? []) if (f.kind === "list") {
      const keys = new Set(f.fields.map((x: any) => x.key));
      for (const sub of f.fields) if (sub.kind === "image" && !sub.altKey) {
        const guess = sub.key.replace(/Url$/, "Alt");
        if (keys.has(guess)) miss.push(m.type + "." + sub.key);
      }
    }
    expect(miss).toEqual([]);
  });
});
