import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const src = fs.readFileSync(path.resolve(__dirname, "../client/src/components/AdminLayout.tsx"), "utf8");

describe("AdminLayout: título de la barra superior", () => {
  it("solo es h1 cuando el contenido no trae el suyo (un h1 por página)", () => {
    expect(src).toMatch(/pageHasH1\s*\?\s*<div data-topbar-title/);
    expect(src).toMatch(/:\s*<h1 data-topbar-title/);
    expect(src).toContain('el.querySelector("h1")');
    expect(src).toContain("<main ref={mainRef}");
  });
  it("a 390 px el título se parte en dos líneas y conserva el texto completo en title", () => {
    const m = src.match(/const cls = "([^"]+)"/);
    expect(m?.[1]).toContain("line-clamp-2");
    expect(m?.[1]).toContain("break-words");
    expect(m?.[1]).not.toContain("whitespace-nowrap");
    expect(src).toMatch(/data-topbar-title="" title=\{title\}/);
  });
});
