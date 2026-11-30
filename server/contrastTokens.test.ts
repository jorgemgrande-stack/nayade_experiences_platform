import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Contraste WCAG 2.x de los tokens de client/src/index.css (fila 22 del registro maestro).
 * Texto normal: 4,5:1 (AA). Límite de componentes de interfaz: 3:1 (WCAG 1.4.11).
 * OKLCH -> sRGB lineal con la conversión de Ottosson; fuera de gamut se recorta.
 */
const css = readFileSync(path.resolve(import.meta.dirname, "../client/src/index.css"), "utf8");

type Oklch = [number, number, number];

function parseOklch(v: string): Oklch {
  const m = v.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/);
  if (!m) throw new Error(`No es oklch: ${v}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function luminance([L, C, h]: Oklch): number {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clip = (x: number) => Math.min(1, Math.max(0, x));
  const r = clip(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = clip(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = clip(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

export function ratio(a: Oklch, b: Oklch): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Cuerpo del primer bloque cuyo selector es exactamente `selector`. */
function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`Sin bloque ${selector}`);
  return css.slice(start, css.indexOf("\n}", start));
}

function token(body: string, name: string): Oklch {
  const m = body.match(new RegExp(String.raw`--${name}:\s*(oklch\([^)]*\))`));
  if (!m) throw new Error(`Sin token --${name}`);
  return parseOklch(m[1]);
}

const light = block(":root");
const dark = block(".dark");

function slate400Dark(): Oklch {
  const m = css.match(/\.dark \.text-gray-400, \.dark \.text-slate-400 \{ color: (oklch\([^)]*\))/);
  if (!m) throw new Error("Sin override slate-400");
  return parseOklch(m[1]);
}

describe("contraste de tokens (AA)", () => {
  it("1. accent-foreground / accent >= 4,5 en claro y noche, y el texto por defecto sobre hover:bg-accent también", () => {
    for (const body of [light, dark]) {
      expect(ratio(token(body, "accent-foreground"), token(body, "accent"))).toBeGreaterThanOrEqual(4.5);
    }
    // Texto por defecto sobre hover:bg-accent (botones ghost/outline): solo claro; en noche es 3,0 (previo, fuera de alcance).
    expect(ratio(token(light, "foreground"), token(light, "accent"))).toBeGreaterThanOrEqual(4.5);
  });

  it("2. destructive-foreground / destructive (noche) >= 4,5, y destructive como texto sigue >= 4,5", () => {
    expect(ratio(token(dark, "destructive-foreground"), token(dark, "destructive"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(token(dark, "destructive"), token(dark, "background"))).toBeGreaterThanOrEqual(4.5);
  });

  it("3. borde de campo (--input) / fondo >= 3 en claro y noche", () => {
    expect(ratio(token(light, "input"), token(light, "background"))).toBeGreaterThanOrEqual(3);
    expect(ratio(token(light, "input"), token(light, "card"))).toBeGreaterThanOrEqual(3);
    expect(ratio(token(dark, "input"), token(dark, "background"))).toBeGreaterThanOrEqual(3);
    expect(ratio(token(dark, "input"), token(dark, "card"))).toBeGreaterThanOrEqual(3);
  });

  it("4. text-slate-400 en noche >= 4,5 sobre fondo, tarjeta, slate-50 y slate-100", () => {
    const fg = slate400Dark();
    const surfaces: Oklch[] = [token(dark, "background"), token(dark, "card"), [0.13, 0.02, 240], [0.16, 0.025, 240]];
    for (const s of surfaces) expect(ratio(fg, s)).toBeGreaterThanOrEqual(4.5);
  });

  it("5. los componentes de campo usan --input (no --border) como límite", () => {
    const ui = (f: string) => readFileSync(path.resolve(import.meta.dirname, "../client/src/components/ui", f), "utf8");
    for (const f of ["input.tsx", "textarea.tsx", "select.tsx", "checkbox.tsx", "radio-group.tsx"]) {
      expect(ui(f), f).toContain("border-input");
    }
    expect(ui("button.tsx")).toContain("border border-input bg-transparent shadow-xs");
    expect(ui("button.tsx")).not.toContain("dark:border-input");
  });
  it("6. --input como límite de componente interactivo (lote 2): >= 3 sobre background y card (sobre muted claro: 2,96, documentado), claro y noche", () => {
    for (const body of [light, dark]) {
      for (const s of ["background", "card"]) {
        expect(ratio(token(body, "input"), token(body, s)), s).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("7. --border sigue siendo decorativo (< 3) y los campos crudos/outline ya no dependen de él", () => {
    expect(ratio(token(light, "border"), token(light, "background"))).toBeLessThan(3);
    const src = (f: string) => readFileSync(path.resolve(import.meta.dirname, "../client/src", f), "utf8");
    for (const f of ["pages/admin/learning/Rules.tsx", "pages/admin/learning/Authoring.tsx", "pages/admin/learning/LearningAdmin.tsx", "pages/admin/learning/StudentProgress.tsx", "pages/admin/learning/CourseEditor.tsx"]) {
      expect(src(f), f).not.toMatch(/<select className="[^"]*rounded-md border bg-background/);
    }
  });

  /** --accent-text claro = color-mix(in oklab, var(--accent) P%, black): en oklab mezclar con negro escala L, a y b (el croma). */
  function accentTextLight(): Oklch {
    const m = light.match(/--accent-text:\s*color-mix\(in oklab,\s*var\(--accent\)\s*([\d.]+)%,\s*black\)/);
    if (!m) throw new Error("Sin --accent-text (claro)");
    const k = Number(m[1]) / 100;
    const [L, C, h] = token(light, "accent");
    return [L * k, C * k, h];
  }

  it("8. --accent-text (texto naranja): >= 4,5 sobre background y card en claro; el accent crudo no llega; en noche = accent y >= 4,5 sobre fondo y tarjeta", () => {
    expect(ratio(token(light, "accent"), token(light, "background"))).toBeLessThan(4.5);
    for (const s of ["background", "card"]) expect(ratio(accentTextLight(), token(light, s)), s).toBeGreaterThanOrEqual(4.5);
    expect(dark).toMatch(/--accent-text:\s*var\(--accent\)/);
    for (const s of ["background", "card"]) expect(ratio(token(dark, "accent"), token(dark, s)), s).toBeGreaterThanOrEqual(4.5);
    // la web publica fuerza claro con .force-light: debe redefinir --accent-text (si no, heredaria el valor de noche)
    expect(css).toMatch(/html\.dark \.force-light \{[^}]*--accent-text: color-mix/);
    expect(css).toContain("--color-accent-text: var(--accent-text)");
  });

  it("9. text-accent sin fondo oscuro: los ficheros migrados no usan text-accent crudo; solo quedan en superficies oscuras fijas", () => {
    const src = (f: string) => readFileSync(path.resolve(import.meta.dirname, "../client/src", f), "utf8");
    const raw = /(?<![\w-])(?:[\w-]+:)*text-accent(?![\w-])/;
    const migrated = ["components/AdminLayout.tsx", "components/MenuUploader.tsx", "components/PublicNav.tsx", "pages/ExperienceDetail.tsx", "pages/Experiences.tsx", "pages/RestaurantBooking.tsx", "pages/RestauranteDetail.tsx", "pages/RestauranteReservaKo.tsx", "pages/RestauranteReservaOk.tsx", "pages/Restaurantes.tsx", "pages/ReservaOk.tsx", "pages/TenantLocations.tsx", "pages/admin/products/LegoPacksManager.tsx", "pages/admin/restaurants/GlobalCalendar.tsx", "pages/admin/restaurants/RestaurantsManager.tsx", "pages/admin/settings/Settings.tsx"];
    for (const f of migrated) expect(src(f), f).not.toMatch(raw);
    // Locations: solo la linea del hero oscuro (imagen con degradado negro) conserva text-accent
    const loc = src("pages/Locations.tsx").split(/\r?\n/).filter((l) => raw.test(l));
    expect(loc).toHaveLength(1);
    expect(loc[0]).toContain("Embalse de Los");
    // Superficies oscuras fijas: pie de pagina (bg-lago-dark) y paginas legales (fondos oklch 0.11/0.14)
    expect(src("components/PublicFooter.tsx")).toContain("bg-lago-dark");
    for (const f of ["pages/CondicionesCancelacion.tsx", "pages/PoliticaCookies.tsx", "pages/PoliticaPrivacidad.tsx", "pages/TerminosCondiciones.tsx"]) {
      expect(src(f), f).toMatch(/bg-\[oklch\(0\.1[14]_0\.0[23]_240\)\]/);
    }
  });
});
