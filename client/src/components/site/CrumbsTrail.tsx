/** Migas dentro de un bloque: heredan el color de donde están (legibles sobre foto o fondo oscuro), con zona pulsable de 44 px. */
import { ChevronRight } from "lucide-react";
import { SmartLink } from "@/components/site/SmartLink";
import { cn } from "@/lib/utils";
import type { Crumb } from "@shared/studio/pageSeo";

export function CrumbsTrail({ crumbs, ariaLabel, separator, align, preview, attrs }: { crumbs: Crumb[]; ariaLabel: string; separator?: "chevron" | "slash"; align?: string; preview?: boolean; attrs?: Record<string, unknown> }) {
  return (
    <nav {...attrs} aria-label={ariaLabel} data-page-breadcrumbs="" className="min-w-0 max-w-full text-sm">
      <ol className={cn("flex flex-wrap items-center gap-x-2", align === "center" && "justify-center", align === "right" && "justify-end")}>
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${c.path}-${i}`} className="inline-flex min-h-11 min-w-0 items-center gap-x-2">
              {last ? (
                <span aria-current="page" className="font-semibold [overflow-wrap:anywhere]">{c.name}</span>
              ) : (
                <SmartLink href={c.path} preview={preview} className="inline-flex min-h-11 min-w-11 items-center rounded-sm underline-offset-4 [overflow-wrap:anywhere] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current">
                  {c.name}
                </SmartLink>
              )}
              {!last && <span aria-hidden="true" className="inline-flex shrink-0 opacity-70">{separator === "slash" ? "/" : <ChevronRight className="h-3.5 w-3.5" />}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
