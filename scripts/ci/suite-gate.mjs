// Pausa de publicaciones cuando la suite completa en segundo plano ha fallado (docs/elephant-source/DESPLIEGUE_RAPIDO.md).
//
// Entrada (stdin): JSON `[{ sha, message, suite: "success"|"failure"|"pending"|null }]` de los últimos commits de la rama,
// del más reciente al más antiguo. Salida: texto con el diagnóstico; código 0 = se puede publicar, 3 = pausado.
// Manda el resultado concluyente MÁS RECIENTE. Pendiente o sin resultado no pausa (la suite va en segundo plano).
// Una corrección o reversión se publica declarándolo en el mensaje del commit: `Corrige-suite: <sha que falló>`.

export function evaluar(commits, actual) {
  const lista = Array.isArray(commits) ? commits : [];
  const i = lista.findIndex((c) => c.suite === "success" || c.suite === "failure");
  if (i < 0 || lista[i].suite === "success") return { pausado: false, texto: "Suite completa: sin fallos pendientes." };
  const fallo = lista[i];
  // El primero que falló tras el último verde: los intermedios sin resultado quedan como sospechosos
  let j = i;
  while (j + 1 < lista.length && lista[j + 1].suite !== "success") j++;
  const sospechosos = lista.slice(i, j + 1).map((c) => c.sha.slice(0, 12));
  const verde = lista[j + 1]?.sha?.slice(0, 12) ?? "desconocido";
  const primero = [...lista.slice(i, j + 1)].reverse().find((c) => c.suite === "failure") ?? fallo;
  const corrige = lista.slice(0, i).concat(actual ? [actual] : []).some((c) => {
    const m = /^Corrige-suite:\s*([0-9a-f]{7,40})\s*$/m.exec(c.message ?? "");
    return !!m && lista.slice(i, j + 1).some((x) => x.sha.startsWith(m[1]));
  });
  const texto = `Suite completa FALLIDA en ${fallo.sha.slice(0, 12)}. Primer fallo registrado: ${primero.sha.slice(0, 12)}. Último verde: ${verde}. Commits bajo sospecha: ${sospechosos.join(", ")}.`;
  if (corrige) return { pausado: false, texto: `${texto} Se publica una corrección declarada (Corrige-suite); su propia suite decidirá.` };
  return { pausado: true, texto: `${texto} Publicaciones PAUSADAS: corregir o revertir con «Corrige-suite: ${primero.sha.slice(0, 12)}» en el mensaje.` };
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  const data = JSON.parse(raw);
  const r = evaluar(data.commits, data.actual);
  console.log(r.texto);
  process.exitCode = r.pausado ? 3 : 0;
}

if (process.argv[1] && import.meta.url.endsWith("suite-gate.mjs") && process.argv[1].endsWith("suite-gate.mjs")) main();
