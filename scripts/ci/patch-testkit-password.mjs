// Solo CI de validación remota del CRM: el arnés del Core trae contraseñas FIJAS de operadores de prueba; esto las sustituye
// por la efímera STACK_HUMAN_PASSWORD del job (si el código validado ya soporta la variable, no hace nada).
import fs from "node:fs";
const f = process.argv[2];
let s = fs.readFileSync(f, "utf8");
if (s.includes("STACK_HUMAN_PASSWORD")) { console.log("El arnés ya soporta STACK_HUMAN_PASSWORD"); process.exit(0); }
const re = /(\n\s*)const HUMAN_PW = (\{[^}]*\});/;
if (!re.test(s)) { console.error("No se encontró HUMAN_PW en el arnés: no se puede fijar la contraseña efímera"); process.exit(1); }
s = s.replace(re, (_m, ws, obj) => `${ws}const HUMAN_PW_FIXED = ${obj};${ws}const HUMAN_PW = process.env.STACK_HUMAN_PASSWORD ? { root: process.env.STACK_HUMAN_PASSWORD, sara: process.env.STACK_HUMAN_PASSWORD, ana: process.env.STACK_HUMAN_PASSWORD, marta: process.env.STACK_HUMAN_PASSWORD } : HUMAN_PW_FIXED;`);
fs.writeFileSync(f, s);
console.log("Arnés parcheado para contraseña efímera");
