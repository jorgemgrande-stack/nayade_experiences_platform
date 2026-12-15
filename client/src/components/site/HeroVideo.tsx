import { useEffect, useState } from "react";
import { Pause, Play } from "lucide-react";
import { videoEmbedUrl } from "@shared/videoEmbed";
import { useMarketingConsent } from "@/hooks/useMarketingConsent";

const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Parámetros para que el reproductor de un tercero se comporte como un fondo: sin sonido, sin mandos y en bucle. */
export function backgroundEmbedSrc(src: string): string {
  if (src.includes("vimeo.com")) return `${src}?background=1&muted=1&loop=1&autopause=0`;
  const id = src.split("/").pop();
  return `${src}?autoplay=1&mute=1&loop=1&playlist=${id}&controls=0&rel=0&playsinline=1&modestbranding=1`;
}

/**
 * Vídeo de fondo de una portada, encima de su imagen de respaldo y con botón de pausa. Con movimiento reducido no
 * arranca solo. YouTube y Vimeo solo se cargan con consentimiento de publicidad; sin él queda la imagen.
 */
export function HeroVideo({ url, poster, labels }: { url: string; poster: string; labels: { pause: string; play: string } }) {
  const embed = videoEmbedUrl(url);
  const consent = useMarketingConsent();
  const [playing, setPlaying] = useState(() => !reducedMotion());
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (!el) return;
    el.muted = true;
    if (playing) void el.play().catch(() => setPlaying(false));
    else el.pause();
  }, [el, playing, url]);
  if (embed && !consent) return null;
  return (
    <>
      <div className="pointer-events-none absolute inset-0 overflow-hidden [container-type:size]" aria-hidden="true" data-hero-video={playing ? "on" : "off"}>
        {embed ? (
          playing && <iframe src={backgroundEmbedSrc(embed)} title="" tabIndex={-1} allow="autoplay; encrypted-media" className="absolute left-1/2 top-1/2 h-[max(100cqh,56.25cqw)] w-[max(100cqw,177.78cqh)] max-w-none -translate-x-1/2 -translate-y-1/2 border-0" />
        ) : (
          <video ref={setEl} src={url} poster={poster || undefined} muted loop playsInline preload="metadata" className="h-full w-full object-cover" />
        )}
      </div>
      <button type="button" onClick={(e) => { e.stopPropagation(); setPlaying((p) => !p); }} aria-label={playing ? labels.pause : labels.play} title={playing ? labels.pause : labels.play} className="absolute right-3 top-24 z-20 flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white">
        {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
      </button>
    </>
  );
}
