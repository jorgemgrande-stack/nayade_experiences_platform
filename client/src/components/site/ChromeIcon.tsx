import { lazy, Suspense, type ReactNode } from "react";
import { FEATURE_ICON_COMPONENTS } from "@/components/site/featureIcons";
import { CustomSvgIcon } from "@/components/site/CustomSvgIcon";
import { cn } from "@/lib/utils";
import type { ChromeIconAdv } from "@shared/studio/chromeAdvanced";
import type { PageBlock } from "@shared/pageBlocks";

/** ES-044: icono propio de un enlace o una acción de la cabecera (uno de serie o un SVG propio saneado); nunca rompe la cabecera. */
export function ChromeIcon({ ic, className }: { ic: ChromeIconAdv; className?: string }) {
  const size = ic.size ?? 18;
  const style = { width: size, height: size };
  if (ic.svg) return <CustomSvgIcon svg={ic.svg} className={cn("shrink-0", className)} />;
  const Icon = ic.icon ? FEATURE_ICON_COMPONENTS[ic.icon] : undefined;
  return Icon ? <Icon aria-hidden="true" className={cn("shrink-0", className)} style={style} /> : null;
}

/** Texto de un enlace con su icono (antes o después); con «solo icono» el texto queda para los lectores de pantalla. */
export function ChromeLabel({ ic, label }: { ic: ChromeIconAdv | undefined; label: ReactNode }) {
  if (!ic || (!ic.svg && !ic.icon)) return <>{label}</>;
  const size = ic.size ?? 18;
  const icon = ic.svg ? <span className="inline-flex shrink-0" style={{ width: size, height: size }}><ChromeIcon ic={ic} className="h-full w-full" /></span> : <ChromeIcon ic={ic} />;
  return (
    <>
      {!ic.after && icon}
      {ic.only ? <span className="sr-only">{label}</span> : label}
      {ic.after && icon}
    </>
  );
}

const PageBlocksView = lazy(() => import("@/components/site/PageBlocksView").then((m) => ({ default: m.PageBlocksView })));

/** ES-044: contenido libre (bloques de un global publicado) dentro de la cabecera, el pie o un megamenú. */
export function ComposedBlocks({ blocks }: { blocks: PageBlock[] }) {
  return (
    <Suspense fallback={null}>
      <PageBlocksView blocks={blocks} />
    </Suspense>
  );
}
