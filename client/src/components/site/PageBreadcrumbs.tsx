/**
 * Migas de pan de una página pública (Elephant Studio › Ajustes de la página). Apagadas de serie: sin ajuste activo no
 * se pinta nada. Los nombres y la jerarquía los decide el servidor (en el idioma de la página); aquí solo se muestran, con
 * el marcado accesible habitual (`nav` + lista ordenada + `aria-current` en la última). Los datos estructurados
 * BreadcrumbList van en el HTML servido, con los mismos nombres y enlaces.
 */
import { Fragment } from "react";
import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import type { PageCrumbs } from "@/lib/pageCrumbs";

/** `data` llega con la propia página (sin consulta aparte: las migas no empujan el contenido al aparecer). */
export default function PageBreadcrumbs({ data }: { data: PageCrumbs | null | undefined }) {
  const crumbs = data?.crumbs;
  if (!crumbs || crumbs.length < 2) return null;
  return (
    <nav aria-label={data?.ariaLabel} data-page-breadcrumbs="" className="container pt-4 text-sm text-muted-foreground">
      <ol className="flex flex-wrap items-center gap-1.5">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <Fragment key={`${c.path}-${i}`}>
              <li>
                {last ? (
                  <span aria-current="page" className="font-medium text-foreground">{c.name}</span>
                ) : (
                  <Link href={c.path} className="underline-offset-4 hover:text-foreground hover:underline">{c.name}</Link>
                )}
              </li>
              {!last && <li aria-hidden="true"><ChevronRight className="h-3.5 w-3.5" /></li>}
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
