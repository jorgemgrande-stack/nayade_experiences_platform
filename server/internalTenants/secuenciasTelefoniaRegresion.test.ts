/**
 * Regresión de la COMBINACIÓN de las dos cadenas de telefonía (permisos #1415 → #1417 → #1420 y consumo #1383 → #1394 → #1395).
 * Pruebas estáticas (leen el código): hoy pasan sin la cadena de consumo y se vuelven efectivas en cuanto se combina, de modo que
 * la integración no pueda dejar la ruta/procedimientos de consumo sin el permiso de gestión ni romper los dos grupos de QA.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { isTelephonyManagement, TELEPHONY_NOT_MANAGEMENT } from "./telephonyPermissions";

const root = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8").replace(/\r\n/g, "\n");

describe("combinación de cadenas: consumo de llamadas protegido y QA coexistiendo", () => {
  it("todo procedimiento zadarma.usage* (consumo, revisión, resolución) es de gestión y nunca figura como equipo", () => {
    const names = Array.from(read("server/zadarma/router.ts").matchAll(/^ {2}(usage[A-Za-z]*)\s*:/gm)).map((m) => m[1]);
    for (const n of names) {
      expect(TELEPHONY_NOT_MANAGEMENT, n).not.toContain(n);
      expect(isTelephonyManagement(`zadarma.${n}`), n).toBe(true);
    }
    expect(TELEPHONY_NOT_MANAGEMENT.filter((n) => /^usage/i.test(n))).toEqual([]);
  });

  it("las rutas de consumo del panel van envueltas en TelephonyAccessGate", () => {
    const app = read("client/src/App.tsx");
    const routes = app.split("\n").filter((l) => /<Route path="\/admin\/atencion-comercial\/(telefonia\/consumo|telefonia\/revision|consumo-llamadas)/.test(l));
    for (const l of routes) expect(l, l.slice(0, 120)).toContain("<TelephonyAccessGate>");
  });

  it("el arnés de QA: la línea «ready» no repite claves (permisos = qa, dos empresas = qaEmpresas) y los scripts leen la clave correcta", () => {
    const stack = read("scripts/mibe/demo-stack.mts");
    const line = stack.split("\n").find((l) => l.includes("ready: true")) ?? "";
    const keys = Array.from(line.matchAll(/(?:^|[{,]\s*)(\w+)\s*:/g)).map((m) => m[1]);
    expect(new Set(keys).size, `claves repetidas en la línea ready: ${keys.join(",")}`).toBe(keys.length);
    if (stack.includes("DEMO_QA_EMPRESAS")) {
      expect(line).toContain("qaEmpresas");
      expect(read("scripts/mibe/qa-consumo-dos-empresas.mjs")).toMatch(/stack\.qaEmpresas/);
    }
    // El QA de permisos sigue leyendo su objeto `qa` con control, client e internal
    expect(read("scripts/mibe/qa-whatsapp-permiso.mjs")).toContain("ready.qa");
  });
});
