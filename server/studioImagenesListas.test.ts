/** ST-06 (listas): cambiar la imagen de un elemento de una galería retira su descripción anterior. */
import { describe, expect, it } from "vitest";
import { changeImage } from "../shared/studio/imageMeta";
import fs from "node:fs";
import path from "node:path";

describe("imágenes en listas", () => {
  it("al cambiar la foto de un elemento, la descripción anterior se quita", () => {
    const r = changeImage({ url: "/files/a.png", alt: "Un perro" }, "url", "/files/b.png", "alt");
    expect(r.data).toEqual({ url: "/files/b.png", alt: "" });
    expect(r.removed).toEqual(["alt"]);
  });
  it("el editor de galería usa esa regla al subir una foto", () => {
    const s = fs.readFileSync(path.join(__dirname, "../client/src/components/admin/studio/Inspector.tsx"), "utf8");
    expect(s).toContain("onChange={(url) => replace(key, siteRelativeFileUrl(url))}");
  });
});
