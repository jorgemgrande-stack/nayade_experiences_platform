import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import es from "../shared/i18n/locales/es/shell";
import de from "../shared/i18n/locales/de/shell";

const src = fs.readFileSync(path.resolve(__dirname, "../client/src/components/AdminLayout.tsx"), "utf8");

describe("AdminLayout: título de la barra superior", () => {
  it("solo es h1 cuando el contenido no trae el suyo (un h1 por página)", () => {
    expect(src).toMatch(/pageHasH1\s*\?\s*<div data-topbar-title/);
    expect(src).toMatch(/:\s*<h1 data-topbar-title/);
  });

  it("el observer se engancha cuando main aparece (ref de callback en estado) y sigue activo, sin carrera con el primer render", () => {
    expect(src).toContain("<main ref={setMainEl}");
    expect(src).not.toContain("mainRef");
    expect(src).toMatch(/useEffect\(\(\) => \{\s*if \(!mainEl\)[\s\S]*?\}, \[mainEl\]\)/);
    expect(src).toContain("observe(mainEl, { childList: true, subtree: true })");
  });

  it("un h1 dentro de un diálogo no cuenta como h1 de la página", () => {
    expect(src).toContain("closest('[role=\"dialog\"],[role=\"alertdialog\"],[aria-modal=\"true\"]')");
  });

  it("a 390 px el título ocupa el espacio libre y se parte por palabras, sin break-words ni nowrap", () => {
    const m = src.match(/const cls = "([^"]+)"/);
    expect(m?.[1]).toContain("flex-1");
    expect(m?.[1]).toContain("line-clamp-2");
    expect(m?.[1]).not.toContain("break-words");
    expect(m?.[1]).not.toContain("whitespace-nowrap");
    expect(src).toMatch(/data-topbar-title="" title=\{title\}/);
  });

  it("por debajo de sm tema, ayuda y «Ver sitio web» pasan a un menú con nombre accesible", () => {
    expect(src).toMatch(/className="w-9 h-9 max-sm:hidden"\s+onClick=\{toggleTheme\}/);
    expect(src).toContain("text-xs gap-1.5 max-sm:hidden");
    expect(src).toContain('aria-label={t("shell.viewSite")} className="max-sm:hidden"');
    expect(src).toContain('aria-label={t("shell.moreActions")}');
    expect((es as any).moreActions).toBeTruthy();
    expect((de as any).moreActions).toBeTruthy();
  });
});
