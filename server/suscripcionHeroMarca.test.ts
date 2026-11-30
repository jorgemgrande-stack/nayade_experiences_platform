import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { panelPalette } from "../shared/panelTheme";

/**
 * Cabecera de «Suscripción» sin contratación (prueba, prueba finalizada…): usa la marca de la empresa
 * (`--tenant-primary`, subscriptionStage.css) igual que la del centro de suscripción, con texto blanco AA (4,5:1).
 * El contraste se calcula con los porcentajes reales de la hoja de estilos.
 */
const read = (p: string) => readFileSync(path.resolve(import.meta.dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const hero = read("client/src/pages/admin/subscription/SubscriptionHero.tsx");
const css = read("client/src/pages/admin/subscription/subscriptionStage.css");

type Rgb = [number, number, number];
const hex = (h: string): Rgb => [0, 1, 2].map((i) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16) / 255) as Rgb;
const mix = (a: Rgb, b: Rgb, pa: number): Rgb => [0, 1, 2].map((i) => a[i] * pa + b[i] * (1 - pa)) as Rgb;
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clip = (v: number) => Math.min(1, Math.max(0, v));
const luminance = (c: Rgb) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const WHITE: Rgb = [1, 1, 1];

/** `oklch(from c clamp(0.5, l, 0.62) max(c, 0.1) h)` (conversión de Ottosson, recortando fuera de gama). */
function boundedHue(color: string): Rgb {
  const [r, g, b] = hex(color).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const L2 = Math.min(0.62, Math.max(0.5, L));
  const C2 = Math.max(Math.hypot(A, B), 0.1);
  const h = Math.atan2(B, A);
  const [a2, b2] = [C2 * Math.cos(h), C2 * Math.sin(h)];
  const l2 = (L2 + 0.3963377774 * a2 + 0.2158037573 * b2) ** 3;
  const m2 = (L2 - 0.1055613458 * a2 - 0.0638541728 * b2) ** 3;
  const s2 = (L2 - 0.0894841775 * a2 - 1.291485548 * b2) ** 3;
  return [
    4.0767416621 * l2 - 3.3077115913 * m2 + 0.2309699292 * s2,
    -1.2684380046 * l2 + 2.6097574011 * m2 - 0.3413193965 * s2,
    -0.0041960863 * l2 - 0.7034186147 * m2 + 1.707614701 * s2,
  ].map((v) => clip(gam(clip(v)))) as Rgb;
}

/** Cuerpo de la primera regla con ese selector. */
function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`Sin regla ${selector}`);
  return css.slice(start, css.indexOf("\n}", start));
}
const percents = (body: string) => Array.from(body.matchAll(/var\(--bc-hue\) (\d+)%/g), (m) => Number(m[1]) / 100);
const ink = hex(css.match(/--bc-ink: (#[0-9a-f]{6});/)![1]);

// El acento propio de la evidencia, el predeterminado de la plataforma (claro y noche) y los casos extremos
const byDefault = panelPalette({ neutralSite: true, primaryColor: null })!;
const ACCENTS = ["#5e74df", byDefault.light["--primary"], byDefault.dark["--primary"], "#ffff00", "#ffffff", "#000000", "#00ff00", "#00ffff", "#c8a415", "#0b3d2e", "#171d28", "#e5e7eb"];

describe("cabecera de prueba de «Suscripción» con la marca de la empresa", () => {
  it("usa las clases de marca del centro de suscripción y ningún color fijo del escaparate", () => {
    for (const cls of ["bc-hero", "bc-glass", "bc-chip", "bc-cta"]) expect(hero).toContain(cls);
    for (const old of ['data-tone="violet"', "data-tone=", "cx-tone-fallback", "cx-tone-chip", "cx-cta", "sx-glass"]) expect(hero).not.toContain(old);
    // La paleta oscura se conserva: avisos ámbar/verde legibles también en modo claro
    expect(hero).toContain("cx-on-image bc-hero");
  });

  it("la banda y la acción salen de --tenant-primary, que es el color de la empresa o el predeterminado", () => {
    expect(css).toContain("--tenant-primary: var(--primary);");
    expect(css).toContain("oklch(from var(--tenant-primary) clamp(0.5, l, 0.62) max(c, 0.1) h)");
    for (const sel of [".bc-hero", ".bc-chip", ".bc-cta"]) expect(percents(rule(sel)).length).toBeGreaterThan(0);
    expect(byDefault.source).toBe("default");
  });

  it.each(ACCENTS)("texto blanco AA con el acento %s", (accent) => {
    const hue = boundedHue(accent);
    // .bc-hero: [borde, color de fondo, luz superior, luz inferior, tramo con color del degradado base]
    const [, , glow, , base] = percents(rule(".bc-hero"));
    // Punto más claro de la banda: centro de la luz superior sobre el tramo con más color del degradado base
    const brightest = mix(hue, mix(hue, ink, base), glow);
    expect(ratio(WHITE, brightest)).toBeGreaterThanOrEqual(4.5);
    // Panel de cristal (bc-glass: rgba(8,10,18,0.5)) sobre ese mismo punto: textos al 75 % y aviso ámbar
    const glass = mix([8 / 255, 10 / 255, 18 / 255], brightest, 0.5);
    expect(ratio(mix(WHITE, glass, 0.75), glass)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex("#fcd34d"), glass)).toBeGreaterThanOrEqual(4.5);
    // Botón principal: su tramo más claro, también al pasar el ratón
    const cta = mix(hue, ink, Math.max(...percents(rule(".bc-cta"))));
    const hover = Number(css.match(/\.bc-cta:hover \{[^}]*brightness\(([\d.]+)\)/)![1]);
    expect(ratio(WHITE, cta)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(WHITE, cta.map((v) => clip(v * hover)) as Rgb)).toBeGreaterThanOrEqual(4.5);
  });
});
