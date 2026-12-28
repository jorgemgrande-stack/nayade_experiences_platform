/**
 * Botón flotante «Volver arriba» (ES-019). Aparece al desplazarse y lleva al inicio de la página; opcional por empresa
 * (Studio → Cabecera y pie). Sin animaciones si la persona prefiere menos movimiento.
 */
import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";
import { useLocation } from "wouter";
import { useSiteLocale } from "@/hooks/useSiteLocale";
import { cn } from "@/lib/utils";

const LABEL: Record<string, string> = { es: "Volver arriba", de: "Nach oben", en: "Back to top" };

export default function BackToTopButton({ side = "right" }: { side?: "left" | "right" }) {
  const [shown, setShown] = useState(false);
  const [location] = useLocation();
  const { locale } = useSiteLocale();
  useEffect(() => {
    const onScroll = () => setShown(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [location]);
  if (!shown || location.startsWith("/admin")) return null;
  const label = LABEL[locale.slice(0, 2).toLowerCase()] ?? LABEL.es;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
      className={cn("fixed bottom-24 z-40 flex h-11 w-11 items-center justify-center rounded-full border border-border bg-background/95 text-foreground shadow-lg backdrop-blur transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", side === "left" ? "left-4" : "right-4")}
    >
      <ArrowUp className="h-5 w-5" aria-hidden />
    </button>
  );
}
