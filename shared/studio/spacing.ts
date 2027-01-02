/**
 * Espaciado de precisión (ES-010): márgenes y rellenos exactos por lado y por dispositivo, además de los pasos predefinidos.
 *
 * Es una propiedad OPCIONAL y ACOTADA de un bloque (`block.space`): sin ella, el bloque se comporta exactamente como antes. Los valores son
 * números con unidad de una lista cerrada, dentro de límites por unidad; el CSS lo construye siempre el servidor/cliente a partir de esos
 * números (nunca texto libre). Los márgenes negativos están permitidos solo en px y rem y con un tope pequeño.
 */
import { DEVICES, type Device } from "../pageBlocks";
import { DEVICE_MEDIA } from "./responsive";

export const SPACE_SIDES = ["mt", "mr", "mb", "ml", "pt", "pr", "pb", "pl"] as const;
export type SpaceSide = (typeof SPACE_SIDES)[number];
export const SPACE_UNITS = ["px", "rem", "%", "vw"] as const;
export type SpaceUnit = (typeof SPACE_UNITS)[number];

export interface SpaceValue { v: number; u: SpaceUnit }
export type SpaceSides = Partial<Record<SpaceSide, SpaceValue>>;
/** Valores por dispositivo (cada uno solo se aplica en su tamaño). */
export type BlockSpace = Partial<Record<Device, SpaceSides>>;

/** Límites por unidad: [mínimo, máximo]. Los rellenos nunca bajan de 0. */
const LIMITS: Record<SpaceUnit, readonly [number, number]> = { px: [-120, 800], rem: [-8, 50], "%": [0, 100], vw: [0, 50] };
const isMargin = (s: SpaceSide) => s[0] === "m";
const SIDE_CSS: Record<SpaceSide, string> = {
  mt: "margin-top", mr: "margin-right", mb: "margin-bottom", ml: "margin-left",
  pt: "padding-top", pr: "padding-right", pb: "padding-bottom", pl: "padding-left",
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Valida un valor: unidad de la lista, número finito, límites de esa unidad y, en rellenos, sin negativos. `null` si no es válido. */
export function normalizeSpaceValue(side: SpaceSide, raw: unknown): SpaceValue | null {
  if (!isObj(raw)) return null;
  const u = (SPACE_UNITS as readonly unknown[]).includes(raw.u) ? (raw.u as SpaceUnit) : null;
  const n = typeof raw.v === "number" ? raw.v : NaN;
  if (!u || !Number.isFinite(n)) return null;
  const [lo, hi] = LIMITS[u];
  const min = isMargin(side) ? lo : 0;
  const v = Math.round(Math.min(hi, Math.max(min, n)) * 100) / 100;
  return { v, u };
}

/** Normaliza lo que llega del cliente. `undefined` si no queda nada (lo no usado no se guarda). */
export function normalizeSpace(raw: unknown): BlockSpace | undefined {
  if (!isObj(raw)) return undefined;
  const out: BlockSpace = {};
  for (const d of DEVICES) {
    const src = raw[d];
    if (!isObj(src)) continue;
    const sides: SpaceSides = {};
    for (const s of SPACE_SIDES) {
      const val = normalizeSpaceValue(s, src[s]);
      if (val) sides[s] = val;
    }
    if (Object.keys(sides).length) out[d] = sides;
  }
  return Object.keys(out).length ? out : undefined;
}

/** CSS (por dispositivo) de los valores propios del bloque. `""` si no hay ninguno. `sel` ya viene acotado por el llamador. */
export function spaceCss(space: BlockSpace | undefined, sel: string, padSel: string = sel): string {
  if (!space) return "";
  return DEVICES.map((d) => {
    const sides = space[d];
    if (!sides) return "";
    const decl = (keep: (s: SpaceSide) => boolean) => SPACE_SIDES.filter((s) => sides[s] && keep(s)).map((s) => `${SIDE_CSS[s]}:${sides[s]!.v}${sides[s]!.u}!important`).join(";");
    const rule = (selector: string, body: string) => (body ? `${selector}{${body}}` : "");
    // Con caja, los márgenes van al marco y los rellenos a la caja; sin ella, todo junto como siempre
    const css = padSel === sel ? rule(sel, decl(() => true)) : rule(sel, decl(isMargin)) + rule(padSel, decl((s) => !isMargin(s)));
    return css ? `@media ${DEVICE_MEDIA[d]}{${css}}` : "";
  }).join("");
}

/** Cambia (o quita, con `undefined`) un lado de un dispositivo. Devuelve `undefined` si el bloque se queda sin espaciado propio. */
export function setSpaceSide(space: BlockSpace | undefined, device: Device, side: SpaceSide, value: SpaceValue | undefined): BlockSpace | undefined {
  const sides: SpaceSides = { ...(space?.[device] ?? {}) };
  if (value) sides[side] = value;
  else delete sides[side];
  return normalizeSpace({ ...(space ?? {}), [device]: sides });
}

/** Copia el espaciado de un dispositivo a los demás («Aplicar a todos»). */
export function copySpaceToAll(space: BlockSpace | undefined, from: Device): BlockSpace | undefined {
  const src = space?.[from];
  if (!src) return space;
  return normalizeSpace(Object.fromEntries(DEVICES.map((d) => [d, src])));
}
