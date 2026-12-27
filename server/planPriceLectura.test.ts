/**
 * Lectura del catálogo publicado con mínimo privilegio (scripts/deploy/planPriceLectura.ts): lógica pura, sin base de datos.
 * La prueba contra MySQL real (opt-in) está en planPriceLectura.mysql.test.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PLAN_PRICE_SOURCES, PLAN_PRICE_USER, PLAN_PRICE_VIEW_DB, composeCatalogUrl, describePlan, generatePassword, grantsForDisplay, isRailwayPrivateHost,
  maskCommand, parseDbUrl, planPriceGrantsState, planPriceTables, railwayRef, redact, revertStatements, setupStatements, viewSql,
} from "../scripts/deploy/planPriceLectura";
import { isAllowedDrill } from "../scripts/deploy/esRailwayLib";

const root = process.cwd();
const read = (f: string) => fs.readFileSync(path.join(root, f), "utf8");
const N = { crmDb: "crm_test" };

describe("lista cerrada de tablas y columnas", () => {
  it("solo las tablas que lee el catálogo publicado (listEntries y listPrices de store.ts)", () => {
    const store = read("server/web/store.ts").replace(/\r/g, "");
    const body = (name: string) => store.slice(store.lastIndexOf(`async ${name}(`), store.indexOf("\n  }\n", store.lastIndexOf(`async ${name}(`)));
    const used = new Set([...body("listEntries").matchAll(/FROM (web_\w+)/g), ...body("listPrices").matchAll(/FROM (web_\w+)/g)].map((m) => m[1]));
    expect(Array.from(used).sort()).toEqual(planPriceTables().sort());
    expect(planPriceTables()).toEqual(["web_entries", "web_prices"]);
    // web_entry_versions y web_events no se leen en la ruta de lectura: no se conceden
    expect(planPriceTables()).not.toContain("web_entry_versions");
    expect(planPriceTables()).not.toContain("web_events");
  });

  it("cada columna del esquema está clasificada: concedida o excluida con motivo, y nunca las dos", () => {
    const sql = read("db/crm/migrations/0004_web_catalog.sql").replace(/\r/g, "");
    for (const s of PLAN_PRICE_SOURCES) {
      const block = sql.slice(sql.indexOf(`CREATE TABLE ${s.table} (`));
      const ddl = block.slice(0, block.indexOf("\n) ENGINE"));
      const cols = ddl.split("\n").map((l) => /^\s{2}([a-z_]+)\s+[A-Z]/.exec(l)?.[1]).filter((c): c is string => !!c && !["PRIMARY", "UNIQUE", "KEY", "CONSTRAINT"].includes(c));
      const granted = new Set(s.columns);
      const excluded = new Set(Object.keys(s.excluded));
      for (const c of cols) expect(granted.has(c) !== excluded.has(c), `${s.table}.${c} debe estar concedida o excluida (una sola)`).toBe(true);
      for (const c of granted) expect(cols).toContain(c);
    }
  });

  it("lo privado queda fuera: borradores, identidades y notas internas", () => {
    const e = PLAN_PRICE_SOURCES.find((s) => s.table === "web_entries")!;
    const p = PLAN_PRICE_SOURCES.find((s) => s.table === "web_prices")!;
    for (const c of ["draft", "draft_version", "created_by", "updated_by", "published_by"]) expect(e.columns).not.toContain(c);
    for (const c of ["note", "created_by", "approved_by", "retired_by", "approved_slot"]) expect(p.columns).not.toContain(c);
    expect(e.where).toBe("publication = 'published'");
    expect(p.where).toBe("status = 'approved' AND entry_id IN (SELECT id FROM {crmDb}.web_entries WHERE publication = 'published')");
  });

  it("las columnas que usa site(\"published\") están expuestas", () => {
    const e = PLAN_PRICE_SOURCES.find((s) => s.table === "web_entries")!.columns;
    for (const c of ["id", "kind", "entry_key", "family", "sort_order", "publication", "published"]) expect(e).toContain(c);
    const p = PLAN_PRICE_SOURCES.find((s) => s.table === "web_prices")!.columns;
    for (const c of ["id", "entry_id", "kind", "amount_cents", "currency", "unit", "tax_rate_bp", "tax_included", "status"]) expect(p).toContain(c);
  });
});

describe("sentencias", () => {
  const all = (exists: boolean) => setupStatements(N, exists);
  it("vistas con columnas explícitas (nunca *) y filtro de lo publicado", () => {
    for (const s of PLAN_PRICE_SOURCES) {
      const sql = viewSql(N, s);
      expect(sql).toMatch(/^CREATE OR REPLACE SQL SECURITY DEFINER VIEW `plan_price_catalog`\.`web_(entries|prices)` AS SELECT `id`/);
      expect(sql).not.toMatch(/\*/);
      expect(sql).toContain(`FROM \`crm_test\`.\`${s.table}\` WHERE ${s.where.split("{crmDb}").join("`crm_test`")}`);
      expect(sql).not.toContain("{crmDb}");
      expect(sql).not.toMatch(/draft|`note`|created_by/);
    }
  });
  it("solo GRANT SELECT sobre las dos vistas; sin GRANT OPTION, comodines ni otras bases", () => {
    const grants = all(false).filter((s) => /^GRANT/.test(s.sql)).map((s) => s.sql);
    expect(grants).toEqual([
      "GRANT SELECT ON `plan_price_catalog`.`web_entries` TO 'plan_price_ro'@'%'",
      "GRANT SELECT ON `plan_price_catalog`.`web_prices` TO 'plan_price_ro'@'%'",
    ]);
    for (const s of all(false)) {
      expect(s.sql).not.toMatch(/GRANT OPTION|ALL PRIVILEGES|\bON \*|\.\*/i);
      if (!/^(CREATE DATABASE|CREATE OR REPLACE|CREATE USER|ALTER USER|GRANT)/.test(s.sql)) throw new Error(`sentencia inesperada: ${s.sql}`);
    }
  });
  it("la contraseña va como parámetro, nunca en el texto SQL; CREATE o ALTER según exista el usuario", () => {
    const pw = all(false).find((s) => /USER/.test(s.sql))!;
    expect(pw.sql).toBe("CREATE USER 'plan_price_ro'@'%' IDENTIFIED BY ?");
    expect(pw.params).toEqual(["password"]);
    expect(all(true).find((s) => /USER/.test(s.sql))!.sql).toMatch(/^ALTER USER/);
  });
  it("la reversión borra usuario y vistas, y la base solo si se pide", () => {
    expect(revertStatements(N, false).map((s) => s.sql)).toEqual([
      "DROP USER IF EXISTS 'plan_price_ro'@'%'", "DROP VIEW IF EXISTS `plan_price_catalog`.`web_entries`", "DROP VIEW IF EXISTS `plan_price_catalog`.`web_prices`",
    ]);
    expect(revertStatements(N, true).at(-1)!.sql).toBe("DROP DATABASE IF EXISTS `plan_price_catalog`");
  });
  it("rechaza identificadores peligrosos", () => {
    expect(() => setupStatements({ crmDb: "x`; DROP" }, false)).toThrow();
    expect(() => setupStatements({ crmDb: "crm", user: "a'@'%" }, false)).toThrow();
    expect(() => setupStatements({ crmDb: PLAN_PRICE_VIEW_DB }, false)).toThrow();
  });
});

