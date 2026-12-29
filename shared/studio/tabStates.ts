/**
 * ES-039: colores por estado de las pestañas (selector y panel), globales o por pestaña, por dispositivo.
 * Se guardan en una sola cadena compacta dentro de los datos del bloque: «d.s.h.b:#aabbcc;m.p.n.c:#112233».
 *   dispositivo: d = todos, t = tableta y menos (≤1023px), m = móvil (≤767px)
 *   parte:       s = selector (la pestaña), p = panel
 *   estado:      n = normal, h = al pasar el ratón, a = activo (pestaña elegida; en el panel, al pulsarlo), f = con foco de teclado
 *   propiedad:   b = fondo, c = texto, r = borde
 */
const BLOCK_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const TAB_STATE_DEVICES = [{ value: "d", label: "Todos los dispositivos" }, { value: "t", label: "Tableta y móvil" }, { value: "m", label: "Solo móvil" }] as const;
export const TAB_STATE_PARTS = [{ value: "s", label: "Pestaña (selector)" }, { value: "p", label: "Panel de contenido" }] as const;
export const TAB_STATE_STATES = [{ value: "n", label: "Normal" }, { value: "h", label: "Al pasar el ratón" }, { value: "a", label: "Activa" }, { value: "f", label: "Con foco de teclado" }] as const;
export const TAB_STATE_PROPS = [{ value: "b", label: "Fondo" }, { value: "c", label: "Texto" }, { value: "r", label: "Borde" }] as const;

const KEY_RE = /^[dtm]\.[sp]\.[nhaf]\.[bcr]$/;
const ORDER = (() => {
  const out: string[] = [];
  for (const d of TAB_STATE_DEVICES) for (const p of TAB_STATE_PARTS) for (const s of TAB_STATE_STATES) for (const r of TAB_STATE_PROPS) out.push(`${d.value}.${p.value}.${s.value}.${r.value}`);
  return out;
})();

/** Cadena → mapa clave→color (descarta lo desconocido). */
export function parseTabStates(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof v !== "string") return out;
  for (const pair of v.split(";")) {
    const i = pair.indexOf(":");
    if (i < 0) continue;
    const k = pair.slice(0, i).trim();
    const c = pair.slice(i + 1).trim();
    if (KEY_RE.test(k) && BLOCK_COLOR_RE.test(c)) out[k] = c.toLowerCase();
  }
  return out;
}

/** Mapa → cadena canónica (orden fijo); vacío si no hay nada. */
export function serializeTabStates(m: Record<string, string>): string {
  return ORDER.filter((k) => m[k] && BLOCK_COLOR_RE.test(m[k])).map((k) => `${k}:${m[k].toLowerCase()}`).join(";");
}

/** Normalizador de datos: canónico y sin basura. */
export const normalizeTabStates = (v: unknown): string => serializeTabStates(parseTabStates(v));

const PROP_CSS: Record<string, string> = { b: "background-color", c: "color", r: "border-color" };
const MEDIA: Record<string, string | null> = { d: null, t: "(max-width:1023px)", m: "(max-width:767px)" };

/**
 * CSS de los estados. `target(part)` da el selector base de cada parte (`s` = la pestaña, `p` = la caja del panel).
 * Sin valores no devuelve nada, así que una página sin estas claves no cambia.
 */
export function tabStatesCss(value: unknown, target: (part: "s" | "p") => string): string {
  const m = parseTabStates(value);
  const keys = Object.keys(m);
  if (!keys.length) return "";
  const out: string[] = [];
  for (const dev of ["d", "t", "m"]) {
    const rules: string[] = [];
    for (const part of ["s", "p"] as const) {
      for (const st of ["n", "h", "a", "f"]) {
        const decl = ["b", "c", "r"].filter((p) => m[`${dev}.${part}.${st}.${p}`]).map((p) => `${PROP_CSS[p]}:${m[`${dev}.${part}.${st}.${p}`]}`).join(";");
        if (!decl) continue;
        const base = target(part);
        const sel = st === "n" ? base
          : st === "h" ? `${base}:hover`
          : st === "f" ? (part === "s" ? `${base}:focus-visible` : `${base}:focus-within`)
          : part === "s" ? `${base}[aria-selected=true]` : `${base}:active`;
        rules.push(`${sel}{${decl}}`);
      }
    }
    if (!rules.length) continue;
    const media = MEDIA[dev];
    out.push(media ? `@media ${media}{${rules.join("")}}` : rules.join(""));
  }
  return out.join("");
}
