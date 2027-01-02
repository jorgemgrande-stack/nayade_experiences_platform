/** Fondo continuo entre bloques: tramos de una lista que comparten las capas del primero (`layers[0].span`). Sin solapes. */
import { layersSpan, type BgLayer } from "./layers";

export interface BackgroundRun { from: number; to: number }

export function backgroundRuns(blocks: ReadonlyArray<{ layers?: BgLayer[]; type: string }>): BackgroundRun[] {
  const out: BackgroundRun[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const span = layersSpan(blocks[i].layers);
    if (!span || blocks[i].type === "modal") continue;
    const to = Math.min(blocks.length - 1, i + span);
    if (to === i) continue;
    out.push({ from: i, to });
    i = to;
  }
  return out;
}