describe("permisos efectivos", () => {
  const ok = ["GRANT USAGE ON *.* TO `plan_price_ro`@`%`", "GRANT SELECT ON `plan_price_catalog`.`web_entries` TO `plan_price_ro`@`%`", "GRANT SELECT ON `plan_price_catalog`.`web_prices` TO `plan_price_ro`@`%`"];
  it("ok, missing y excess", () => {
    expect(planPriceGrantsState(ok)).toBe("ok");
    expect(planPriceGrantsState(ok.slice(0, 2))).toBe("missing");
    expect(planPriceGrantsState([...ok, "GRANT SELECT ON `crm`.`web_entries` TO `plan_price_ro`@`%`"])).toBe("excess");
    expect(planPriceGrantsState([...ok, "GRANT SELECT, INSERT ON `plan_price_catalog`.`web_prices` TO `plan_price_ro`@`%`"])).toBe("excess");
    expect(planPriceGrantsState([...ok.slice(0, 2), "GRANT SELECT ON `plan_price_catalog`.`web_prices` TO `plan_price_ro`@`%` WITH GRANT OPTION"])).toBe("excess");
    expect(planPriceGrantsState(["GRANT SELECT ON *.* TO `plan_price_ro`@`%`", ...ok])).toBe("excess");
  });
  it("lo que se imprime son solo privilegio y objeto", () => {
    expect(grantsForDisplay(ok)).toEqual(["USAGE sobre *.*", "SELECT sobre plan_price_catalog.web_entries", "SELECT sobre plan_price_catalog.web_prices"]);
    expect(grantsForDisplay(["GRANT SELECT ON `a`.`b` TO `u`@`%` IDENTIFIED BY PASSWORD 'secreto'"]).join()).not.toContain("secreto");
  });
});

describe("contraseña, enmascarado y URL", () => {
  it("contraseña aleatoria de 43 caracteres, distinta cada vez", () => {
    const a = generatePassword(), b = generatePassword();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });
  it("::add-mask:: solo dentro de GitHub Actions", () => {
    expect(maskCommand("secreto-largo-1234", { GITHUB_ACTIONS: "true" })).toBe("::add-mask::secreto-largo-1234");
    expect(maskCommand("secreto-largo-1234", {})).toBeNull();
    expect(maskCommand("", { GITHUB_ACTIONS: "true" })).toBeNull();
  });
  it("la URL del core lleva la contraseña por referencia, host interno y la base de proyección", () => {
    const crm = parseDbUrl("mysql://root:clave-del-crm@mysql.railway.internal:3306/crm_prod");
    expect(crm).toEqual({ host: "mysql.railway.internal", port: 3306, database: "crm_prod" });
    expect(isRailwayPrivateHost(crm.host)).toBe(true);
    expect(isRailwayPrivateHost("roundhouse.proxy.rlwy.net")).toBe(false);
    const url = composeCatalogUrl({ host: crm.host, port: crm.port, passwordRef: railwayRef("MySQL", "ES_PLAN_PRICE_RO_PASSWORD") });
    expect(url).toBe("mysql://plan_price_ro:${{MySQL.ES_PLAN_PRICE_RO_PASSWORD}}@mysql.railway.internal:3306/plan_price_catalog");
    expect(url).not.toContain("clave-del-crm");
    expect(url).not.toContain("root");
    expect(composeCatalogUrl({ host: "h", port: 1, password: "a/b:c@d" })).toBe("mysql://plan_price_ro:a%2Fb%3Ac%40d@h:1/plan_price_catalog");
  });
  it("redact quita los secretos de cualquier texto", () => {
    expect(redact('{"x":"abcdefghij1234"}', ["abcdefghij1234"])).toBe('{"x":"***"}');
    expect(redact("nada", [undefined, ""])).toBe("nada");
  });
});

