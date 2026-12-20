/**
 * Origen central de «Conectar con Meta» (WhatsApp IA) en la pasarela: CONNECT_ENTRY_HOST deja llegar al Core UNA sola ruta,
 * `GET /api/whatsapp/conectar`; todo lo demás en ese host es 404. Comprobado también con Caddy real y un destino simulado
 * (ver la descripción del PR): GET pasa sin cookie ni autorización; POST, otras rutas, barra final y el webhook, 404; hosts
 * parecidos, técnicos y de empresas, igual que antes (autenticación básica).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8").replace(/\r\n/g, "\n");
const caddy = read("deploy/railway/gateway/Caddyfile");
const dockerfile = read("deploy/railway/gateway/Dockerfile");
const start = caddy.indexOf("handle @connect_entry {");
const block = (() => {
  let depth = 0;
  for (let j = caddy.indexOf("{", start); j < caddy.length; j++) {
    if (caddy[j] === "{") depth++;
    if (caddy[j] === "}" && --depth === 0) return caddy.slice(start, j + 1);
  }
  return "";
})();

describe("pasarela: origen central de «Conectar con Meta»", () => {
  it("el host es opcional y apagado por defecto", () => {
    expect(caddy).toContain("@connect_entry host {$CONNECT_ENTRY_HOST:connect-entry.invalid}");
    expect(dockerfile).toContain('CONNECT_ENTRY_HOST=\\"${CONNECT_ENTRY_HOST:-connect-entry.invalid}\\"');
  });

  it("solo una ruta exacta y solo GET; el resto del host es 404", () => {
    expect(block).toMatch(/method GET/);
    expect(block).toMatch(/path \/api\/whatsapp\/conectar\n/);
    expect(block).toMatch(/respond "Not found" 404/);
    expect(caddy.split("/api/whatsapp/conectar").length - 1).toBe(2); // comentario + ruta
    expect(block).not.toMatch(/\/api\/whatsapp\/\*|\/api\/\*|handle_path/);
    expect(block).not.toMatch(/webhook/);
  });

  it("sin credenciales ni cookies hacia el Core y dentro del bloque del host (antes del handle general)", () => {
    expect(block).toMatch(/header_up -Authorization/);
    expect(block).toMatch(/header_up -Cookie/);
    expect(caddy.indexOf("handle @connect_entry {")).toBeLessThan(caddy.lastIndexOf("handle {\n\t\t# Las credenciales de la pasarela"));
  });

  it("no cambia la política de acceso ni el host de entrada de las empresas", () => {
    expect(caddy).toMatch(/@protected \{[\s\S]*not host \{\$PUBLIC_HOSTS:public-hosts\.invalid\}/);
    expect(caddy).toMatch(/basic_auth \{/);
    expect(caddy).toContain("handle /api/central/* {");
    expect(caddy).toContain("handle /api/stripe/connect/webhook {");
    expect(caddy).toContain("handle @app_entry {");
  });
});
