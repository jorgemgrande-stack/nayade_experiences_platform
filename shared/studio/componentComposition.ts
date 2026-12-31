/**
 * Elephant Studio ES-039: transformar un componente existente en una COMPOSICIÓN personalizable.
 *
 * Cuando la estructura de serie de un módulo (pestañas, apartados plegables, ventajas, tarjetas) se queda corta, «Convertir en
 * composición» lo sustituye por bloques normales —secciones, títulos, textos, imágenes, botones, iconos— que ya se pueden
 * reordenar, mover, estilar y exponer como propiedades de un componente. Es una operación pura y sin pérdida de contenido:
 * el texto, las imágenes y los enlaces del módulo pasan a los bloques nuevos; el resto del módulo (su aspecto de serie) se
 * sustituye por el de los bloques. Las pestañas conservan su comportamiento con el motor de interacciones (ES-038): cada
 * botón elige una pestaña y cada panel solo se ve cuando su pestaña está activa.
 */
import { createBlock, type BlockDataMap, type PageBlock, type SectionLayout, hasOwnH1 } from "../pageBlocks";
import { checkConversion, losslessPlan, type ConversionCheck } from "./compositionLossless";

export const COMPOSABLE_TYPES = ["tabs", "accordion", "features", "cards"] as const;
export type ComposableType = (typeof COMPOSABLE_TYPES)[number];
export const canCompose = (b: PageBlock): boolean => (COMPOSABLE_TYPES as readonly string[]).includes(b.type);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const paragraphs = (s: string): string => s.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");

const heading = (title: string, level: "h2" | "h3" = "h3", subtitle = ""): PageBlock => createBlock("heading", { eyebrow: "", title, subtitle, level, align: "left" }) as PageBlock;
const textBlock = (html: string): PageBlock => createBlock("text", { title: "", html, align: "left" }) as PageBlock;
const imageBlock = (url: string, alt: string): PageBlock => createBlock("image", { url, alt, ...(alt ? {} : { decorative: "on" as const }) }) as PageBlock;
const buttonBlock = (label: string, url: string, variant: "primary" | "outline" | "link" = "link"): PageBlock => createBlock("button", { label, url, variant, align: "left" }) as PageBlock;

function section(layout: SectionLayout, columns: PageBlock[][]): PageBlock {
  const s = createBlock("section", { layout });
  return { ...s, data: { ...s.data, columns: columns.map((blocks) => ({ blocks })) } } as PageBlock;
}

/** Contenido del panel de una pestaña, con el orden y la imagen que ya tenía (la imagen primero, como en el módulo de serie). */
function tabPanel(t: BlockDataMap["tabs"]["items"][number]): PageBlock[] {
  const out: PageBlock[] = [];
  if (t.imageUrl) out.push(imageBlock(t.imageUrl, t.imageAlt ?? ""));
  if (t.title) out.push(heading(t.title));
  if (t.text) out.push(textBlock(paragraphs(t.text)));
  const bullets = (t.bullets ?? "").split(/\n/).map((x) => x.trim()).filter(Boolean);
  if (bullets.length) out.push(textBlock(`<ul>${bullets.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`));
  if (t.linkLabel && t.linkUrl) out.push(buttonBlock(t.linkLabel, t.linkUrl));
  return out.length ? out : [textBlock("<p></p>")];
}

const cols = (n: string | undefined): number => (n === "2" ? 2 : n === "4" ? 4 : 3);
const LAYOUT_BY_COLS: Record<number, SectionLayout> = { 1: "1", 2: "1-1", 3: "1-1-1", 4: "1-1-1-1" };

/** Reparte columnas ya hechas en secciones de `perRow` columnas (la última fila se rellena con columnas vacías para conservar el reparto). */
function rows(columns: PageBlock[][], perRow: number): PageBlock[] {
  const out: PageBlock[] = [];
  for (let i = 0; i < columns.length; i += perRow) {
    const slice = columns.slice(i, i + perRow);
    while (slice.length < perRow) slice.push([]);
    out.push(section(LAYOUT_BY_COLS[perRow], slice));
  }
  return out;
}

/**
 * Bloques que sustituyen al módulo, o null si no se puede convertir. El bloque original NO se modifica. Los identificadores son nuevos,
 * y el estado de la composición usa una clave propia (`tabs-…`).
 */
