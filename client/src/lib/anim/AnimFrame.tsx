/**
 * Ejecutor de animaciones de Elephant Studio (ES-042). Envuelve el bloque en `[data-qr="id"]` con el CSS de `shared/studio/anim`.
 * Mismo motor en la web publicada, la Vista previa y el lienzo («probar en el lienzo»). En el lienzo de edición no se anima nada
 * hasta que se pide la prueba. IntersectionObserver pone en marcha y pausa fuera de pantalla; con `prefers-reduced-motion` no se
 * observa nada y el CSS ya desactiva el movimiento.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Pause, Play } from "lucide-react";
import { animCss, animProgress, animTrigger, parallaxOffset, scrollProgress, type BlockAnim } from "@shared/studio/anim";
import { doneKey, pauseKey, playKey, seqKey } from "@shared/studio/ixState";
import { useIx } from "@/lib/interactions/IxRuntime";
import { useSiteLocale } from "@/hooks/useSiteLocale";

interface Preview { id: string | null; /** Cabezal del editor (0-1); `null` = reproducción normal */ scrub: number | null; /** Cada reinicio pedido en el editor suma uno */ tick: number }
const listeners = new Set<() => void>();
let preview: Preview = { id: null, scrub: null, tick: 0 };
const SERVER_PREVIEW: Preview = { id: null, scrub: null, tick: 0 };
const publish = (p: Preview) => { preview = p; listeners.forEach((l) => l()); };
/** «Probar en el lienzo»: `null` detiene la prueba. `scrub` deja la animación quieta en ese punto (0-1) del recorrido. */
export function setAnimPreview(id: string | null, opts: { scrub?: number | null } = {}): void {
  publish({ id, scrub: id ? (opts.scrub ?? null) : null, tick: preview.tick });
}
/** «Reiniciar» en el editor: vuelve a empezar la animación en prueba. */
export function restartAnimPreview(): void {
  publish({ ...preview, scrub: null, tick: preview.tick + 1 });
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const usePreview = () => useSyncExternalStore(subscribe, () => preview, () => SERVER_PREVIEW);

/** Vuelve a empezar las animaciones de un elemento (y de sus formas SVG) sin tocar el resto de la página. */
function restartEl(el: HTMLElement): void {
  const shapes = Array.from(el.querySelectorAll<SVGElement>("svg path,svg line,svg polyline,svg polygon,svg circle,svg ellipse,svg rect"));
  el.style.animation = "none";
  shapes.forEach((s) => { s.style.animation = "none"; });
  void el.offsetWidth;
  el.style.removeProperty("animation");
  shapes.forEach((s) => s.style.removeProperty("animation"));
}

const CONTROL_WORDS: Record<string, { pause: string; play: string }> = {
  es: { pause: "Pausar la animación", play: "Reanudar la animación" },
  de: { pause: "Animation anhalten", play: "Animation fortsetzen" },
  en: { pause: "Pause animation", play: "Resume animation" },
};

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function AnimFrame({ id, anim, editing, children }: { id: string; anim: BlockAnim; editing: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const ix = useIx();
  const pv = usePreview();
  const testing = pv.id === id;
  const scrub = testing ? pv.scrub : null;
  const live = !editing || testing;
  const [userPaused, setUserPaused] = useState(false);
  const cw = CONTROL_WORDS[useSiteLocale().locale.slice(0, 2).toLowerCase()] ?? CONTROL_WORDS.es;
  const paused = userPaused || ix?.state[pauseKey(id)] === "1";
  const playN = ix?.state[playKey(id)];
  const trig = animTrigger(anim);
  const stateOn = trig === "state" && !!anim.stateKey && (ix?.state[anim.stateKey] ?? "") === (anim.stateIs ?? "");
  // Encadenada: empieza cuando termina la animación de otro componente
  const afterOn = trig === "after" && !!anim.after && ix?.state[doneKey(anim.after.id)] === "1";
  const seqGroup = anim.seq?.group;
  const seqOn = !!seqGroup && ix?.state[seqKey(seqGroup)] === "1";
  const setKeyRef = useRef(ix?.setKey);
  setKeyRef.current = ix?.setKey;

  // Disparador por estado de ES-038 o por el final de otra animación
  useEffect(() => {
    const el = ref.current;
    if (!el || !live || (trig !== "state" && trig !== "after")) return;
    if (stateOn || afterOn) el.setAttribute("data-qa", "on"); else el.removeAttribute("data-qa");
  }, [live, trig, stateOn, afterOn]);

  // Secuencia coordinada: cuando un miembro del grupo arranca, arrancan todos a la vez
  useEffect(() => {
    const el = ref.current;
    if (el && live && trig === "view" && seqOn && !reduced()) el.setAttribute("data-qa", "on");
  }, [live, trig, seqOn]);

  // ES-038: «ejecutar una animación» desde una regla de interacciones: la pone en marcha y la reinicia
  const firstPlay = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (firstPlay.current) { firstPlay.current = false; if (playN === undefined) return; }
    if (!el || !live || playN === undefined || reduced()) return;
    setKeyRef.current?.(doneKey(id), null);
    el.setAttribute("data-qa", "on");
    restartEl(el);
  }, [playN, live]);

  // Reiniciar desde el editor
  useEffect(() => {
    const el = ref.current;
    if (el && testing && pv.tick > 0) { setKeyRef.current?.(doneKey(id), null); restartEl(el); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pv.tick]);

  // Al aparecer / pausa fuera de pantalla (también para al cargar y bucles: no gasta fuera de pantalla)
  useEffect(() => {
    const el = ref.current;
    if (!el || !live || !(trig === "view" || (trig === "scroll" && !!anim.draw)) || typeof IntersectionObserver === "undefined" || reduced()) return;
    const loops = anim.iterations === 0;
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        if (e.isIntersecting) { el.setAttribute("data-qa", "on"); if (seqGroup) setKeyRef.current?.(seqKey(seqGroup), "1"); }
        else if (loops) el.removeAttribute("data-qa");
      }
    }, { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [live, trig, anim.draw, anim.iterations, seqGroup]);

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

  const css = live ? animCss(id, anim, { force: testing && trig !== "scroll" && trig !== "load", scrub: scrub ?? undefined }) : "";
  const showControl = !!anim.control && live && !editing && !!anim.keyframes && !reduced();
  return (
    <div ref={ref} data-qr={id} data-qa={testing && trig !== "scroll" ? "on" : undefined} data-qp={paused ? "paused" : undefined}
      onAnimationEnd={(e) => { if (e.target === e.currentTarget && ix?.chained(id) && /^q[am]-/.test(e.animationName)) ix.setKey(doneKey(id), "1"); }}
      style={showControl ? { position: "relative" } : undefined}>
      {css && <style>{css}</style>}
      {children}
      {showControl && (
        <button type="button" aria-pressed={userPaused} aria-label={userPaused ? cw.play : cw.pause} title={userPaused ? cw.play : cw.pause} onClick={() => setUserPaused((v) => !v)}
          className="absolute right-2 top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-background/90 text-foreground shadow-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {userPaused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
        </button>
      )}
    </div>
  );
}
