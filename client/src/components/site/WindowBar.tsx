/** Barra de una ventana de navegador de adorno: puntos, título y dirección. La usan el marco de «Imagen» y el de las pestañas. */
import type { FrameDots } from "@shared/pageBlocks";
import { cn } from "@/lib/utils";

const COLORS = ["bg-red-400/80", "bg-amber-400/80", "bg-emerald-400/80"];
const GREY = "bg-foreground/25";
/** Texto legible sobre un color de barra propio */
const inkOn = (hex: string): string => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#111111" : "#ffffff";
};

export function WindowBar({ title, url, dots = "color", barColor }: { title?: string; url?: string; dots?: FrameDots; barColor?: string }) {
  const own = /^#[0-9a-f]{6}$/i.test(barColor ?? "") ? barColor! : undefined;
  // Sin título se ve siempre una dirección (la de siempre); con título, solo la que se haya escrito
  const address = url || (title ? "" : "tu-empresa.example");
  return (
    <div data-window-bar className="flex h-9 items-center gap-3 border-b border-border bg-muted px-3" style={own ? { backgroundColor: own, color: inkOn(own) } : undefined} aria-hidden>
      {dots !== "none" && (
        <span className="flex shrink-0 gap-1.5">
          {COLORS.map((c, i) => <i key={c} className={cn("h-2.5 w-2.5 rounded-full", dots === "muted" || (dots === "first" && i > 0) ? GREY : c)} />)}
        </span>
      )}
      {title && <span className={cn("min-w-0 truncate text-xs font-medium", !own && "text-foreground", !address && "flex-1")}>{title}</span>}
      {address && <span className={cn("min-w-0 flex-1 truncate rounded-md bg-background px-3 py-0.5 text-center text-xs text-muted-foreground")}>{address}</span>}
    </div>
  );
}
