import { describe, expect, it } from "vitest";
import { sanitizeSvg, svgDataUri } from "../shared/studio/svgSafe";

const OK = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/></svg>';

describe("ES-013 saneado de SVG propios", () => {
  it("un icono normal pasa y queda reconstruido", () => {
    const r = sanitizeSvg(OK);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.svg).toContain('viewBox="0 0 24 24"');
      expect(r.svg).toContain('stroke="currentColor"');
      expect(r.svg).not.toMatch(/width="24"/);
    }
  });
  it("sin viewBox usa width y height; sin ninguno, lo rechaza", () => {
    const a = sanitizeSvg('<svg width="10" height="20"><rect x="0" y="0" width="5" height="5"/></svg>');
    expect(a.ok && a.svg).toContain('viewBox="0 0 10 20"');
    expect(sanitizeSvg("<svg><rect/></svg>").ok).toBe(false);
  });
  const evil: Array<[string, string]> = [
    ["script", '<svg viewBox="0 0 1 1"><script>alert(1)</script><path d="M0 0"/></svg>'],
    ["onload", '<svg viewBox="0 0 1 1" onload="alert(1)"><path d="M0 0" onclick="x()"/></svg>'],
    ["foreignObject", '<svg viewBox="0 0 1 1"><foreignObject><div>x</div></foreignObject><path d="M0 0"/></svg>'],
    ["a href js", '<svg viewBox="0 0 1 1"><a href="javascript:alert(1)"><path d="M0 0"/></a></svg>'],
    ["image externa", '<svg viewBox="0 0 1 1"><image href="https://evil.example/x.png"/><path d="M0 0"/></svg>'],
    ["use externo", '<svg viewBox="0 0 1 1"><use href="https://evil.example/s.svg#a"/><path d="M0 0"/></svg>'],
    ["style con url", '<svg viewBox="0 0 1 1"><style>@import url(https://evil.example/x.css)</style><path d="M0 0" style="fill:url(https://evil.example/x)"/></svg>'],
    ["fill con url externa", '<svg viewBox="0 0 1 1"><path d="M0 0" fill="url(https://evil.example/x)"/></svg>'],
    ["animate", '<svg viewBox="0 0 1 1"><path d="M0 0"><animate attributeName="href" values="javascript:alert(1)"/></path></svg>'],
    ["set", '<svg viewBox="0 0 1 1"><a><set attributeName="onmouseover" to="alert(1)"/></a><path d="M0 0"/></svg>'],
  ];
  for (const [name, svg] of evil) {
    it(`neutraliza ${name}`, () => {
      const r = sanitizeSvg(svg);
      if (r.ok) {
        expect(r.svg.replace(/xmlns="[^"]*"/, "")).not.toMatch(/script|onload|onclick|foreignObject|javascript|https?:|<image|<style|<animate|<set|<a[\s>]|@import|url\((?!#)/i);
      }
    });
  }
  it("rechaza doctype, entidades, CDATA, instrucciones, marcas rotas, desbalanceo y varios svg", () => {
    expect(sanitizeSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 1 1"><path d="M0 0"/></svg>').ok).toBe(false);
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"><![CDATA[x]]><path d="M0 0"/></svg>').ok).toBe(false);
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"><?php x ?><path d="M0 0"/></svg>').ok).toBe(false);
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"><path d="M0 0"></svg>').ok).toBe(false);
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg><svg viewBox="0 0 1 1"><path d="M0 0"/></svg>').ok).toBe(false);
    expect(sanitizeSvg("<div>hola</div>").ok).toBe(false);
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"><path d="M0 0" fill="&#x6A;avascript:1"/></svg>').ok).toBe(true); // el atributo se descarta
    const r = sanitizeSvg('<svg viewBox="0 0 1 1"><path d="M0 0" fill="&#x6A;avascript:1"/></svg>');
    expect(r.ok && r.svg).not.toContain("&#");
  });
  it("admite referencias internas (degradados y use #id)", () => {
    const r = sanitizeSvg('<svg viewBox="0 0 1 1"><defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient></defs><rect width="1" height="1" fill="url(#g)"/><use href="#g"/></svg>');
    expect(r.ok && r.svg).toContain("url(#g)");
    expect(r.ok && r.svg).toContain('href="#g"');
  });
  it("límites: tamaño, anidado y sin formas", () => {
    expect(sanitizeSvg(`<svg viewBox="0 0 1 1"><path d="${"M0 0".repeat(6000)}"/></svg>`).ok).toBe(false);
    expect(sanitizeSvg('<svg viewBox="0 0 1 1"><title>hola</title></svg>').ok).toBe(false);
    expect(sanitizeSvg(`<svg viewBox="0 0 1 1">${"<g>".repeat(14)}<path d="M0 0"/>${"</g>".repeat(14)}</svg>`).ok).toBe(false);
    expect(sanitizeSvg(undefined).ok).toBe(false);
  });
  it("data URI: pinta con el color elegido y solo acepta #rrggbb", () => {
    const r = sanitizeSvg(OK);
    if (!r.ok) throw new Error("no ok");
    expect(decodeURIComponent(svgDataUri(r.svg, "#ff0000"))).toContain('stroke="#ff0000"');
    expect(decodeURIComponent(svgDataUri(r.svg, "red;x"))).toContain("currentColor");
    expect(svgDataUri(r.svg)).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
  });
});

import { normalizeBlocks } from "./_core/pageBlocks";

describe("ES-013 en los bloques (se sanea al guardar)", () => {
  const good = '<svg viewBox="0 0 24 24" onload="x()"><script>1</script><path d="M0 0h24v24H0z" fill="currentColor"/></svg>';
  const evil = '<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>';
  it("bloque Icono: guarda la versión reconstruida y descarta lo peligroso", () => {
    const [ok] = normalizeBlocks([{ id: "a1", type: "icon", data: { icon: "star", svg: good } }]) as Array<{ data: { svg?: string; icon: string } }>;
    expect(ok.data.svg).toContain("<path");
    expect(ok.data.svg).not.toMatch(/script|onload/);
    const [bad] = normalizeBlocks([{ id: "a2", type: "icon", data: { icon: "star", svg: evil } }]) as Array<{ data: { svg?: string; icon: string } }>;
    expect(bad.data.svg ?? "").toBe("");
    expect(bad.data.icon).toBe("star");
  });
  it("Ventajas: cada elemento puede traer su icono propio", () => {
    const [b] = normalizeBlocks([{ id: "f1", type: "features", data: { title: "t", intro: "", columns: "3", items: [{ icon: "check", title: "A", text: "x", linkLabel: "", linkUrl: "", svg: good }, { icon: "check", title: "B", text: "y", linkLabel: "", linkUrl: "", svg: evil }] } }]) as Array<{ data: { items: Array<{ svg?: string }> } }>;
    expect(b.data.items[0].svg).toContain("<path");
    expect(b.data.items[1].svg ?? "").toBe("");
  });
});
