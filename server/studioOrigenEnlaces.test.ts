import { describe, expect, it } from "vitest";
import { linkOrigins } from "../shared/studio/linkOrigins";

const base = { header: [], footer: [], ctaOn: false, ctaLabel: "", ctaUrl: "", contactAuto: true, phoneOn: false, social: [] };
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

import { readFileSync } from "node:fs";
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
