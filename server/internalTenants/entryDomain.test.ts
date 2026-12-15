import { describe, expect, it } from "vitest";
import { pickEntryDomain } from "./entryDomain";

const d = (domain: string, kind: string, status: string, isPrimary = false) => ({ domain, kind, status, isPrimary });

describe("dominio de entrada corporativa", () => {
  it("no usa el dominio del alojamiento aunque sea el principal", () => {
    expect(pickEntryDomain([d("x.up.railway.app", "platform_subdomain", "active", true), d("x.live.bigelephant.es", "platform_subdomain", "active")])).toBe("x.live.bigelephant.es");
  });
  it("usa el principal si es válido", () => {
    expect(pickEntryDomain([d("x.live.bigelephant.es", "platform_subdomain", "active"), d("admin.bigelephant.es", "custom", "active", true)])).toBe("admin.bigelephant.es");
  });
  it("prefiere un dominio propio activo a un subdominio de plataforma", () => {
    expect(pickEntryDomain([d("x.live.bigelephant.es", "platform_subdomain", "active"), d("admin.bigelephant.es", "custom", "active")])).toBe("admin.bigelephant.es");
  });
  it("ignora dominios sin verificar, desactivados o retirados", () => {
    expect(pickEntryDomain([d("a.es", "custom", "pending_verification", true), d("b.es", "custom", "verified"), d("c.es", "custom", "disabled"), d("e.es", "custom", "removed")])).toBeNull();
  });
  it("sin ningún dominio válido devuelve null", () => {
    expect(pickEntryDomain([d("x.up.railway.app", "platform_subdomain", "active", true)])).toBeNull();
  });
});
