import { describe, expect, it } from "vitest";
import { MICROPHONE_ORIGINS, PERMISSIONS_POLICY, securityHeaders } from "./_core/securityHeaders";

function run() {
  const h: Record<string, string> = {};
  securityHeaders({ secure: false } as never, { setHeader: (k: string, v: string) => { h[k] = v; } } as never, () => {});
  return h;
}

describe("Permissions-Policy: micrófono para el teléfono web y Voice IA", () => {
  it("permite el micrófono a la propia página y solo al origen oficial de Zadarma", () => {
    const p = run()["Permissions-Policy"];
    expect(p).toBe(PERMISSIONS_POLICY);
    expect(p).toContain('microphone=(self "https://my.zadarma.com")');
    expect(MICROPHONE_ORIGINS).toEqual(["https://my.zadarma.com"]);
  });
  it("sin comodines y sin soltar el resto de restricciones", () => {
    const p = run()["Permissions-Policy"];
    expect(p).not.toContain("*");
    expect(p).not.toMatch(/microphone=\(\)/);
    expect(p).toContain("camera=()");
    expect(p).toContain("geolocation=()");
    expect(p).toContain("payment=(self)");
  });
  it("mantiene las demás cabeceras de seguridad", () => {
    const h = run();
    expect(h["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(h["Content-Security-Policy"]).toBe("frame-ancestors 'self'");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
  });
});
