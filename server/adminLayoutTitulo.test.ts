import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import es from "../shared/i18n/locales/es/shell";
import de from "../shared/i18n/locales/de/shell";

const ROOT = path.resolve(__dirname, "../client/src");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const layout = read("components/AdminLayout.tsx");

/** Cierre de importaciones locales (2 niveles) de un fichero: ¿alcanza algún <h1>? */
function resolveImp(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const c of [`${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts")]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}
function reachesH1(file: string, seen = new Set<string>(), depth = 0): boolean {
  if (seen.has(file) || depth > 2 || file.endsWith("AdminLayout.tsx")) return false;
  seen.add(file);
  const src = fs.readFileSync(file, "utf8");
  if (/<h1[\s>]/.test(src)) return true;
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
    const d = resolveImp(file, m[1]);
    if (d && !/components[\\/]ui[\\/]/.test(d) && reachesH1(d, seen, depth + 1)) return true;
  }
  return false;
}
function walk(d: string): string[] {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".tsx") ? [path.join(d, e.name)] : []));
}

describe("AdminLayout: un único h1 por página, de forma determinista", () => {
  it("la barra no decide por el DOM: sin MutationObserver, consultas de h1 ni estado dependiente del render", () => {
    expect(layout).not.toMatch(/MutationObserver|pageHasH1|setMainEl|mainRef|querySelector\("h1/);
  });

  it("el encabezado de la barra depende solo de la prop síncrona titleAsHeading (por defecto, párrafo)", () => {
    expect(layout).toMatch(/titleAsHeading = false/);
    expect(layout).toMatch(/titleAsHeading\s*\?\s*<h1 id="panel-page-title"[^>]*>\{title\}<\/h1>\s*:\s*<p id="panel-page-title"[^>]*>\{title\}<\/p>/);
    expect(layout).toContain('aria-labelledby={title ? "panel-page-title" : undefined}');
  });

  it("toda pantalla con AdminLayout trae un h1 propio (a ≤2 niveles) o declara titleAsHeading; no hay duplicados declarados", () => {
    const sinH1: string[] = [];
    const conFlag: string[] = [];
    for (const f of walk(ROOT)) {
      const src = fs.readFileSync(f, "utf8");
      if (!/<AdminLayout[\s>]/.test(src) || f.endsWith("AdminLayout.tsx")) continue;
      const rel = f.slice(ROOT.length + 1).split(path.sep).join("/");
      if (/<AdminLayout[^>]*\btitleAsHeading\b/.test(src)) { conFlag.push(rel); continue; }
      if (!reachesH1(f)) sinH1.push(rel);
    }
    expect(sinH1, `pantallas sin h1 que no declaran titleAsHeading:\n${sinH1.join("\n")}`).toEqual([]);
    expect(conFlag.sort()).toEqual(["components/admin/AdminGateScreen.tsx"]);
    expect(reachesH1(path.join(ROOT, "components/admin/AdminGateScreen.tsx"))).toBe(false);
  });

  it("las rutas de la línea base de #1113 (Facturas/CRM, Menús, Módulos de portada) traen su h1 propio y la barra ya no lo duplica", () => {
    for (const rel of ["pages/admin/crm/CRMDashboard.tsx", "pages/admin/cms/MenusManager.tsx", "pages/admin/cms/HomeModulesManager.tsx"]) {
      expect(layout).not.toContain(rel);
      expect(reachesH1(path.join(ROOT, rel)), rel).toBe(true);
      expect(read(rel)).not.toMatch(/<AdminLayout[^>]*titleAsHeading/);
    }
  });

  it("Studio tiene un único h1 (solo lectores de pantalla) en su cabecera", () => {
    const studio = read("pages/admin/studio/StudioPage.tsx");
    expect([...studio.matchAll(/<h1[\s>]/g)].length).toBe(1);
    // Con varios idiomas, el título dice además qué versión está abierta («Portada · Español»)
    expect(studio).toContain('<h1 className="sr-only">{langName ? `${pageTitle} · ${langName}` : pageTitle}</h1>');
  });

  it("el h1 de los shells sigue en el DOM y accesible a 390 px (sr-only, no display:none)", () => {
    expect(read("components/admin/SalesFamilyShell.tsx")).toMatch(/<h1 className="[^"]*max-sm:sr-only"/);
    expect(read("components/admin/SalesFamilyShell.tsx")).not.toMatch(/<h1 className="hidden/);
    expect(read("components/admin/EconomyShell.tsx")).toMatch(/<h1 className="[^"]*max-sm:sr-only"/);
  });
});

describe("AdminLayout: barra superior a 390 px", () => {
  it("el título ocupa el espacio libre, con mínimo razonable, y se parte por palabras (sin break-words ni nowrap)", () => {
    const m = layout.match(/const cls = "([^"]+)"/);
    expect(m?.[1]).toContain("flex-1");
    expect(m?.[1]).toMatch(/min-w-\[6\.5rem\]/);
    expect(m?.[1]).toContain("line-clamp-2");
    expect(m?.[1]).not.toMatch(/break-words|break-all|whitespace-nowrap/);
  });

  it("por debajo de sm tema, ayuda y «Ver sitio web» pasan a un menú con nombre accesible; mantenimiento, idioma y avisos siguen en la barra", () => {
    expect(layout).toMatch(/className="w-9 h-9 max-sm:hidden"\s+onClick=\{toggleTheme\}/);
    expect(layout).toContain("text-xs gap-1.5 max-sm:hidden");
    expect(layout).toContain('aria-label={t("shell.viewSite")} className="max-sm:hidden"');
    expect(layout).toContain('aria-label={t("shell.moreActions")}');
    expect(layout).toContain("<MaintenanceModeControl");
    expect(layout).toContain("<LanguageSelect />");
    expect((es as any).moreActions).toBeTruthy();
    expect((de as any).moreActions).toBeTruthy();
  });
});
