import { describe, expect, it } from "vitest";
import { signupReadiness } from "./signupReadiness";

describe("preparación de «Conectar con Meta» para clientes externos", () => {
  it("sin variables: nada listo y ninguna empresa", () => {
    const r = signupReadiness({});
    expect(r.platformReady).toBe(false);
    expect(r.scope).toBe("none");
    expect(r.items.every((i) => !i.ok)).toBe(true);
  });
  it("app definida pero sin empresas: la ventana puede abrirse y el botón sigue cerrado", () => {
    const r = signupReadiness({ ES_WA_APP_ID: "123456", ES_WA_APP_SECRET: "x", ES_WA_SIGNUP_CONFIG_ID: "654321" });
    expect(r.platformReady).toBe(true);
    expect(r.scope).toBe("none");
  });
  it("piloto, todas y origen central; no devuelve valores", () => {
    const base = { ES_WA_APP_ID: "123456", ES_WA_APP_SECRET: "secreto-no-visible", ES_WA_SIGNUP_CONFIG_ID: "654321", ES_WA_SIGNUP_ORIGIN: "https://central.example.com/" };
    expect(signupReadiness({ ...base, ES_WA_SIGNUP_TENANTS: "empresa-a" }).scope).toBe("some");
    expect(signupReadiness({ ...base, ES_WA_SIGNUP_TENANTS: "*" }).scope).toBe("all");
    const r = signupReadiness({ ...base, ES_WA_SIGNUP_TENANTS: "empresa-a" });
    expect(r.items.find((i) => i.key === "ES_WA_SIGNUP_ORIGIN")?.ok).toBe(true);
    expect(JSON.stringify(r)).not.toContain("secreto-no-visible");
  });
  it("identificadores no numéricos no cuentan como app lista", () => {
    expect(signupReadiness({ ES_WA_APP_ID: "abc", ES_WA_APP_SECRET: "x", ES_WA_SIGNUP_CONFIG_ID: "654321" }).platformReady).toBe(false);
  });
});
