// Autoprueba del validador visual: defecto conocido -> rojo, corregido -> verde. Salida distinta de 0 si algo falla.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseRutasFichero, parseRutasLista, unirRutas, rutaConRedireccion } from "../visual-rutas.mjs";

const fallos = [];
const ok = (c, m) => { if (!c) fallos.push(m); console.log(`${c ? "ok  " : "FAIL"} ${m}`); };

// 1) Parser de rutas: la primera ruta no se pierde (BOM, CRLF, comillas, comentarios, duplicados)
const f = parseRutasFichero("\uFEFF/admin/uno\r\n# comentario\r\n/admin/dos # nota\r\n\r\nno-ruta\r\n/admin/uno");
ok(JSON.stringify(unirRutas(f, [])) === JSON.stringify(["/admin/uno", "/admin/dos"]), `fichero con BOM/CRLF: ${JSON.stringify(unirRutas(f, []))}`);
const l = parseRutasLista('\uFEFF/admin/a, "/admin/b"\n/admin/c');
ok(JSON.stringify(l) === JSON.stringify(["/admin/a", "/admin/b", "/admin/c"]), `lista con BOM/comillas: ${JSON.stringify(l)}`);

// Entrada tal y como llega con `gh -f "rutas=$(cat f)"` desde Git Bash de Windows (MSYS reescribe la primera ruta) y variantes de BOM/CRLF/LF
for (const [nom, v] of Object.entries({ msys: "C:/Program Files/Git/admin/marketing/campanas\n/admin/net/life\n/admin/otra", msysCRLF: "\uFEFFC:/Program Files/Git/admin/marketing/campanas\r\n/admin/net/life\r\n/admin/otra", limpia: "/admin/marketing/campanas\n/admin/net/life\n/admin/otra", prefijo: "rutas=/admin/marketing/campanas\n/admin/net/life\n/admin/otra" })) {
  ok(JSON.stringify(parseRutasLista(v)) === JSON.stringify(["/admin/marketing/campanas", "/admin/net/life", "/admin/otra"]) && JSON.stringify(parseRutasFichero(v)) === JSON.stringify(["/admin/marketing/campanas", "/admin/net/life", "/admin/otra"]), `primera ruta conservada (${nom})`);
}
const rd = rutaConRedireccion("/admin/a=>/admin/b");
ok(rd.path === "/admin/a" && rd.expect.test("/admin/b") && rd.expect.test("/admin/b/x") && !rd.expect.test("/admin/bx"), "ruta=>destino declara la redirección esperada");
// 2) Validador contra páginas de prueba, con grupos=ninguno: las rutas del grupo «rutas» se miden siempre
const out = fs.mkdtempSync(path.join(os.tmpdir(), "vv-selftest-"));
const r = spawnSync(process.execPath, ["scripts/ci/visual-validate.mjs", "--plan", "scripts/ci/selftest/plan.mjs"], { env: { ...process.env, OUT_DIR: out, WIDTHS: "1440", GROUPS: "ninguno", BLOCK_A11Y: "true" }, encoding: "utf8" });
const m = JSON.parse(fs.readFileSync(path.join(out, "measurements.json"), "utf8")).results.filter((x) => x.route);
const por = (p) => m.filter((x) => x.route === p);
ok(por("/ruta-extra").length > 0, "grupos=ninguno mide las rutas del grupo «rutas»");
ok(por("/ok-fixed").length === 0 && por("/mal-contraste").length === 0, "grupos=ninguno omite el resto del barrido");
// 3) Con todos los grupos: contraste
const out2 = fs.mkdtempSync(path.join(os.tmpdir(), "vv-selftest-"));
spawnSync(process.execPath, ["scripts/ci/visual-validate.mjs", "--plan", "scripts/ci/selftest/plan.mjs"], { env: { ...process.env, OUT_DIR: out2, WIDTHS: "1440", GROUPS: "", BLOCK_A11Y: "true" }, encoding: "utf8" });
const m2 = JSON.parse(fs.readFileSync(path.join(out2, "measurements.json"), "utf8")).results.filter((x) => x.route);
const c = (p) => m2.find((x) => x.route === p)?.counts?.contrast ?? -1;
ok(c("/ok-fixed") === 0, `fondo oscuro fijo (inset-0): sin falso positivo de contraste (avisos: ${c("/ok-fixed")})`);
ok(c("/mal-contraste") > 0, `gris claro sobre blanco: contraste insuficiente detectado (avisos: ${c("/mal-contraste")})`);
const st = (p) => m2.find((x) => x.route === p)?.state;
ok(st("/panel-con-password") === "funcional", `contraseña legítima dentro del panel no es login (estado: ${st("/panel-con-password")})`);
ok(st("/pantalla-login") === "login", `formulario de login real sí se marca (estado: ${st("/pantalla-login")})`);
const cs = (p) => m2.filter((x) => x.route === p).map((x) => x.state);
ok(c("/anim-entrada") === 0, `animación de entrada: sin falso positivo de contraste (avisos: ${c("/anim-entrada")})`);
ok(cs("/viejo").includes("redireccion") && cs("/viejo").includes("funcional"), `redirección sin declarar = redireccion; declarada = funcional (${cs("/viejo").join(",")})`);
ok(c("/oklch-oscuro") === 0, `fondo oscuro en oklch/color-mix: sin falso 1,00 (avisos: ${c("/oklch-oscuro")})`);
ok(st("/formulario-config") === "funcional", `formulario de configuración con valores no es «sin datos» (estado: ${st("/formulario-config")})`);
ok(st("/lista-vacia") === "sin-datos", `lista realmente vacía sigue siendo sin-datos (estado: ${st("/lista-vacia")})`);
ok(st("/con-marca-lab") === "funcional", `datos sembrados [LAB] visibles + «no hay…» en otra zona = funcional (estado: ${st("/con-marca-lab")})`);
ok(st("/con-evidencia") === "funcional", `evidencia positiva por ruta (cifra sembrada) = funcional (estado: ${st("/con-evidencia")})`);
process.exit(fallos.length ? 1 : 0);
