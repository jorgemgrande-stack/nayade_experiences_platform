import { useEffect, useRef, useState } from "react";
import type { LookVideo } from "@shared/studio/look";
import { getActiveBreakpoints, mediaFor } from "@shared/studio/siteBreakpoints";

const mobileQuery = () => mediaFor("mobile", getActiveBreakpoints());
const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Vídeo de fondo del aspecto (ES-041): archivo mp4/webm sin sonido, en bucle y sin controles, detrás del contenido. No se descarga hasta
 * que el bloque está cerca de la pantalla, se pausa al salir de ella, no se carga en móvil si así se eligió y con «reducir
 * movimiento» solo se ve la imagen de respaldo. En el editor solo se ve la imagen de respaldo.
 */
export function LookVideoBg({ video, edit }: { video: LookVideo; edit: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  const [near, setNear] = useState(false);
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    const phone = !!window.matchMedia?.(mobileQuery()).matches;
    setAllowed(!edit && !reduced() && !(phone && video.mobile === "hide"));
  }, [edit, video.mobile]);
  useEffect(() => {
    if (!allowed || !box.current || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setNear(!!e?.isIntersecting), { rootMargin: "200px" });
    io.observe(box.current);
    return () => io.disconnect();
  }, [allowed]);
  useEffect(() => {
    if (!el) return;
    el.muted = true;
    if (near) void el.play().catch(() => undefined);
    else el.pause();
  }, [el, near]);
  return (
    <div ref={box} aria-hidden="true" data-look-video className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" style={video.poster ? { backgroundImage: `url("${video.poster}")`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}>
      {allowed && (near || el) && <video ref={setEl} src={video.url} poster={video.poster} muted loop playsInline preload="none" tabIndex={-1} className="h-full w-full object-cover" />}
    </div>
  );
}
