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
