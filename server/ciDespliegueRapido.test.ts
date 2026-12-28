/**
 * Despliegue rápido: qué pruebas corresponden a cada cambio, cuándo se pausa por la suite completa y qué exige la
 * publicación del commit exacto.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error módulo de CI sin tipos
import { seleccionar } from "../scripts/ci/seleccion-pruebas.mjs";
// @ts-expect-error módulo de CI sin tipos
import { evaluar } from "../scripts/ci/suite-gate.mjs";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const repo = (fuentes: Record<string, string>) => ({
  pruebas: Object.keys(fuentes).filter((f) => f.endsWith(".test.ts")),
  leer: (f: string) => fuentes[f] ?? "",
  existe: (f: string) => f in fuentes,
});
const R = repo({
  "server/testSale.test.ts": 'import "./testSaleDb"',
  "server/circuitoVentaOnline.test.ts": "",
  "server/compraConvocatoria.test.ts": "",
  "server/editions.mysql.test.ts": 'import { x } from "./editionsDb"',
  "server/footer.test.ts": 'read("client/src/components/TenantTheme.tsx")',
  "server/testSaleDb.ts": "",
  "server/editionsDb.ts": "",
  "server/routers.ts": "",
  "client/src/components/TenantTheme.tsx": "",
});

describe("selección de pruebas de la validación previa", () => {
  it("un cambio de cobro de la tienda (como la venta de prueba) exige el circuito de venta y el bloqueo", () => {
    const r = seleccionar(["server/routers.ts", "server/testSaleDb.ts"], R);
    expect(r.modo).toBe("afectadas");
    expect(r.unitarias).toEqual(expect.arrayContaining(["server/testSale.test.ts", "server/circuitoVentaOnline.test.ts", "server/compraConvocatoria.test.ts"]));
    expect(r.relacionados).toEqual(["server/routers.ts", "server/testSaleDb.ts"]);
  });

  it("incluye las pruebas que importan o leen lo cambiado, también las de base de datos", () => {
    expect(seleccionar(["server/editionsDb.ts"], R).mysql).toEqual(["server/editions.mysql.test.ts"]);
    expect(seleccionar(["client/src/components/TenantTheme.tsx"], R).unitarias).toContain("server/footer.test.ts");
  });

  it.each([["drizzle/schema.ts"], ["db/migrations/0101_x.sql"], ["package.json"], [".github/workflows/ci.yml"], ["server/_core/index.ts"], ["server/authGuard.ts"], ["scripts/deploy/esRailway.ts"], ["ruta;rara"]])(
    "impacto incierto o global (%s): validación completa",
    (f) => expect(seleccionar([f, "server/testSaleDb.ts"], R).modo).toBe("completa"),
  );

  it("sin cambios detectables: completa; solo documentación: documentación", () => {
    expect(seleccionar([], R).modo).toBe("completa");
    expect(seleccionar(["docs/guia.md"], R).modo).toBe("documentacion");
  });
});

describe("pausa de publicaciones por la suite completa", () => {
  const c = (sha: string, suite: string | null, message = "x") => ({ sha: sha.repeat(40), suite, message });

  it("verde o pendiente no pausa", () => {
    expect(evaluar([c("a", "pending"), c("b", "success")]).pausado).toBe(false);
    expect(evaluar([c("a", null), c("b", null)]).pausado).toBe(false);
  });

  it("un fallo pausa e identifica el commit y el último verde, aunque haya publicaciones posteriores sin resultado", () => {
    const r = evaluar([c("a", "pending"), c("b", "failure"), c("c", null), c("d", "success")]);
    expect(r.pausado).toBe(true);
    expect(r.texto).toContain("FALLIDA en bbbbbbbbbbbb");
    expect(r.texto).toContain("Último verde: dddddddddddd");
    expect(r.texto).toContain("cccccccccccc");
  });

  it("solo la corrección declarada del commit fallido se publica; otra referencia no vale", () => {
    const base = [c("b", "failure"), c("d", "success")];
    expect(evaluar(base, c("e", null, "arreglo\n\nCorrige-suite: bbbbbbbbbbbb")).pausado).toBe(false);
    expect(evaluar(base, c("e", null, "Corrige-suite: dddddddddddd")).pausado).toBe(true);
    expect(evaluar(base, c("e", null, "sin declarar")).pausado).toBe(true);
  });
});

describe("flujos: control por commit y suite en segundo plano", () => {
  const ci = read(".github/workflows/ci.yml");
  const deploy = read(".github/workflows/deploy-elephant-source.yml");
  const suite = read(".github/workflows/suite-completa.yml");

  it("sin la variable del repositorio el circuito es el de siempre", () => {
    expect(ci).toContain("if: vars.ES_VALIDACION != 'rapida'");
    expect(ci).toContain("if: vars.ES_VALIDACION == 'rapida'");
  });

  it("la publicación exige para el SHA exacto la suite completa en verde, o bien la validación previa con la suite omitida", () => {
    expect(deploy).toContain('commits/${ES_DEPLOY_SHA}/check-runs');
    expect(deploy).toContain("Validación previa (bloqueante)");
    expect(deploy).toContain("suite-estado.sh");
  });

  it("la suite completa no se dispara con el push (Railway no la espera): arranca al confirmar live y anota su SHA", () => {
    expect(suite).toContain("deployment_status:");
    expect(suite).not.toMatch(/^\s*push:/m);
    expect(suite).toContain("context=elephant-source/suite-completa");
    expect(suite).toContain("--shard=");
  });

  it("la suite completa ejecuta TODAS las pruebas sin base de datos y solo anota verde si ningún trabajo falla ni se omite", () => {
    const y = suite.replace(/\r\n/g, "\n");
    expect(y).toContain('run: pnpm exec vitest run --exclude "**/*.mysql.test.ts" --exclude "node_modules/**" --testTimeout=20000 --shard=${{ matrix.parte }}/2\n');
    expect(y).not.toContain("continue-on-error");
    const trabajos = ["unitarias", "sin-bbdd", "mysql"];
    expect(y).toContain(`needs: [preparar, ${trabajos.join(", ")}]`);
    expect(y).toContain(`OK: \${{ ${trabajos.map((t) => `needs.${t}.result == 'success'`).join(" && ")} }}`);
  });
});

describe("las suites obligatorias son las mismas en los dos modos", () => {
  it("el guion compartido coincide con la lista del trabajo bloqueante actual", () => {
    const ci = read(".github/workflows/ci.yml").replace(/\r\n/g, "\n");
    const m = ci.match(/- name: Suites propias unitarias \(en paralelo\)\n[^\n]*\n\s+run: >-\n((?:\s{10}[^\n]*\n)+)/);
    const enCi = m![1].split("\n").map((l) => l.trim()).filter(Boolean).join(" ");
    expect(read("scripts/ci/unitarias-obligatorias.sh").replace(/\r\n/g, "\n")).toContain(enCi);
  });
});
