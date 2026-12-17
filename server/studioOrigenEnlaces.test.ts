import { describe, expect, it } from "vitest";
import { linkOrigins } from "../shared/studio/linkOrigins";
import { STUDIO_DE } from "../shared/i18n/studioLabels";

const base = { header: [], footer: [], ctaOn: false, ctaLabel: "", ctaUrl: "", contactAuto: true, phone: null, headerPhone: "false", footerContact: true, footerPhone: true, poweredBy: null, social: [] };
describe("Origen de los enlaces (ST-25)", () => {
  it("añade Contacto automático salvo que el menú ya lo tenga", () => {
    expect(linkOrigins(base).some((l) => l.source === "autoContact")).toBe(true);
    const r = linkOrigins({ ...base, header: [{ label: "Kontakt", url: "/kontakt", parentId: null, isActive: true }] });
    expect(r.some((l) => l.source === "autoContact")).toBe(false);
  });
  it("los textos legales automáticos se marcan duplicados si el menú del pie ya los enlaza", () => {
    const r = linkOrigins({ ...base, footer: [{ label: "Impressum", url: "/impressum", parentId: null, isActive: true }] });
    expect(r.find((l) => l.url === "/aviso-legal")?.note).toBe("duplicadoOculto");
    expect(r.find((l) => l.url === "/cookies")?.note).toBeUndefined();
  });
  it("detecta destinos externos (p. ej. un login de otro dominio)", () => {
    const r = linkOrigins({ ...base, footer: [{ label: "Nodo agentes", url: "https://severalcrm.com/login", parentId: null, isActive: true }] });
    expect(r.find((l) => l.label === "Nodo agentes")?.external).toBe(true);
  });
  it("ignora elementos inactivos o sin enlace", () => {
    const r = linkOrigins({ ...base, header: [{ label: "x", url: "/x", parentId: null, isActive: false }, { label: "T", url: null, parentId: null, isActive: true }] });
    expect(r.filter((l) => l.source === "menuHeader")).toHaveLength(0);
  });
});

import { readFileSync, readdirSync } from "node:fs";
import { EDIT_TARGETS } from "../shared/studio/linkOrigins";
describe("Origen de los enlaces: llegar al control de edición (P0)", () => {
  const src = readFileSync("client/src/components/admin/studio/SiteChromeEditor.tsx", "utf8");
  it("cada origen apunta a un control que existe en el editor", () => {
    expect(src).toContain('id="chrome-header-contact"');
    expect(src).toContain('id="chrome-cta-label"');
    expect(src).toContain("id={`chrome-menu-${zone}-add`}");
    expect(src).toContain("id={`chrome-menu-${zone}-${m.id}-label`}");
    expect(src).toContain("id={`chrome-menu-${zone}`}");
    expect(EDIT_TARGETS.legal).toBe("chrome-menu-footer-add");
    expect(EDIT_TARGETS.menuRow("footer", 7)).toBe("chrome-menu-footer-7-label");
  });
  it("cada fila lleva un botón que va al control, y los sociales usan el id del editor de redes", () => {
    expect(src).toContain("goTo(r.target)");
    expect(readFileSync("client/src/components/admin/studio/FooterSocialEditor.tsx", "utf8")).toContain("const id = `social-${r.network}`");
    expect(EDIT_TARGETS.social("x")).toBe("social-x");
  });
  it("todas las filas tienen destino de edición", () => {
    const r = linkOrigins({ ...base, ctaOn: true, ctaLabel: "A", ctaUrl: "/a", header: [{ id: 1, label: "H", url: "/h", parentId: null, isActive: true }], footer: [{ id: 2, label: "F", url: "https://x.com/y", parentId: null, isActive: true }], social: [{ network: "instagram", url: "https://instagram.com/a" }] });
    expect(r.every((l) => !!l.target)).toBe(true);
    expect(r.find((l) => l.label === "F")?.target).toBe("chrome-menu-footer-2-label");
  });
});

