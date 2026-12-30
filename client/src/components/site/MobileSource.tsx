import { useActiveBreakpoints } from "@/hooks/useSiteBreakpoints";

/** `<source>` de la imagen para móvil: el corte es el del sitio (ES-047; por defecto 767 px). */
export function MobileSource({ src }: { src: string }) {
  const bp = useActiveBreakpoints();
  return <source media={`(max-width: ${bp.tablet - 1}px)`} srcSet={src} />;
}
