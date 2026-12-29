/**
 * Ejecutor de animaciones de Elephant Studio (ES-042). Envuelve el bloque en `[data-qr="id"]` con el CSS de `shared/studio/anim`.
 * Mismo motor en la web publicada, la Vista previa y el lienzo («probar en el lienzo»). En el lienzo de edición no se anima nada
 * hasta que se pide la prueba. IntersectionObserver pone en marcha y pausa fuera de pantalla; con `prefers-reduced-motion` no se
 * observa nada y el CSS ya desactiva el movimiento.
 */
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { animCss, animProgress, animTrigger, parallaxOffset, scrollProgress, type BlockAnim } from "@shared/studio/anim";
import { useIx } from "@/lib/interactions/IxRuntime";

const listeners = new Set<() => void>();
let previewId: string | null = null;
/** «Probar en el lienzo»: `null` detiene la prueba. */
export function setAnimPreview(id: string | null): void {
  previewId = id;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const usePreviewId = () => useSyncExternalStore(subscribe, () => previewId, () => null);

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function AnimFrame({ id, anim, editing, children }: { id: string; anim: BlockAnim; editing: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const ix = useIx();
  const testing = usePreviewId() === id;
  const live = !editing || testing;
  const trig = animTrigger(anim);
  const stateOn = trig === "state" && !!anim.stateKey && (ix?.state[anim.stateKey] ?? "") === (anim.stateIs ?? "");

  // Disparador por estado de ES-038
  useEffect(() => {
    const el = ref.current;
    if (!el || !live || trig !== "state") return;
    if (stateOn) el.setAttribute("data-qa", "on"); else el.removeAttribute("data-qa");
  }, [live, trig, stateOn]);

  // Al aparecer / pausa fuera de pantalla (también para al cargar y bucles: no gasta fuera de pantalla)
  useEffect(() => {
    const el = ref.current;
    if (!el || !live || !(trig === "view" || (trig === "scroll" && !!anim.draw)) || typeof IntersectionObserver === "undefined" || reduced()) return;
    const loops = anim.iterations === 0;
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        if (e.isIntersecting) el.setAttribute("data-qa", "on");
        else if (loops) el.removeAttribute("data-qa");
      }
    }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [live, trig, anim.draw, anim.iterations]);

  // Pausa fuera de pantalla de las animaciones «al cargar»
  useEffect(() => {
    const el = ref.current;
    if (!el || !live || trig !== "load" || anim.iterations !== 0 || typeof IntersectionObserver === "undefined" || reduced()) return;
    const io = new IntersectionObserver((es) => { for (const e of es) el.style.animationPlayState = e.isIntersecting ? "running" : "paused"; });
    io.observe(el);
    return () => io.disconnect();
  }, [live, trig, anim.iterations]);

  // Trazado SVG: cada forma se normaliza a longitud 1 para animar stroke-dashoffset
  useEffect(() => {
    const el = ref.current;
    if (!el || !anim.draw) return;
    el.querySelectorAll("svg path,svg line,svg polyline,svg polygon,svg circle,svg ellipse,svg rect").forEach((s) => s.setAttribute("pathLength", "1"));
  }, [anim.draw, children]);

  // Progreso ligado al scroll y parallax
  useEffect(() => {
    const el = ref.current;
    const wantScroll = (trig === "scroll" && !!anim.keyframes) || !!anim.parallax;
    if (!el || !live || !wantScroll || reduced()) return;
    let raf = 0;
    let visible = true;
    const run = () => {
      raf = 0;
      if (!visible) return;
      const r = el.getBoundingClientRect();
      const p = scrollProgress(r.top, r.height, window.innerHeight);
      if (trig === "scroll" && anim.keyframes) el.style.setProperty("--qa-p", String(Math.round(animProgress(anim, p) * 1000) / 1000));
      if (anim.parallax) el.style.setProperty("--qa-py", String(parallaxOffset(anim.parallax, p)));
    };
    const tick = () => { if (!raf) raf = requestAnimationFrame(run); };
    const io = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((es) => { visible = es.some((e) => e.isIntersecting); tick(); }, { rootMargin: "100px" });
    io?.observe(el);
    window.addEventListener("scroll", tick, { passive: true });
    window.addEventListener("resize", tick, { passive: true });
    run();
    return () => {
      window.removeEventListener("scroll", tick);
      window.removeEventListener("resize", tick);
      io?.disconnect();
      if (raf) cancelAnimationFrame(raf);
      el.style.removeProperty("--qa-p");
      el.style.removeProperty("--qa-py");
    };
  }, [live, trig, anim]);

  const css = live ? animCss(id, anim, { force: testing && trig !== "scroll" && trig !== "load" }) : "";
  return (
    <div ref={ref} data-qr={id} data-qa={testing && trig !== "scroll" ? "on" : undefined}>
      {css && <style>{css}</style>}
      {children}
    </div>
  );
}
