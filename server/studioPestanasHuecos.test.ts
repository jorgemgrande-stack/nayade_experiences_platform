import { describe, expect, it } from "vitest";
import { innerGeometryCss, normalizeInnerGeometry } from "../shared/studio/innerGeometry";

const px = (v: number) => ({ v, u: "px" as const });

describe("026: huecos entre selector, panel, imagen y texto de las pestañas", () => {
  it("sin ellos no se emite ninguna regla de separación", () => {
    const css = innerGeometryCss("tabs", "t1", { desktop: { geo: { content: { maxW: { kind: "len", len: px(900) } } } } });
    expect(css).not.toContain("gap");
    expect(css).not.toContain("padding-top");
  });
  it("selector y panel: rejilla al lado y relleno del panel cuando van uno encima de otro", () => {
    const geo = normalizeInnerGeometry({ content: { gapX: px(42), gapY: px(12) } });
    const css = innerGeometryCss("tabs", "t1", { desktop: { geo } });
    expect(css).toContain('[data-lay="t1"] [data-geo="content"]>div{column-gap:42px!important;row-gap:12px!important}');
    expect(css).toContain('>[role="tablist"]+div>[role="tabpanel"]{padding-top:12px!important}');
    expect(css).toContain('>div:has(+[role="tablist"])>[role="tabpanel"]{padding-bottom:12px!important}');
  });
  it("imagen y texto del panel", () => {
    const css = innerGeometryCss("tabs", "t1", { mobile: { geo: { items: { gapX: px(28), gapY: px(8) } } } });
    expect(css).toContain('[data-tab-box] [data-geo="pad"]');
    expect(css).toContain("column-gap:28px!important");
    expect(css).toContain(".space-y-3>*:not(:last-child){margin-top:0!important;margin-bottom:8px!important}");
  });
});
