/**
 * Web › Idiomas (E-1): idiomas de la web de la empresa y estado de la traducción de cada página.
 * Nada se traduce ni se publica solo: cada idioma y cada traducción los valida una persona.
 * Diseño: docs/architecture/studio-multidioma.md.
 */
import { useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { Languages } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toastError } from "@/components/admin/PanelStates";
import { localeAutonym } from "@/hooks/useSiteLocale";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { PanelError } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import CmsSectionNav from "./CmsSectionNav";
import { StudioPermissionNotice } from "@/hooks/useStudioPermissions";

export default function Idiomas() {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const cfg = trpc.cms.i18nConfig.useQuery();
  const pages = trpc.cms.sitePages.useQuery();
  const [code, setCode] = useState("");
  const refresh = () => {
    void utils.cms.i18nConfig.invalidate();
    void utils.cms.pageTranslations.invalidate();
  };
  const opts = { onSuccess: refresh, onError: (e: unknown) => toastError(e) };
  const add = trpc.cms.i18nAddLocale.useMutation({ ...opts, onSuccess: () => { setCode(""); refresh(); toast.success(tx("Idioma añadido en borrador. No es público hasta que lo valides.")); } });
  const setValidated = trpc.cms.i18nSetLocaleValidated.useMutation(opts);
  const remove = trpc.cms.i18nRemoveLocale.useMutation(opts);
  const settings = trpc.cms.i18nSettings.useMutation(opts);
  const extra = (cfg.data?.locales ?? []).filter((l) => !l.isDefault);
  const plan = trpc.cms.i18nPlan.useQuery(undefined, { retry: false });
  const maxLocales = plan.data?.maxLocales ?? null;
  const full = !!maxLocales && extra.length + 1 >= maxLocales;

  return (
    <AdminLayout>
      <div className="space-y-8">
        <CmsSectionNav />
        <StudioPermissionNotice level="admin" />
        <PanelPageHeader
          className="mb-0"
          icon={<Languages />}
          title={tx("Idiomas de tu web")}
          description={tx("El idioma principal es «{v}». Añade otros y traduce tus páginas a mano: no se traduce nada automáticamente y un idioma solo se ve en tu web cuando lo validas, página a página.", { v: localeAutonym(cfg.data?.defaultLocale ?? "es") })}
        />
        {cfg.isError && <PanelError error={cfg.error} onRetry={() => void cfg.refetch()} />}

        <section aria-labelledby="idiomas-h" className="space-y-3">
          <h2 id="idiomas-h" className="text-lg font-semibold">{tx("Idiomas")}</h2>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => { e.preventDefault(); if (code.trim()) add.mutate({ locale: code }); }}
          >
            <div>
              <Label htmlFor="nuevo-idioma">{tx("Código del idioma (de, en, fr, pt-br…)")}</Label>
              <Input id="nuevo-idioma" value={code} onChange={(e) => setCode(e.target.value)} maxLength={35} className="w-48" />
            </div>
            <Button type="submit" disabled={add.isPending || !code.trim() || full}>{tx("Añadir idioma")}</Button>
          </form>
          {maxLocales && (
            <p className="text-sm text-muted-foreground">{tx("Tu plan incluye {max} idiomas en total, con el principal. En uso: {used}.", { max: maxLocales, used: extra.length + 1 })}</p>
          )}
          {extra.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tx("Tu web está solo en el idioma principal.")}</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {extra.map((l) => (
                <li key={l.locale} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <span className="font-medium">{localeAutonym(l.locale)} <span className="text-muted-foreground">({l.locale})</span></span>
                  <span className="flex items-center gap-2">
                    <Badge variant={l.status === "validated" ? "default" : "secondary"}>{l.status === "validated" ? tx("Validado: visible") : tx("Borrador: no visible")}</Badge>
                    <Button size="sm" variant="outline" onClick={() => setValidated.mutate({ locale: l.locale, validated: l.status !== "validated" })}>
                      {l.status === "validated" ? tx("Retirar de la web") : tx("Validar idioma")}
                    </Button>
                    {l.status !== "validated" && (
                      <Button size="sm" variant="ghost" onClick={() => remove.mutate({ locale: l.locale })}>{tx("Quitar")}</Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {extra.length > 0 && (
            <div className="space-y-2 rounded-md border p-3 text-sm">
              <p className="font-medium">{tx("Si una página no está traducida")}</p>
              <label className="flex items-center gap-2">
                <input type="radio" name="fallback" checked={cfg.data?.fallback !== "default"} onChange={() => settings.mutate({ fallback: "hide" })} />{tx("No mostrarla en ese idioma (recomendado)")}</label>
              <label className="flex items-center gap-2">
                <input type="radio" name="fallback" checked={cfg.data?.fallback === "default"} onChange={() => settings.mutate({ fallback: "default" })} />{tx("Mostrar la del idioma principal, indicándolo (sin indexar)")}</label>
            </div>
          )}
        </section>

        {extra.length > 0 && (
          <section aria-labelledby="compra-h" className="space-y-3">
            <h2 id="compra-h" className="text-lg font-semibold">{tx("Recorrido de compra")}</h2>
            <p className="text-sm text-muted-foreground">{tx("Revisa lo que falta antes de vender en un idioma: fichas, opciones, condiciones y textos de compra (checkout, confirmación, bono y recordatorios).")}</p>
            <ul className="divide-y rounded-md border">
              {extra.map((l) => <PurchaseRow key={l.locale} locale={l.locale} />)}
            </ul>
          </section>
        )}

        {extra.length > 0 && (
          <section aria-labelledby="paginas-h" className="space-y-3">
            <h2 id="paginas-h" className="text-lg font-semibold">{tx("Traducción de páginas")}</h2>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left"><tr><th className="p-2">{tx("Página")}</th>{extra.map((l) => <th key={l.locale} className="p-2">{localeAutonym(l.locale)}</th>)}</tr></thead>
                <tbody>
                  {(pages.data ?? []).map((p) => (
                    <PageRow key={p.slug} slug={p.slug} title={p.title} locales={extra.map((l) => l.locale)} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </AdminLayout>
  );
}

function PurchaseRow({ locale }: { locale: string }) {
  const tx = useStudioText();
  const q = trpc.cms.i18nPurchaseReadiness.useQuery({ locale }, { retry: false });
  const areas = { texts: tx("Textos de compra de la plataforma (no disponibles en este idioma)"), products: tx("Fichas de producto sin traducir"), options: tx("Opciones sin traducir"), policies: tx("Condiciones sin traducir") };
  return (
    <li className="space-y-1 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{localeAutonym(locale)}</span>
        {q.data && <Badge variant={q.data.ready ? "default" : "secondary"}>{q.data.ready ? tx("Compra completa") : tx("Faltan traducciones")}</Badge>}
        {q.isError && <span className="text-muted-foreground">{tx("No se ha podido comprobar.")}</span>}
      </div>
      {q.data?.items.map((i) => (
        <p key={i.area} className="break-words text-muted-foreground">
          <span className="font-medium text-foreground">{areas[i.area]}</span>
          {i.area !== "texts" && <>: {i.missing.slice(0, 8).join(", ")}{i.missing.length > 8 ? ` (+${i.missing.length - 8})` : ""}</>}
        </p>
      ))}
    </li>
  );
}

function PageRow({ slug, title, locales }: { slug: string; title: string; locales: string[] }) {
  const tx = useStudioText();
  const q = trpc.cms.pageTranslations.useQuery({ slug });
  return (
    <tr className="border-t">
      <td className="p-2 font-medium">{title}</td>
      {locales.map((loc) => {
        const s = q.data?.find((x) => x.locale === loc);
        const label = !s || !s.exists ? tx("Sin traducir") : s.status === "validated" ? (s.hasPendingChanges ? tx("Validada, con cambios") : tx("Validada")) : tx("Borrador");
        return (
          <td key={loc} className="p-2">
            <Link href={`/admin/cms/idiomas/${slug}/${loc}`} aria-label={`${label}: ${title} (${loc})`} className="underline-offset-2 hover:underline">{label}</Link>
            {s?.principalChanged && <span className="ml-2 text-xs text-warning">{tx("el original ha cambiado")}</span>}
          </td>
        );
      })}
    </tr>
  );
}
