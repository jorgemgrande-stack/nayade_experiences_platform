/**
 * Ajustes de SEO de una página y del sitio (inspector de Elephant Studio, sin bloque seleccionado). Todo con controles:
 * quien lo maneja nunca escribe JSON. Se guarda aparte de los bloques (como el resto de ajustes de la página).
 *
 *  - Página: no indexar, imagen para compartir, migas (activar, página superior, nombre por idioma) y datos estructurados.
 *  - Sitio: nombre de «Inicio» por idioma, migas en todas las páginas y reglas de robots.txt.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import ImageUploader from "@/components/ImageUploader";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { useStudioPermissions } from "@/hooks/useStudioPermissions";
import { homeCrumbLabel, PAGE_SEO_LIMITS, robotsPath, type JsonLdKind, type PageSeoEntry, type SiteSeo } from "@shared/studio/pageSeo";
import type { SitePage } from "@/components/admin/studio/PageSettings";

const NONE = "__none__";
const MODE_DEFAULT = "__site__";

const LOCALE_NAMES: Record<string, string> = { es: "Español", de: "Deutsch", en: "English", fr: "Français", it: "Italiano", pt: "Português", ca: "Català" };

function useSiteLocales(): string[] {
  const cfg = trpc.cms.i18nConfig.useQuery(undefined, { retry: false });
  return useMemo(() => {
    const list = (cfg.data?.locales ?? []).map((l) => l.locale);
    const def = cfg.data?.defaultLocale ?? "es";
    return list.length ? list : [def];
  }, [cfg.data]);
}

export function PageSeoSettings({ page, pages }: { page: SitePage; pages: SitePage[] }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const perms = useStudioPermissions();
  const q = trpc.cms.getPageSeo.useQuery({ slug: page.slug });
  const locales = useSiteLocales();
  const [entry, setEntry] = useState<PageSeoEntry>({});
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (q.data) {
      setEntry(q.data.entry as PageSeoEntry);
      setDirty(false);
    }
  }, [q.data, page.slug]);
  const save = trpc.cms.setPageSeo.useMutation({
    onSuccess: () => {
      toast.success(tx("Ajustes de SEO guardados"));
      setDirty(false);
      void utils.cms.getPageSeo.invalidate({ slug: page.slug });
      void utils.cms.pagePreview.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const patch = (p: Partial<PageSeoEntry>) => {
    setEntry((e) => ({ ...e, ...p }));
    setDirty(true);
  };
  const bc = entry.breadcrumb ?? {};
  const setBc = (p: Partial<NonNullable<PageSeoEntry["breadcrumb"]>>) => patch({ breadcrumb: { ...bc, ...p } });
  const siteDefault = (q.data?.site as SiteSeo | undefined)?.breadcrumbsDefault === true;
  const modeValue = bc.mode ?? MODE_DEFAULT;
  const parents = pages.filter((p) => p.slug !== page.slug && p.isPublished && !p.isHome);
  const ld = entry.jsonLd ?? {};
  const setLd = (k: JsonLdKind, on: boolean) => patch({ jsonLd: { ...ld, [k]: on ? undefined : false } });
  const canEdit = perms.canPublish;

  return (
    <section className="min-w-0 max-w-full space-y-3 break-words" aria-labelledby="ps-seo-h">
      <div>
        <h3 id="ps-seo-h" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Buscadores y redes: ajustes avanzados")}</h3>
        <p className="text-xs text-muted-foreground">{tx("Controla si esta página aparece en los buscadores, con qué imagen se comparte y qué migas y datos estructurados lleva.")}</p>
      </div>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label htmlFor="ps-noindex" className="font-normal">{tx("No mostrar esta página en los buscadores")}</Label>
          <p className="text-xs text-muted-foreground">{tx("Añade «noindex» y la quita del sitemap. La página sigue visible para quien tenga el enlace.")}</p>
        </div>
        <Switch className="shrink-0" id="ps-noindex" checked={entry.noindex === true} disabled={!canEdit} onCheckedChange={(v) => patch({ noindex: v ? true : undefined })} />
      </div>

      <div className="space-y-1.5">
        <ImageUploader label={tx("Imagen para compartir en redes (opcional)")} value={entry.ogImageUrl ?? ""} onChange={(u) => patch({ ogImageUrl: u || undefined })} />
        <p className="text-xs text-muted-foreground">{tx("Sin imagen propia se usa la de tu empresa. Recomendado: 1200 × 630 píxeles.")}</p>
      </div>

      <fieldset className="min-w-0 space-y-2 rounded-lg border border-border p-3">
        <legend className="px-1 text-xs font-medium">{tx("Migas de pan")}</legend>
        <div className="space-y-1.5">
          <Label htmlFor="ps-bc-mode">{tx("Migas en esta página")}</Label>
          <Select value={modeValue} onValueChange={(v) => setBc({ mode: v === MODE_DEFAULT ? undefined : (v as "on" | "off") })} disabled={!canEdit || page.isHome}>
            <SelectTrigger id="ps-bc-mode" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={MODE_DEFAULT}>{siteDefault ? tx("Como el resto del sitio (activadas)") : tx("Como el resto del sitio (desactivadas)")}</SelectItem>
              <SelectItem value="on">{tx("Mostrar migas")}</SelectItem>
              <SelectItem value="off">{tx("No mostrar migas")}</SelectItem>
            </SelectContent>
          </Select>
          {page.isHome && <p className="text-xs text-muted-foreground">{tx("La portada no lleva migas.")}</p>}
        </div>
        {!page.isHome && (bc.mode === "on" || (!bc.mode && siteDefault)) && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="ps-bc-parent">{tx("Página superior")}</Label>
              <Select value={bc.parentSlug ?? NONE} onValueChange={(v) => setBc({ parentSlug: v === NONE ? undefined : v })} disabled={!canEdit}>
                <SelectTrigger id="ps-bc-parent" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{tx("Ninguna (cuelga de Inicio)")}</SelectItem>
                  {parents.map((p) => <SelectItem key={p.slug} value={p.slug}>{p.title}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ps-bc-label">{tx("Nombre en las migas (opcional)")}</Label>
              <Input id="ps-bc-label" value={bc.label ?? ""} maxLength={PAGE_SEO_LIMITS.label} placeholder={page.title} disabled={!canEdit} onChange={(e) => setBc({ label: e.target.value || undefined })} />
            </div>
            {locales.length > 1 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium">{tx("Nombre por idioma (opcional)")}</p>
                {locales.map((l) => (
                  <div key={l} className="flex items-center gap-2">
                    <Label htmlFor={`ps-bc-${l}`} className="w-20 shrink-0 text-xs font-normal">{LOCALE_NAMES[l] ?? l}</Label>
                    <Input id={`ps-bc-${l}`} value={bc.labels?.[l] ?? ""} maxLength={PAGE_SEO_LIMITS.label} disabled={!canEdit} onChange={(e) => setBc({ labels: { ...(bc.labels ?? {}), [l]: e.target.value } })} />
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </fieldset>

      <fieldset className="min-w-0 space-y-2 rounded-lg border border-border p-3">
        <legend className="px-1 text-xs font-medium">{tx("Datos estructurados para Google")}</legend>
        <p className="text-xs text-muted-foreground">{tx("Se generan solos según lo que hay en la página. Apaga el que no quieras.")}</p>
        {([
          ["webPage", tx("Datos de la página (y de la empresa en la portada)")],
          ["faq", tx("Preguntas frecuentes (si la página tiene un bloque de preguntas)")],
          ["product", tx("Producto y precio (si es la ficha de un producto)")],
        ] as Array<[JsonLdKind, string]>).map(([k, label]) => (
          <div key={k} className="flex items-center justify-between gap-3">
            <Label htmlFor={`ps-ld-${k}`} className="min-w-0 font-normal">{label}</Label>
            <Switch className="shrink-0" id={`ps-ld-${k}`} checked={ld[k] !== false} disabled={!canEdit} onCheckedChange={(v) => setLd(k, v)} />
          </div>
        ))}
      </fieldset>

      <Button className="w-full" disabled={!dirty || !canEdit || save.isPending} onClick={() => save.mutate({ slug: page.slug, entry: entry as Record<string, unknown> })}>
        {save.isPending ? tx("Guardando…") : tx("Guardar ajustes de SEO")}
      </Button>
    </section>
  );
}

/** Ajustes de todo el sitio: «Inicio» en las migas, migas por defecto y reglas de robots.txt. */
export function SiteSeoSettings() {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const perms = useStudioPermissions();
  const q = trpc.cms.getPageSeo.useQuery({ slug: "inicio" });
  const locales = useSiteLocales();
  const [site, setSite] = useState<SiteSeo>({});
  const [disallow, setDisallow] = useState("");
  const [allow, setAllow] = useState("");
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    const s = q.data.site as SiteSeo;
    setSite(s);
    setDisallow((s.robotsDisallow ?? []).join("\n"));
    setAllow((s.robotsAllow ?? []).join("\n"));
    setDirty(false);
  }, [q.data]);
  const save = trpc.cms.setSiteSeo.useMutation({
    onSuccess: () => {
      toast.success(tx("Ajustes del sitio guardados"));
      setDirty(false);
      void utils.cms.getPageSeo.invalidate();
      void utils.cms.pagePreview.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const patch = (p: Partial<SiteSeo>) => {
    setSite((s) => ({ ...s, ...p }));
    setDirty(true);
  };
  const lines = (v: string) => v.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const invalid = [...lines(disallow), ...lines(allow)].filter((l) => !robotsPath(l));
  const canEdit = perms.canPublish;
  return (
    <section className="min-w-0 max-w-full space-y-3 break-words" aria-labelledby="ss-seo-h">
      <div>
        <h3 id="ss-seo-h" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Buscadores: ajustes de todo el sitio")}</h3>
        <p className="text-xs text-muted-foreground">{tx("Valen para todas las páginas. Si no tocas nada, tu web se comporta como siempre.")}</p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="ss-bc-default" className="min-w-0 font-normal">{tx("Mostrar migas de pan en todas las páginas")}</Label>
        <Switch className="shrink-0" id="ss-bc-default" checked={site.breadcrumbsDefault === true} disabled={!canEdit} onCheckedChange={(v) => patch({ breadcrumbsDefault: v ? true : undefined })} />
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-medium">{tx("Nombre de «Inicio» en las migas")}</p>
        {locales.map((l) => (
          <div key={l} className="flex items-center gap-2">
            <Label htmlFor={`ss-home-${l}`} className="w-20 shrink-0 text-xs font-normal">{LOCALE_NAMES[l] ?? l}</Label>
            <Input id={`ss-home-${l}`} value={site.homeLabels?.[l] ?? ""} maxLength={PAGE_SEO_LIMITS.label} placeholder={homeCrumbLabel(l, {})} disabled={!canEdit} onChange={(e) => patch({ homeLabels: { ...(site.homeLabels ?? {}), [l]: e.target.value } })} />
          </div>
        ))}
      </div>
      <fieldset className="min-w-0 space-y-2 rounded-lg border border-border p-3">
        <legend className="px-1 text-xs font-medium">{tx("Reglas para rastreadores (robots.txt)")}</legend>
        <p className="text-xs text-muted-foreground">{tx("El panel y la API siempre quedan protegidos. Escribe una ruta por línea, empezando por «/».")}</p>
        <div className="space-y-1.5">
          <Label htmlFor="ss-robots-dis">{tx("Rutas que no deben rastrearse")}</Label>
          <Textarea id="ss-robots-dis" rows={3} value={disallow} placeholder="/privado/" disabled={!canEdit} onChange={(e) => { setDisallow(e.target.value); setDirty(true); }} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ss-robots-allow">{tx("Excepciones permitidas")}</Label>
          <Textarea id="ss-robots-allow" rows={2} value={allow} placeholder="/privado/publico/" disabled={!canEdit} onChange={(e) => { setAllow(e.target.value); setDirty(true); }} />
        </div>
        {invalid.length > 0 && <p role="alert" className="text-xs text-destructive">{tx("Estas rutas no valen y se ignorarán: {rutas}", { rutas: invalid.join(", ") })}</p>}
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="ss-robots-ai" className="min-w-0 font-normal">{tx("Pedir a los rastreadores de IA que no usen mi web")}</Label>
          <Switch className="shrink-0" id="ss-robots-ai" checked={site.robotsBlockAiBots === true} disabled={!canEdit} onCheckedChange={(v) => patch({ robotsBlockAiBots: v ? true : undefined })} />
        </div>
      </fieldset>
      <Button
        className="w-full"
        disabled={!dirty || !canEdit || save.isPending}
        onClick={() => save.mutate({ site: { ...site, robotsDisallow: lines(disallow).filter((l) => robotsPath(l)), robotsAllow: lines(allow).filter((l) => robotsPath(l)) } as Record<string, unknown> })}
      >
        {save.isPending ? tx("Guardando…") : tx("Guardar ajustes del sitio")}
      </Button>
    </section>
  );
}
