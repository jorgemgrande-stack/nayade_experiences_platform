// Resume ci-out/recorridos.ndjson en Markdown (esperado / real / veredicto por paso).
import fs from "node:fs";
const f = (process.env.OUT_DIR ?? "ci-out") + "/recorridos.ndjson";
if (!fs.existsSync(f)) { console.log("Sin pasos registrados."); process.exit(0); }
const filas = fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const out = [`## Recorridos transversales · perfil \`${process.env.LAB_PERFIL || "A"}\``, ""];
let esc = "";
for (const x of filas) {
  if (x.escenario !== esc) { esc = x.escenario; out.push("", `### ${esc}`, "", "| Paso | Esperado | Real | Veredicto |", "|---|---|---|---|"); }
  const c = (t) => String(t ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  out.push(`| ${c(x.id)} | ${c(x.esperado)} | ${c(x.real)} | ${x.veredicto} |`);
}
const n = (v) => filas.filter((x) => x.veredicto === v).length;
out.push("", `ok: **${n("ok")}** · FALLA: **${n("FALLA")}** · observado: **${n("observado")}** · no medible: **${n("no-medible")}**`);
console.log(out.join("\n"));
