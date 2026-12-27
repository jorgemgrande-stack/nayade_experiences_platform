/**
 * Migas de pan de una página pública (Elephant Studio › Ajustes de la página). Apagadas de serie: sin ajuste activo no
 * se pinta nada. Los nombres y la jerarquía los decide el servidor (en el idioma de la página); aquí solo se muestran, con
 * el marcado accesible habitual (`nav` + lista ordenada + `aria-current` en la última). Los datos estructurados
 * BreadcrumbList van en el HTML servido, con los mismos nombres y enlaces.
 */
import { Fragment } from "react";
import { Link } from "wouter";
import { ChevronRight } from "lucide-react";
import { trpc } from "@/lib/trpc";

export default function PageBreadcrumbs({ slug, locale }: { slug: string; locale?: string }) {
  const q = trpc.public.getPageCrumbs.useQuery({ slug, ...(locale ? { locale } : {}) }, { retry: false, staleTime: 60_000, refetchOnWindowFocus: false });
  const crumbs = q.data?.crumbs;
  if (!crumbs || crumbs.length < 2) return null;
  return (
    <nav aria-label={q.data?.ariaLabel} data-page-breadcrumbs="" className="container pt-4 text-sm text-muted-foreground">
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