describe("la simulación no imprime nada secreto", () => {
  it("describePlan menciona usuario, tablas, servicio y variable, pero ningún valor", () => {
    const pw = generatePassword();
    const out = [...describePlan(N, "apply"), ...describePlan(N, "revert")].join("\n");
    for (const must of [PLAN_PRICE_USER, "web_entries", "web_prices", "PLAN_PRICE_CATALOG_DB_URL", "core", "ES_PLAN_PRICE_RO_PASSWORD", "skipDeploys"]) expect(out).toContain(must);
    expect(out).not.toContain(pw);
    expect(out).not.toMatch(/mysql:\/\//);
    expect(out).not.toMatch(/\$\{\{/);
  });
  it("el código que imprime no escribe nunca la contraseña ni la URL", () => {
    // esRailway.ts: la única línea con el valor generado es la orden ::add-mask:: (la consume GitHub Actions) y el upsert
    const src = read("scripts/deploy/esRailway.ts").replace(/\r/g, "");
    const block = src.slice(src.indexOf('if (cmd === "plan-price")'), src.indexOf('if (cmd === "platform-domain")'));
    const prints = block.split("\n").filter((l) => /console\.(log|error)/.test(l));
    for (const l of prints) expect(l.slice(l.indexOf("console.")), l).not.toMatch(/\bpw\b|wanted|crmUrl|\$\{crm\./);
    expect(prints.filter((l) => /\bm\b/.test(l))).toEqual(["        if (m) console.log(m); // la consume el ejecutor de GitHub Actions: no aparece en el registro"]);
  });
});

describe("órdenes permitidas en restore-drill y acciones del flujo", () => {
  const BJ = "node dist-cp/backup-job.js";
  it("solo las cuatro órdenes, con o sin --apply, y nada más", () => {
    for (const c of ["plan-price-reader", "plan-price-reader --apply", "plan-price-reader-revert", "plan-price-reader-revert --apply", "catalog-grants-big-elephant", "catalog-grants-big-elephant --apply", "catalog-grants-big-elephant-revert --apply", "db-status"]) expect(isAllowedDrill(`${BJ} ${c}`), c).toBe(true);
    for (const c of ["plan-price-reader --user=root", "plan-price-reader --apply --other", "catalog-grants-big-elephant --tenant=otra", "catalog-grants-big-elephant-revert --all", "db-status --apply"]) expect(isAllowedDrill(`${BJ} ${c}`), c).toBe(false);
  });
  it("las acciones del flujo existen y son extraordinarias (entorno protegido de production)", () => {
    const wf = read(".github/workflows/deploy-elephant-source.yml").replace(/\r/g, "");
    const actions = ["precios-lectura-simulacion", "precios-lectura-aplicar", "precios-lectura-revertir", "precios-lectura-revertir-aplicar", "precios-lectura-rutas-aplicar", "precios-lectura-rutas-revertir-aplicar", "concesiones-big-elephant-simulacion", "concesiones-big-elephant-aplicar", "concesiones-big-elephant-revertir", "concesiones-big-elephant-revertir-aplicar", "diagnostico-conexiones"];
    const envLine = wf.split("\n").find((l) => l.trim().startsWith("environment:"))!;
    for (const a of actions) {
      expect(wf).toContain(`          - ${a}\n`);
      expect(envLine, a).not.toContain(`"${a}"`);
    }
    // Las variables se vacían con variableUpsert + skipDeploys; nunca variableDelete (puede redesplegar, p. ej. MySQL)
    const rail = read("scripts/deploy/esRailway.ts").replace(/\r/g, "");
    const pp = rail.slice(rail.indexOf('if (cmd === "plan-price")'), rail.indexOf('if (cmd === "platform-domain")'));
    expect(pp).not.toContain("variableDelete(");
    expect(pp).toContain("skipDeploys: true");
    // Solo las acciones «-aplicar» llevan --apply o escriben variables
    const step = wf.slice(wf.indexOf("name: Lectura del catálogo publicado"), wf.indexOf("name: Integridad de facturas"));
    for (const l of step.split("\n")) if (/--apply|--secret|--core|--routes|--revert-/.test(l)) expect(l, l).toMatch(/aplicar\)/);
  });
});