describe("Origen de los enlaces: teléfono y powered-by", () => {
  const src = readFileSync("client/src/components/admin/studio/SiteChromeEditor.tsx", "utf8");
  it("el teléfono sale en cabecera y pie según sus interruptores y lleva a ellos y al número", () => {
    const on = linkOrigins({ ...base, phone: "+34 910 000 000", headerPhone: "icon" });
    expect(on.filter((l) => l.source === "phoneHeader" || l.source === "phoneFooter")).toHaveLength(2);
    expect(on.find((l) => l.source === "phoneHeader")?.target).toBe("chrome-header-phone");
    expect(on.find((l) => l.source === "phoneFooter")?.target).toBe("chrome-footer-phone");
    expect(on.find((l) => l.source === "phoneHeader")?.url).toBe("tel:+34910000000");
    expect(on.find((l) => l.source === "phoneHeader")?.external).toBe(false);
    expect(on.find((l) => l.source === "phoneHeader")?.editField).toBe("brand_phone");
    const off = linkOrigins({ ...base, phone: "+34 910 000 000", footerContact: false });
    expect(off.some((l) => l.source === "phoneHeader" || l.source === "phoneFooter")).toBe(false);
    expect(linkOrigins({ ...base, headerPhone: "true" }).some((l) => l.source === "phoneHeader")).toBe(false);
  });
  it("powered-by se enumera como fijo de la plataforma: sin control de edición y sin permisos nuevos", () => {
    const r = linkOrigins({ ...base, poweredBy: { label: "Plataforma Big Elephant", url: "https://bigelephant.es" } }).find((l) => l.source === "poweredBy");
    expect(r).toMatchObject({ fixed: true, external: true, target: "" });
    expect(src).toContain("r.target && <Button");
    expect(src).not.toContain("brand_show_powered_by");
  });
  it("los controles de teléfono existen y el número se abre en Estilo global", () => {
    expect(src).toContain('id="chrome-header-phone"');
    expect(src).toContain('id="chrome-footer-phone"');
    expect(src).toContain("onOpenGlobalStyle");
    expect(readFileSync("client/src/pages/admin/studio/StudioPage.tsx", "utf8")).toContain("onOpenGlobalStyle={() => setGlobalOpen(true)}");
    expect(readFileSync("client/src/components/brand/BrandIdentityEditor.tsx", "utf8")).toContain('"brand_phone"');
  });
});

describe("Origen de los enlaces: teclado", () => {
  it("al cerrar Estilo global el foco vuelve al botón que lo abrió", () => {
    const src = readFileSync("client/src/components/admin/studio/SiteChromeEditor.tsx", "utf8");
    expect(src).toContain("focusLater(r.editField!, e.currentTarget)");
    expect(src).toContain("back.focus()");
  });
  it("la insignia «Web externa» usa los colores del tema, no una paleta fija (regresión del ensayo de integración)", () => {
    const src = readFileSync("client/src/components/admin/studio/SiteChromeEditor.tsx", "utf8");
    const line = src.split("\n").find((l) => l.includes('tx("Web externa")')) ?? "";
    expect(line).toContain("bg-warning/15");
    expect(line).not.toMatch(/\b(bg|text)-(amber|yellow|orange)-\d/);
  });
  it("«Teléfono» está traducido y ningún registro de etiquetas repite una clave (TS1117 al unir PR)", () => {
    const dir = "shared/i18n/studioLabels";
    for (const file of readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "index.ts")) {
      const keys = [...readFileSync(`${dir}/${file}`, "utf8").matchAll(/^ {2}("(?:[^"\\]|\\.)*"):/gm)].map((m) => m[1]);
      const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
      expect(dup, `claves repetidas en ${file}`).toEqual([]);
    }
    expect(STUDIO_DE["Teléfono"]).toBe("Telefon");
  });
});
