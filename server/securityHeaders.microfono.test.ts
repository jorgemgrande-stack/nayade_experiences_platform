import { describe, expect, it } from "vitest";
import { MICROPHONE_ORIGINS, PERMISSIONS_POLICY, PERMISSIONS_POLICY_PUBLIC, needsMicrophone, securityHeaders } from "./_core/securityHeaders";

function run(path: string) {
  const h: Record<string, string> = {};
  securityHeaders({ secure: false, path } as never, { setHeader: (k: string, v: string) => { h[k] = v; } } as never, () => {});
  return h;
}

describe("Permissions-Policy: micrófono para el teléfono web y Voice IA", () => {
  it("en el panel permite el micrófono a la propia página y solo al origen oficial de Zadarma", () => {
    for (const path of ["/admin", "/admin/atencion-comercial/centralita", "/admin/voz/prueba"]) {
      const p = run(path)["Permissions-Policy"];
      expect(p).toBe(PERMISSIONS_POLICY);
      expect(p).toContain('microphone=(self "https://my.zadarma.com")');
    }
    expect(MICROPHONE_ORIGINS).toEqual(["https://my.zadarma.com"]);
  });
  it("las webs públicas y el resto de rutas siguen sin micrófono", () => {
    for (const path of ["/", "/contacto", "/pagina/algo", "/api/trpc/x", "/administrador", "/adminx"]) {
      expect(run(path)["Permissions-Policy"]).toBe(PERMISSIONS_POLICY_PUBLIC);
      expect(needsMicrophone(path)).toBe(false);
    }
    expect(PERMISSIONS_POLICY_PUBLIC).toContain("microphone=()");
  });
  it("sin comodines y sin soltar el resto de restricciones en ningún caso", () => {
    for (const p of [PERMISSIONS_POLICY, PERMISSIONS_POLICY_PUBLIC]) {
      expect(p).not.toContain("*");
      expect(p).toContain("camera=()");
      expect(p).toContain("geolocation=()");
      expect(p).toContain("payment=(self)");
    }
  });
  it("mantiene las demás cabeceras de seguridad", () => {
    const h = run("/admin");
    expect(h["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(h["Content-Security-Policy"]).toBe("frame-ancestors 'self'");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
  });
});
