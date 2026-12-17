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
    expect(app, "marcas de conflicto sin resolver").not.toMatch(/^(<{7}|>{7}) /m);
    // Las rutas de gestión de #1417 siguen protegidas tras la combinación (una resolución «theirs» las dejaría sin guarda)
    for (const r of ["mis-numeros", "telefonia/configurar", "telefonia", "centralita"]) {
      const l = app.split("\n").find((x) => x.includes(`<Route path="/admin/atencion-comercial/${r}">`));
      expect(l, r).toBeDefined();
      expect(l, r).toContain("<TelephonyAccessGate>");
    }
    const routes = app.split("\n").filter((l) => /<Route path="\/admin\/atencion-comercial\/(telefonia\/consumo|telefonia\/revision|consumo-llamadas)/.test(l));
    for (const l of routes) expect(l, l.slice(0, 120)).toContain("<TelephonyAccessGate>");
  });

  it("el arnés de QA: la línea «ready» no repite claves (permisos = qa, dos empresas = qaEmpresas) y los scripts leen la clave correcta", () => {
    const stack = read("scripts/mibe/demo-stack.mts");
    expect(stack, "marcas de conflicto sin resolver").not.toMatch(/^(<{7}|>{7}) /m);
    expect(stack).toContain("DEMO_QA_TELEFONIA");
    expect(stack).toContain("/qa/grant");
    const line = stack.split("\n").find((l) => l.includes("ready: true")) ?? "";
    // Solo claves del nivel superior del objeto (ignora los objetos anidados y las plantillas)
    const objText = line.slice(line.indexOf("stringify(") + "stringify(".length);
    const keys: string[] = [];
    let depth = 0;
    let started = false;
    for (let i = 0, cur = ""; i < objText.length; i++) {
      const c = objText[i];
      if (c === "{" && objText[i - 1] !== "$") { depth++; started = true; cur = ""; continue; }
      if (c === "(" || c === "[" || c === "{") { depth++; continue; }
      if (c === ")" || c === "]" || c === "}") { depth--; if (depth < 1 && started) break; cur = ""; continue; }
      if (depth === 1 && c === ":" && /^\w+$/.test(cur.trim()) && objText[i + 1] !== "/") { keys.push(cur.trim()); cur = ""; continue; }
      if (depth === 1 && c === ",") { cur = ""; continue; }
      if (depth === 1) cur += c;
    }
    // Claves que aporta un spread condicional (`...(x ? { x } : {})`): también cuentan, la última pisaría a la primera
    for (const m of line.matchAll(/\.\.\.\(\w+ \? \{ (\w+) \}/g)) keys.push(m[1]);
    expect(new Set(keys).size, `claves repetidas en la línea ready: ${keys.join(",")}`).toBe(keys.length);
    if (stack.includes("DEMO_QA_EMPRESAS")) {
      expect(line).toContain("qaEmpresas");
      expect(read("scripts/mibe/qa-consumo-dos-empresas.mjs")).toMatch(/stack\.qaEmpresas/);
    }
    // El QA de permisos sigue leyendo su objeto `qa` con control, client e internal
    expect(read("scripts/mibe/qa-whatsapp-permiso.mjs")).toContain("ready.qa");
  });
});
