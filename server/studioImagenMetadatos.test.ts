/** ST-06 / ST-23: lo que acompaña a una imagen se va con ella. */
import { describe, expect, it } from "vitest";
import { changeImage } from "../shared/studio/imageMeta";

const image = { url: "/a.jpg", alt: "Un perro", caption: "Mi perro", focusX: "20", focusY: "80", framing: { mobile: { x: 10, y: 10 } }, mobileImageUrl: "/m.jpg", size: "wide" };

describe("imagen y sus metadatos", () => {
  it("quitar: no quedan descripción, pie, encuadre ni foto de móvil; lo demás sigue", () => {
    const r = changeImage(image, "url", "", "alt");
    expect(r.data).toMatchObject({ url: "", alt: "", caption: "", focusX: "50", focusY: "50", size: "wide" });
    expect("framing" in r.data).toBe(false);
    expect("mobileImageUrl" in r.data).toBe(false);
    expect(r.removed.sort()).toEqual(["alt", "caption", "framing", "mobile"]);
  });
  it("quitar y volver a poner: la foto de móvil anterior NO reaparece (ST-23)", () => {
    const back = changeImage(changeImage(image, "url", "", "alt").data, "url", "/b.jpg", "alt");
    expect(back.data).toMatchObject({ url: "/b.jpg", alt: "", caption: "" });
    expect("mobileImageUrl" in back.data).toBe(false);
  });
  it("sustituir por otra: se retira lo de la foto anterior", () => {
    const r = changeImage(image, "url", "/b.jpg", "alt");
    expect(r.data).toMatchObject({ url: "/b.jpg", alt: "", caption: "", focusX: "50" });
    expect(r.removed.length).toBeGreaterThan(0);
  });
  it("la misma imagen no toca nada; un bloque sin metadatos no avisa de nada", () => {
    expect(changeImage(image, "url", "/a.jpg", "alt").data).toBe(image);
    expect(changeImage({ imageUrl: "", imageAlt: "" }, "imageUrl", "/x.jpg", "imageAlt").removed).toEqual([]);
  });
  it("portada: usa su propia clave de descripción", () => {
    const hero = { imageUrl: "/h.jpg", imageAlt: "Playa", mobileImageUrl: "/hm.jpg", framing: { desktop: { x: 1, y: 2 } } };
    const r = changeImage(hero, "imageUrl", "", "imageAlt");
    expect(r.data).toEqual({ imageUrl: "", imageAlt: "" });
  });
});