export function toComposition(block: PageBlock, opts: Parameters<typeof losslessPlan>[1] = {}): PageBlock[] | null {
  // Tarjetas y ventajas: conversión sin pérdidas (ver compositionLossless.ts)
  const lossless = losslessPlan(block, opts);
  if (lossless) return "reason" in lossless ? null : lossless.blocks;
  if (block.type === "tabs") {
    const d = block.data;
    if (!d.items.length) return null;
    const out: PageBlock[] = [];
    if (d.title || d.intro) out.push(heading(d.title || "", "h2", d.intro ?? ""));
    // Los botones eligen la pestaña por estado propio (sin el módulo de pestañas): `setState` sobre la misma clave
    const stateKey = `tabs-${block.id.replace(/[^a-z0-9]/gi, "").slice(-8) || "x"}`.toLowerCase();
    const selectors = d.items.map((t, i) => {
      const b = buttonBlock(t.label || `${i + 1}`, "", "outline");
      return {
        ...b,
        interact: {
          on: [{ id: `sel${i + 1}`, on: "click" as const, do: [{ kind: "setState" as const, key: stateKey, value: String(i) }] }],
          react: [
            ...(i === 0 ? [{ key: stateKey, is: "", data: { variant: "primary" } }] : []),
            { key: stateKey, is: String(i), data: { variant: "primary" } },
          ],
        },
      } as PageBlock;
    });
    out.push(section(selectors.length <= 4 ? LAYOUT_BY_COLS[selectors.length] : "1", selectors.length <= 4 ? selectors.map((s) => [s]) : [selectors]));
    d.items.forEach((t, i) => {
      const panel = section("1", [tabPanel(t)]);
      const react = [
        ...(i > 0 ? [{ key: stateKey, is: "", hidden: true }] : []),
        ...d.items.flatMap((_, j) => (j === i ? [] : [{ key: stateKey, is: String(j), hidden: true }])),
      ];
      out.push({ ...panel, interact: { react } } as PageBlock);
    });
    return out;
  }
  if (block.type === "accordion") {
    const d = block.data;
    const out: PageBlock[] = [];
    if (d.title) out.push(heading(d.title, "h2"));
    for (const it of d.items) out.push(section("1", [[heading(it.title), textBlock(paragraphs(it.text))]]));
    return out;
  }
  if (block.type === "features") {
    const d = block.data;
    const columns = d.items.map((it) => {
      const c: PageBlock[] = [createBlock("icon", { icon: it.icon || "star", ...(it.svg ? { svg: it.svg } : {}), label: "", alt: "", size: "m", align: "left", shape: "circle", color: "brand" }) as PageBlock];
      if (it.title) c.push(heading(it.title));
      if (it.text) c.push(textBlock(paragraphs(it.text)));
      if (it.linkLabel && it.linkUrl) c.push(buttonBlock(it.linkLabel, it.linkUrl));
      return c;
    });
    return [...(d.title ? [heading(d.title, "h2", d.intro)] : []), ...rows(columns, cols(d.columns))];
  }
  if (block.type === "cards") {
    const d = block.data;
    const columns = d.items.map((it) => {
      const c: PageBlock[] = [];
      if (it.imageUrl) c.push(imageBlock(it.imageUrl, it.imageAlt));
      if (it.title) c.push(heading(it.title));
      if (it.text) c.push(textBlock(paragraphs(it.text)));
      if (it.buttonLabel && it.buttonUrl) c.push(buttonBlock(it.buttonLabel, it.buttonUrl, "outline"));
      return c;
    });
    return [...(d.title ? [heading(d.title, "h2", d.intro)] : []), ...rows(columns, cols(d.columns))];
  }
  return null;
}

/**
 * Contexto de la conversión, el mismo para la comprobación previa y para la sustitución: el módulo que aportaba el titular
 * principal de la página lo sigue aportando tras convertirlo.
 */
function planOptions(list: readonly PageBlock[], target: PageBlock, ancestors: number): { first: boolean; nested: boolean } {
  const titled = list.findIndex((b) => (b.type === "slideshow" ? !!b.data.slides[0]?.title : b.type !== "heading" && !!(b.data as { title?: string }).title));
  return { first: !hasOwnH1(list) && titled >= 0 && list[titled].id === target.id, nested: ancestors > 0 };
}

/** Sustituye en una lista (a cualquier profundidad) el bloque `id` por su composición; devuelve también los identificadores nuevos del primer nivel. */
export function replaceWithComposition(list: readonly PageBlock[], id: string): { blocks: PageBlock[]; created: string[] } | null {
  let created: string[] = [];
  let done = false;
  const walk = (l: readonly PageBlock[], depth: number): PageBlock[] => l.flatMap((b) => {
    if (!done && b.id === id) {
      const comp = toComposition(b, planOptions(list, b, depth));
      if (!comp) return [b];
      done = true;
      created = comp.map((x) => x.id);
      return comp;
    }
    if (b.type === "section" || b.type === "modal") return [{ ...b, data: { ...b.data, columns: b.data.columns.map((c) => ({ blocks: walk(c.blocks, depth + 1) })) } } as PageBlock];
    return [b];
  });
  const blocks = walk(list, 0);
  return done ? { blocks, created } : null;
}

/**
 * Comprobación previa de «Convertir en composición»: qué bloques saldrían, cuántos ocuparía la página (límite) y qué se perdería.
 * No cambia nada. Tarjetas y ventajas dicen exactamente lo que no tiene destino; el resto de tipos se convierten como siempre.
 */
export function planConversion(list: readonly PageBlock[], id: string): ConversionCheck | null {
  let target: PageBlock | null = null;
  let ancestors = 0;
  const find = (l: readonly PageBlock[], depth: number) => {
    for (const b of l) {
      if (target) return;
      if (b.id === id) { target = b; ancestors = depth; return; }
      if (b.type === "section" || b.type === "modal") for (const c of b.data.columns) find(c.blocks, depth + 1);
    }
  };
  find(list, 0);
  if (!target) return null;
  const t = target as PageBlock;
  const plan = losslessPlan(t, planOptions(list, t, ancestors));
  if (plan) return checkConversion(list, plan, t, undefined, ancestors);
  const blocks = toComposition(t);
  if (!blocks) return { ok: false, reason: { code: "type" } };
  return checkConversion(list, { blocks, losses: [], notes: [] }, t, undefined, ancestors);
}
