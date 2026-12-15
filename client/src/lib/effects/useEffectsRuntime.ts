/** Carga el motor de efectos solo cuando la página tiene alguno, y lo rehace al cambiar los bloques o el dispositivo. */
import { useEffect, useRef, useState, type RefObject } from "react";
import type { PageBlock } from "@shared/pageBlocks";
import { hasEffects } from "@shared/studio/effects";
import type { FxRuntime } from "./runtime";

const deviceNow = () => (window.innerWidth < 768 ? "mobile" : window.innerWidth < 1024 ? "tablet" : "desktop") as "mobile" | "tablet" | "desktop";
const reducedQuery = "(prefers-reduced-motion: reduce)";

/** Orden de prueba desde el editor: cambia `nonce` para volver a reproducir */
export interface FxPlay { nonce: number; blockId: string; step?: number; effectId?: string }

export function useEffectsRuntime(rootRef: RefObject<HTMLElement | null>, blocks: PageBlock[], opts: { enabled: boolean; labels: { pause: string; play: string }; play?: FxPlay | null }) {
  const active = opts.enabled && hasEffects(blocks);
  const [device, setDevice] = useState(() => (typeof window === "undefined" ? "desktop" : deviceNow()));
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(reducedQuery).matches);
  const [runtime, setRuntime] = useState<FxRuntime | null>(null);
  const labels = useRef(opts.labels);
  labels.current = opts.labels;

  useEffect(() => {
    if (!active) return;
    const resize = () => setDevice(deviceNow());
    const mq = window.matchMedia?.(reducedQuery);
    const motion = () => setReduced(!!mq?.matches);
    window.addEventListener("resize", resize);
    mq?.addEventListener?.("change", motion);
    return () => { window.removeEventListener("resize", resize); mq?.removeEventListener?.("change", motion); };
  }, [active]);

  useEffect(() => {
    if (!active) return;
    let dead = false;
    let mounted: FxRuntime | null = null;
    import("./runtime")
      .then(({ mountEffects }) => {
        if (dead || !rootRef.current) return;
        mounted = mountEffects(rootRef.current, blocks, { device, reduced, labels: labels.current });
        setRuntime(mounted);
      })
      // Sin motor, la página se ve entera y sus botones funcionan
      .catch(() => rootRef.current?.querySelectorAll("[data-fx-wait]").forEach((el) => el.removeAttribute("data-fx-wait")));
    return () => { dead = true; mounted?.destroy(); setRuntime(null); };
  }, [active, blocks, device, reduced, rootRef]);

  const played = useRef(0);
  useEffect(() => {
    const p = opts.play;
    if (!runtime || !p || p.nonce === played.current) return;
    played.current = p.nonce;
    runtime.play(p.blockId, p.step, p.effectId);
  }, [runtime, opts.play]);

  return active;
}
