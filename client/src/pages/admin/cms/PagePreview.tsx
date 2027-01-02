/**
 * Vista previa de una página de la web tal y como se verá al publicarla: el borrador con la cabecera, el pie y los
 * colores de la web, pintado con el mismo componente que la web pública (PageBlocksView). Se abre dentro del editor
 * (en un marco con el ancho de ordenador, tableta o móvil) o en una pestaña aparte. Solo para el equipo de la empresa.
 */
import PublicLayout from "@/components/PublicLayout";
import { ChromeDraftPreviewProvider } from "@/components/admin/studio/ChromeDraftPreviewProvider";
import { WhatsappPreviewContext } from "@/components/WhatsAppFloatingButton";
import { PageBlocksView } from "@/components/site/PageBlocksView";
import PageBreadcrumbs from "@/components/site/PageBreadcrumbs";
import { PageCrumbsProvider } from "@/lib/pageCrumbs";
import { hasOwnCrumbs } from "@shared/studio/crumbsBlock";
import { trpc } from "@/lib/trpc";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { normalizeWhatsapp } from "@shared/whatsappButton";

export default function PagePreview({ slug }: { slug: string }) {
  const tx = useStudioText();
  // `?locale=de`: borrador de la traducción a ese idioma (solo equipo; no se sirve en la web hasta validarla)
  const locale = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("locale");
  const q = trpc.cms.pagePreview.useQuery({ slug, ...(locale ? { locale } : {}) }, { retry: false, refetchOnWindowFocus: true });
  const sitePages = trpc.cms.sitePages.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const isHome = !!(sitePages.data as Array<{ slug: string; isHome: boolean }> | undefined)?.find((p) => p.slug === slug)?.isHome;
  // La ruta principal identifica a la página en cualquier idioma (el alcance del botón las trae todas)
  const path = isHome ? "/" : `/${slug}`;
  // Vista previa: el botón de WhatsApp tal y como quedará al publicar (su borrador guardado)
  const wa = trpc.whatsappButton.get.useQuery(undefined, { retry: false, refetchOnWindowFocus: true }).data;
  let draft = null;
  if (wa?.pending) {
    const { whatsapp, valid: _valid, pending: _pending, ...config } = wa;
    draft = { config, whatsapp: normalizeWhatsapp(whatsapp) ?? "" };
  }
  return (
    <WhatsappPreviewContext.Provider value={{ path, draft }}>
    <ChromeDraftPreviewProvider locale={locale} path={path}>
    <PublicLayout>
      {q.isLoading ? (
        <div className="flex min-h-[50vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : !q.data ? (
        <p className="container py-16 text-center text-muted-foreground">{tx("No se ha encontrado la página.")}</p>
      ) : q.data.blocks.length === 0 ? (
        <p className="container py-16 text-center text-muted-foreground">{tx("La página está vacía. Añade algún bloque para verla aquí.")}</p>
      ) : (
        <PageCrumbsProvider value={q.data.pageCrumbs ?? { crumbs: null, ariaLabel: "" }}>
          {!hasOwnCrumbs(q.data.blocks) && <div onClickCapture={(e) => e.preventDefault()}><PageBreadcrumbs data={q.data.pageCrumbs} /></div>}
          <PageBlocksView blocks={q.data.blocks} preview pageTitle={q.data.title} />
        </PageCrumbsProvider>
      )}
      {/* Abajo y flotante: no empuja la página, así la cabecera sobre la portada se ve como en la web publicada */}
      <div role="note" className="fixed inset-x-0 bottom-0 z-40 px-4 py-2 text-center text-sm font-medium shadow-sm" style={{ background: "#fef3c7", color: "#78350f" }}>{tx("Puedes probar los enlaces a secciones de esta página. Los enlaces a otras páginas y el envío de formularios están desactivados en la vista previa.")}{locale ? ` · ${localeAutonym(locale)}` : ""}</div>
    </PublicLayout>
    </ChromeDraftPreviewProvider>
    </WhatsappPreviewContext.Provider>
  );
}
