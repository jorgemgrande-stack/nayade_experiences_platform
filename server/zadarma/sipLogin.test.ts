import { describe, expect, it } from "vitest";
import { pickSipLogin } from "./pbx";

describe("login SIP completo del teléfono web", () => {
  it("usa el login de la extensión si la cuenta lo lista", () => {
    expect(pickSipLogin(["612724", "612724-100", "612724-101"], "100")).toBe("612724-100");
  });
  it("si solo hay la cuenta, compone «<cuenta>-<extensión>»", () => {
    expect(pickSipLogin(["612724"], "101")).toBe("612724-101");
  });
  it("sin información suficiente no inventa nada", () => {
    expect(pickSipLogin([], "100")).toBeNull();
    expect(pickSipLogin(["612724", "999999"], "100")).toBeNull();
  });
});
