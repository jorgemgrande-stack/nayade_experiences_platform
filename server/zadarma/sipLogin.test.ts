import { describe, expect, it } from "vitest";
import { pickSipLogin } from "./pbx";

describe("login SIP completo del teléfono web", () => {
  it("usa el login de la extensión si el proveedor lo lista", () => {
    expect(pickSipLogin(["612724", "612724-100", "612724-101"], "100")).toBe("612724-100");
  });
  it("sin login listado, usa la cuenta fijada por la administración", () => {
    expect(pickSipLogin([], "101", "612724")).toBe("612724-101");
  });
  it("una línea SIP suelta del listado NO es el prefijo de la centralita", () => {
    expect(pickSipLogin(["210384"], "100")).toBeNull();
    expect(pickSipLogin(["210384"], "100", "612724")).toBe("612724-100");
  });
  it("sin información suficiente o cuenta inválida no inventa nada", () => {
    expect(pickSipLogin([], "100")).toBeNull();
    expect(pickSipLogin([], "100", "12ab")).toBeNull();
  });
});
