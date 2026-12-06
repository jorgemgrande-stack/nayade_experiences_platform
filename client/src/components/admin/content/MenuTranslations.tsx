/**
 * Menús en un idioma adicional: la estructura y el orden son los de la principal; aquí se escriben las etiquetas (y el
 * enlace de lo que no es una página propia) y se ve si el destino existe en ese idioma. Se aplica al guardar.
 */
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CornerDownRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { useStudioText } from "@/components/admin/studio/useStudioText";

type Item = { id: number; label: string; url: string | null; parentId: number | null; sortOrder: number; isActive: boolean };

export function MenuTranslations({ locale, zone }: { locale: string; zone: "header" | "footer" }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const language = localeAutonym(locale);
  const menu = trpc.cms.getMenuItems.useQuery({ zone });
  const translations = trpc.cms.contentTranslations.useQuery({ entityType: "menu_item", locale }, { refetchOnMount: "always" });
  const overview = trpc.cms.pagesOverview.useQuery(undefined, { refetchOnMount: "always" });
  const save = trpc.cms.saveContentTranslation.useMutation();
  const validate = trpc.cms.validateContentTranslation.useMutation();

  if (menu.isLoading || translations.isLoading) return <PanelLoading label={tx("Cargando…")} />;
  if (menu.isError || translations.isError) return <PanelError error={menu.error ?? translations.error} onRetry={() => { void menu.refetch(); void translations.refetch(); }} />;
  const items = (menu.data ?? []) as Item[];
  if (!items.length) return <PanelEmpty title={tx("Este menú está vacío")} description={tx("Los enlaces se crean en la versión principal y aquí se traducen.")} />;
  const ordered = items.filter((i) => i.parentId === null).sort((a, b) => a.sortOrder - b.sortOrder)
    .flatMap((root) => [root, ...items.filter((i) => i.parentId === root.id).sort((a, b) => a.sortOrder - b.sortOrder)]);
  const byKey = new Map((translations.data ?? []).map((t) => [t.entityKey, t]));

  /** Estado del destino en este idioma, si es una página propia. */
  const destination = (url: string | null): { page: boolean; state?: string; path?: string | null } => {
    if (!url || !/^\/[^/?#]*$/.test(url)) return { page: false };
    const page = overview.data?.pages.find((p) => (url === "/" ? p.isHome : p.slug === url.slice(1)));
    if (!page) return { page: false };
    const v = page.versions.find((x) => x.locale === locale);
    return { page: true, state: v?.state ?? "missing", path: v?.publicPath ?? null };
  };

  const apply = async (item: Item, fields: Record<string, string>) => {
    const key = String(item.id);
    const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => v.trim()));
    try {
      await save.mutateAsync({ entityType: "menu_item", entityKey: key, locale, fields: clean });
      if (Object.keys(clean).length) await validate.mutateAsync({ entityType: "menu_item", entityKey: key, locale });
      toast.success(tx("Guardado en {language}", { language }));
    } catch (e) {
      toast.error((e as Error).message);
    }
    await Promise.all([utils.cms.contentTranslations.invalidate(), utils.public.getMenuItems.invalidate()]);
  };

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{tx("Escribe las etiquetas en {language}. El orden y los enlaces del menú son los de la versión principal; los enlaces a tus páginas van solos a su versión en este idioma.", { language })}</p>
      <ul className="divide-y divide-border rounded-xl border border-border bg-background">
        {ordered.map((item) => (
          <MenuRow
            key={item.id}
            item={item}
            locale={locale}
            fields={byKey.get(String(item.id))?.fields ?? {}}
            published={byKey.get(String(item.id))?.status === "validated"}
            destination={destination(item.url)}
            busy={save.isPending || validate.isPending}
            onSave={(fields) => void apply(item, fields)}
          />
        ))}
      </ul>
    </div>
  );
}

function MenuRow({ item, locale, fields, published, destination, busy, onSave }: {
  item: Item; locale: string; fields: Record<string, string>; published: boolean;
  destination: { page: boolean; state?: string; path?: string | null }; busy: boolean; onSave: (fields: Record<string, string>) => void;
}) {
  const tx = useStudioText();
  const [label, setLabel] = useState(fields.label ?? "");
  const [url, setUrl] = useState(fields.url ?? "");
  useEffect(() => { setLabel(fields.label ?? ""); setUrl(fields.url ?? ""); }, [fields.label, fields.url]);
  const changed = label !== (fields.label ?? "") || url !== (fields.url ?? "") || (!!label && !published);
  return (
    <li className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-end">
      <div className="min-w-0 md:w-56">
        <p className="flex items-center gap-1 font-medium">{item.parentId !== null && <CornerDownRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />}<span className="overflow-hidden text-ellipsis whitespace-nowrap">{item.label}</span></p>
        <p className="break-all text-xs text-muted-foreground">{item.url ?? tx("sin enlace")}</p>
        <div className="flex flex-wrap gap-1">
          <StatusBadge tone={published ? "success" : "neutral"}>{published ? tx("Traducido") : tx("Sin traducir")}</StatusBadge>
          {destination.page && destination.state === "missing" && <StatusBadge tone="warning">{tx("Falta la página en este idioma")}</StatusBadge>}
          {destination.page && destination.state === "draft" && <StatusBadge tone="warning">{tx("Destino en borrador")}</StatusBadge>}
          {destination.page && destination.path && <StatusBadge tone="info">{destination.path}</StatusBadge>}
        </div>
      </div>
      <div className="flex-1 space-y-1">
        <Label htmlFor={`menu-${item.id}-label`}>{tx("Etiqueta")}</Label>
        <Input id={`menu-${item.id}-label`} lang={locale} value={label} maxLength={128} placeholder={item.label} onChange={(e) => setLabel(e.target.value)} />
      </div>
      {!destination.page && (
        <div className="flex-1 space-y-1">
          <Label htmlFor={`menu-${item.id}-url`}>{tx("Enlace propio (opcional)")}</Label>
          <Input id={`menu-${item.id}-url`} value={url} maxLength={512} placeholder={item.url ?? ""} onChange={(e) => setUrl(e.target.value)} />
        </div>
      )}
      <Button type="button" variant="outline" disabled={busy || !changed} onClick={() => onSave({ label, url: destination.page ? "" : url })}>{tx("Guardar")}</Button>
    </li>
  );
}
