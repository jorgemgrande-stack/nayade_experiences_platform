import { describe, expect, it } from "vitest";
import { createBlock, defaultBlockData, type PageBlock } from "../shared/pageBlocks";
import { crumbsOwnerId, hasOwnCrumbs } from "../shared/studio/crumbsBlock";
import { prePublishIssues } from "../shared/studio/prePublish";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";

const hero = (extra: Record<string, unknown>) => ({ id: "h1", type: "hero", data: { ...defaultBlockData("hero"), ...extra } }) as unknown as PageBlock;

describe("Migas de pan en bloques y cabecera", () => {
  it("la cabecera sin el campo (o en «No») no guarda ninguna clave: las páginas existentes no cambian", () => {
    for (const extra of [{}, { crumbs: "off", crumbsSeparator: "chevron" }]) {
      const data = normalizeBlocks([hero(extra)])[0].data as Record<string, unknown>;
      expect("crumbs" in data).toBe(false);
      expect("crumbsSeparator" in data).toBe(false);
    }
  });

  it("guarda la cabecera con migas y el separador elegido; lo inventado se descarta", () => {
    expect(normalizeBlocks([hero({ crumbs: "on", crumbsSeparator: "slash" })])[0].data).toMatchObject({ crumbs: "on", crumbsSeparator: "slash" });
    expect("crumbs" in (normalizeBlocks([hero({ crumbs: "<script>" })])[0].data as object)).toBe(false);
    expect(normalizeBlocks([{ id: "m", type: "breadcrumbs", data: { separator: "x", texto: "libre" } }] as never)[0].data).toEqual({ separator: "chevron" });
  });

  it("las migas no añaden texto al resumen para buscadores", () => {
    expect(blocksToHtml([createBlock("breadcrumbs")])).toBe("");
  });

  it("una sola dueña, también dentro de una sección o de un bloque global; las ventanas no cuentan", () => {
    expect(hasOwnCrumbs([hero({})])).toBe(false);
    expect(crumbsOwnerId([hero({ crumbs: "on" }), createBlock("breadcrumbs")])).toBe("h1");
    const inner = { id: "m1", type: "breadcrumbs", data: {} };
    expect(crumbsOwnerId([{ id: "s", type: "section", data: { columns: [{ blocks: [] }, { blocks: [inner] }] } }])).toBe("m1");
    expect(crumbsOwnerId([{ id: "g", type: "global_ref", data: { resolved: [inner] } }])).toBe("m1");
    expect(crumbsOwnerId([{ id: "v", type: "modal", data: { columns: [{ blocks: [inner] }] } }])).toBeNull();
  });

  it("antes de publicar avisa si las migas están ocultas en algún dispositivo", () => {
    const b = { ...createBlock("breadcrumbs"), style: { hideOn: ["mobile"] } } as unknown as PageBlock;
    expect(prePublishIssues([b]).map((i) => i.message)).toContain("Las migas de este bloque están ocultas en algún dispositivo: ahí la página no tendrá migas.");
  });
});
