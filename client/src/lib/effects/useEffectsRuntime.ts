/** Carga el motor de efectos solo cuando la página tiene alguno, y lo rehace al cambiar los bloques o el dispositivo. */
import { useEffect, useRef, useState, type RefObject } from "react";
import type { PageBlock } from "@shared/pageBlocks";
import { hasEffects } from "@shared/studio/effects";
import { deviceAtWidth, getActiveBreakpoints } from "@shared/studio/siteBreakpoints";
import type { FxRuntime } from "./runtime";

const deviceNow = () => deviceAtWidth(window.innerWidth, getActiveBreakpoints());
const reducedQuery = "(prefers-reduced-motion: reduce)";

/** Orden de prueba desde el editor: cambia `nonce` para volver a reproducir */
export interface FxPlay { nonce: number; blockId: string; step?: number; effectId?: string }

export function useEffectsRuntime(rootRef: RefObject<HTMLElement | null>, blocks: PageBlock[], opts: { enabled: boolean; labels: { pause: string; play: string }; play?: FxPlay | null }) {
  const active = opts.enabled && hasEffects(blocks);
  const [device, setDevice] = useState(() => (typeof window === "undefined" ? "desktop" : deviceNow()));
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(reducedQuery).matches);
  const [runtime, setRuntime] = useState<FxRuntime | null>(null);
  /** Sube cuando el contenido se rehízo tras montar los efectos (p. ej. texto enriquecido): se montan de nuevo */
  const [rev, setRev] = useState(0);
  const remounts = useRef(0);
  useEffect(() => { remounts.current = 0; }, [blocks, device, reduced]);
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
    let watcher: MutationObserver | null = null;
    let frame = 0;
    import("./runtime")
      .then(({ mountEffects }) => {
        if (dead || !rootRef.current) return;
        mounted = mountEffects(rootRef.current, blocks, { device, reduced, labels: labels.current });
        setRuntime(mounted);
        const live = mounted;
        watcher = new MutationObserver(() => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => { if (!dead && !live.intact() && remounts.current++ < 3) setRev((n) => n + 1); });
        });
        watcher.observe(rootRef.current, { childList: true, subtree: true });
      })
      // Sin motor, la página se ve entera y sus botones funcionan
      .catch(() => rootRef.current?.querySelectorAll("[data-fx-wait]").forEach((el) => el.removeAttribute("data-fx-wait")));
    return () => { dead = true; watcher?.disconnect(); cancelAnimationFrame(frame); mounted?.destroy(); setRuntime(null); };
  }, [active, blocks, device, reduced, rootRef, rev]);

  const played = useRef(0);
  useEffect(() => {
    const p = opts.play;
    if (!runtime || !p || p.nonce === played.current) return;
    played.current = p.nonce;
    runtime.play(p.blockId, p.step, p.effectId);
  }, [runtime, opts.play]);

  return active;
}
