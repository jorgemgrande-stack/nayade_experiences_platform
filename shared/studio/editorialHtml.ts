/**
 * Normalización EDITORIAL del texto enriquecido (distinta del saneamiento de seguridad).
 *
 * - Seguridad: `sanitizeRichHtml` (servidor) decide qué etiquetas y atributos se admiten. Esto NO la sustituye ni la
 *   relaja: el texto normalizado se guarda igualmente por esa vía.
 * - Editorial: esta función solo ordena el contenido que una persona decide limpiar (botón «Limpiar formato» del
 *   editor): párrafos vacíos, tiras de espacios duros, saltos repetidos, restos de Word y etiquetas repetidas.
 *   También ordena listas (sin párrafo alrededor, sin elementos vacíos, listas de viñetas partidas) y quita <font>.
 *   Conserva negritas, cursivas, enlaces, listas, imágenes y los espacios duros con sentido (p. ej. «10 km»).
 * - Es pura y no se aplica sola a nada: las páginas ya publicadas no cambian hasta que alguien limpia y guarda.
 */
const NBSP = "(?:&nbsp;|\\u00a0)";
const INLINE = "strong|b|em|i|u|span";

export function normalizeEditorialHtml(input: string): string {
  let s = String(input ?? "");
  for (let pass = 0; pass < 6; pass++) {
    const before = s;
    // Restos de Word: marcas «o:p» y clases Mso*
    s = s.replace(/<\/?o:p[^>]*>/gi, "").replace(/\sclass="(?:Mso[\w-]*\s*)+"/gi, "").replace(/\sclass=""/g, "");
    // Etiquetas <font> (restos de procesadores de texto): se quita la etiqueta y se conserva el texto
    s = s.replace(/<\/?font(?:\s[^>]*)?>/gi, "");
    // Contenedores sin atributos que no aportan nada
    s = s.replace(/<span>([\s\S]*?)<\/span>/gi, "$1");
    // Etiquetas de formato repetidas o partidas: <strong><strong>x</strong></strong>, </strong><strong>
    for (const t of ["strong", "b", "em", "i", "u"]) {
      s = s.replace(new RegExp(`<${t}>(\\s*)<${t}>`, "gi"), `<${t}>$1`).replace(new RegExp(`</${t}>(\\s*)</${t}>`, "gi"), `</${t}>$1`);
      s = s.replace(new RegExp(`</${t}>(\\s*)<${t}>`, "gi"), "$1");
    }
    // Formato vacío
    s = s.replace(new RegExp(`<(${INLINE})>(?:\\s|${NBSP})*</\\1>`, "gi"), "");
    // Espacios duros: una tira de dos o más pasa a un espacio normal; el suelto entre palabras se respeta
    s = s.replace(new RegExp(`(?:${NBSP}|\\s){2,}`, "g"), (m) => (/\n/.test(m) && !new RegExp(NBSP).test(m) ? m : " "));
    // Saltos de línea: ninguno suelto al final o al principio del párrafo; tres o más seguidos pasan a dos
    s = s.replace(/(?:<br\s*\/?>\s*)+(?=<\/(?:p|li|h[1-6])>)/gi, "").replace(/(<(?:p|li|h[1-6])(?:\s[^>]*)?>)(?:\s*<br\s*\/?>)+/gi, "$1");
    s = s.replace(/(?:<br\s*\/?>\s*){3,}/gi, "<br><br>");
    // Espacios al principio y al final de cada bloque
    s = s.replace(new RegExp(`(<(?:p|li|h[1-6])(?:\\s[^>]*)?>)(?:\\s|${NBSP})+`, "gi"), "$1").replace(new RegExp(`(?:\\s|${NBSP})+(</(?:p|li|h[1-6])>)`, "gi"), "$1");
    // Listas: sin párrafo alrededor (<p><ul>…</ul></p>), sin elementos ni listas vacías, y listas de viñetas partidas se unen
    s = s.replace(/<p(?:\s[^>]*)?>\s*(<(ul|ol)(?:\s[^>]*)?>[\s\S]*?<\/\2>)\s*<\/p>/gi, "$1");
    s = s.replace(new RegExp(`<li(?:\\s[^>]*)?>(?:\\s|${NBSP}|<br\\s*/?>)*</li>`, "gi"), "").replace(/<(ul|ol)(?:\s[^>]*)?>\s*<\/\1>/gi, "");
    s = s.replace(/<\/ul>\s*<ul>/gi, "");
    // Bloques vacíos (sin imágenes ni enlaces)
    s = s.replace(new RegExp(`<(p|h[1-6])(?:\\s[^>]*)?>(?:\\s|${NBSP}|<br\\s*/?>)*</\\1>`, "gi"), "");
    if (s === before) break;
  }
  return s.trim();
}
