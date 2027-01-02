/**
 * Botón flotante de WhatsApp de la web (Studio › Añadir o Sitio › Botón de WhatsApp): una sola configuración para todo
 * el sitio. Destino por número o enlace directo oficial, modelo, colores, posición, páginas y dispositivos. Solo enlaza
 * con wa.me (el visitante decide si envía el mensaje); sin servicios de chat de terceros.
 *
 * Mientras se edita, el lienzo muestra los cambios (`onDraft`). «Guardar» deja un borrador, que se ve en el lienzo y en
 * Vista previa; la web publicada solo cambia al pulsar «Publicar» en Studio.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/admin/studio/Inspector";
import { OwnSvgField } from "@/components/admin/studio/ButtonPrecisionEditor";
import { localeAutonym } from "@/hooks/useSiteLocale";
import {
  DEFAULT_WHATSAPP_BUTTON, normalizeWhatsapp, normalizeWhatsappLink, whatsappLinkAcceptsText, whatsappTarget, WHATSAPP_GREEN,
  WHATSAPP_GREETING_MAX, WHATSAPP_LABEL_MAX, WHATSAPP_LINK_MAX, WHATSAPP_MESSAGE_MAX, WHATSAPP_OFFSET_MAX, type WhatsappButtonConfig,
} from "@shared/whatsappButton";
import { useStudioText } from "@/components/admin/studio/useStudioText";

export type WhatsappDraft = { config: WhatsappButtonConfig; whatsapp: string };
/** Una página de la web, con su id estable y sus rutas públicas (una por idioma). */
export type WhatsappPageChoice = { id: number; title: string; paths: string[] };

type Form = WhatsappButtonConfig & { whatsapp: string };

export const fromServer = (d: WhatsappButtonConfig & { whatsapp: string; valid: boolean; pending?: boolean }): Form => {
  const { valid, pending: _pending, ...rest } = d;
  // Sin destino válido el botón no se ve: el interruptor lo dice así
  const usable = rest.mode === "link" ? !!normalizeWhatsappLink(rest.link) : valid;
  return { ...rest, enabled: rest.enabled && usable };
};

export function WhatsAppButtonEditor({ pages = [], onDraft, pro = false }: { pages?: WhatsappPageChoice[]; onDraft?: (draft: WhatsappDraft | null) => void; pro?: boolean }) {
  const tx = useStudioText();
  const brandName = trpc.public.getTheme.useQuery(undefined, { retry: false, refetchOnWindowFocus: false }).data?.brandName ?? "";
  const utils = trpc.useUtils();
  const q = trpc.whatsappButton.get.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const locales = trpc.public.getSiteLocales.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [v, setV] = useState<Form | null>(null);
  const [dirty, setDirty] = useState(false);
  const [more, setMore] = useState(pro);
  useEffect(() => {
    if (q.data && !v) setV(fromServer(q.data));
  }, [q.data, v]);

  const patch = (p: Partial<Form>) => {
    setV((cur) => (cur ? { ...cur, ...p } : cur));
    setDirty(true);
  };

  // El lienzo pinta lo que se está editando; al cerrar el panel vuelve a lo guardado
  const draftRef = useRef(onDraft);
  draftRef.current = onDraft;
  useEffect(() => {
    if (!v) return;
    const { whatsapp, ...config } = v;
    const paths = pages.filter((p) => config.pageIds.includes(p.id)).flatMap((p) => p.paths);
    draftRef.current?.(dirty ? { config: { ...config, pages: paths }, whatsapp: normalizeWhatsapp(whatsapp) ?? "" } : null);
  }, [v, dirty, pages]);
  useEffect(() => () => draftRef.current?.(null), []);

  const save = trpc.whatsappButton.save.useMutation({
    onSuccess: async (d) => {
      setV(fromServer(d));
      utils.whatsappButton.get.setData(undefined, d);
      setDirty(false);
      toast.success(tx("Borrador guardado. Tu web no cambia hasta que publiques."));
    },
    onError: (e) => toast.error(e.message),
  });
  const discard = trpc.whatsappButton.discard.useMutation({
    onSuccess: (d) => {
      setV(fromServer(d));
      utils.whatsappButton.get.setData(undefined, d);
      setDirty(false);
      toast.success(tx("Cambios descartados: vuelves a ver lo que está publicado."));
    },
    onError: (e) => toast.error(e.message),
  });

  const langs = locales.data?.multilingual ? locales.data.locales : [locales.data?.defaultLocale ?? "es"];
  const preview = useMemo(() => {
    if (!v) return null;
    const { whatsapp, ...config } = v;
    return langs.map((l) => ({ locale: l, target: whatsappTarget({ neutralSite: true, brandName, contact: { whatsapp: normalizeWhatsapp(whatsapp) }, whatsappButton: { ...config, enabled: true } }, l) }));
  }, [v, brandName, langs.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isError) return <p role="alert" className="text-sm text-destructive">{q.error.message}</p>;
  if (q.isLoading || !v) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label={tx("Cargando")} />;

  const link = normalizeWhatsappLink(v.link);
  const linkHasText = !!link && new URL(link).searchParams.has("text");
  const linkFixed = !!link && !whatsappLinkAcceptsText(link);
  const textField = (key: "labels" | "greetings", label: string, max: number, placeholder: string) =>
    langs.map((l) => (
      <div key={`${key}-${l}`} className="space-y-1">
        <Label htmlFor={`wa-${key}-${l}`}>{tx("{label} · {l}", { label, l: localeAutonym(l) })}</Label>
        <Input id={`wa-${key}-${l}`} maxLength={max} placeholder={placeholder} value={v[key][l] ?? ""} onChange={(e) => patch({ [key]: { ...v[key], [l]: e.target.value } } as Partial<Form>)} />
      </div>
    ));
  const range = (key: "offsetX" | "offsetY" | "mobileOffsetX" | "mobileOffsetY", label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`wa-${key}`}>{label}</Label>
      <Input id={`wa-${key}`} type="number" min={0} max={WHATSAPP_OFFSET_MAX} value={v[key]} onChange={(e) => patch({ [key]: Math.round(Math.min(WHATSAPP_OFFSET_MAX, Math.max(0, Number(e.target.value) || 0))) } as Partial<Form>)} />
    </div>
  );
  const pageChecked = (p: WhatsappPageChoice) => v.pageIds.includes(p.id);
  const togglePage = (p: WhatsappPageChoice, on: boolean) => patch({ pageIds: [...v.pageIds.filter((x) => x !== p.id), ...(on ? [p.id] : [])] });
  const check = "flex min-h-9 items-center gap-2 text-sm";

  return (
    <section aria-label={tx("Botón de WhatsApp")} className="space-y-4 pb-4">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
        <Label htmlFor="wa-enabled" className="text-sm font-medium">{tx("Mostrar el botón de WhatsApp")}</Label>
        <Switch id="wa-enabled" checked={v.enabled} onCheckedChange={(x) => patch({ enabled: x })} />
      </div>

      <Segmented
        label={tx("Destino")}
        value={v.mode}
        options={[{ value: "number", label: tx("Número") }, { value: "link", label: tx("Enlace directo") }]}
        onChange={(x) => patch({ mode: x as Form["mode"] })}
      />
      {v.mode === "number" ? (
        <div className="space-y-1">
          <Label htmlFor="wa-number">{tx("Número de WhatsApp")}</Label>
          <Input id="wa-number" inputMode="tel" value={v.whatsapp} maxLength={25} placeholder="+49 174 2013503" onChange={(e) => patch({ whatsapp: e.target.value })} />
          <p className="text-xs text-muted-foreground">{tx("Un móvil con WhatsApp. Con prefijo internacional si no es de España.")}</p>
          {!!v.whatsapp.trim() && !normalizeWhatsapp(v.whatsapp) && <p role="alert" className="text-xs text-destructive">{tx("Ese número no sirve para WhatsApp.")}</p>}
        </div>
      ) : (
        <div className="space-y-1">
          <Label htmlFor="wa-link">{tx("Enlace de WhatsApp")}</Label>
          <Input id="wa-link" inputMode="url" value={v.link} maxLength={WHATSAPP_LINK_MAX} placeholder="https://wa.me/message/…" onChange={(e) => patch({ link: e.target.value })} />
          <p className="text-xs text-muted-foreground">{tx("Admite https://wa.me/… y https://api.whatsapp.com/send?phone=…")}</p>
          {!!v.link.trim() && !link && <p role="alert" className="text-xs text-destructive">{tx("No es un enlace oficial de WhatsApp.")}</p>}
          {linkHasText && <p role="note" className="text-xs text-muted-foreground">{tx("El enlace ya lleva su mensaje: se usa ese y no se añade otro.")}</p>}
          {linkFixed && <p role="note" className="text-xs text-muted-foreground">{tx("Este enlace corto usa el mensaje configurado en WhatsApp: aquí no se puede cambiar.")}</p>}
        </div>
      )}
      {!(v.mode === "link" && (linkHasText || linkFixed)) &&
        langs.map((l) => (
          <div key={l} className="space-y-1">
            <Label htmlFor={`wa-msg-${l}`}>{tx("Mensaje inicial · {l}", { l: localeAutonym(l) })}</Label>
            <Textarea id={`wa-msg-${l}`} rows={2} maxLength={WHATSAPP_MESSAGE_MAX} value={v.messages[l] ?? ""} onChange={(e) => patch({ messages: { ...v.messages, [l]: e.target.value } })} />
          </div>
        ))}

      <Segmented
        label={tx("Modelo")}
        value={v.shape}
        options={[{ value: "circle", label: tx("Círculo") }, { value: "pill", label: tx("Píldora") }, { value: "bubble", label: tx("Con saludo") }]}
        onChange={(x) => patch({ shape: x as Form["shape"] })}
      />
      {v.shape === "pill" && textField("labels", tx("Texto del botón"), WHATSAPP_LABEL_MAX, "WhatsApp")}
      {v.shape === "bubble" && textField("greetings", tx("Saludo"), WHATSAPP_GREETING_MAX, tx("¿Te ayudamos?"))}

      <div className="space-y-1">
        <Label htmlFor="wa-color">{tx("Color del botón")}</Label>
        <div className="flex items-center gap-2">
          <input id="wa-color" type="color" className="h-10 w-14 cursor-pointer rounded-md border border-border bg-background p-1" value={v.color || WHATSAPP_GREEN} onChange={(e) => patch({ color: e.target.value })} />
          <Button type="button" variant="outline" size="sm" disabled={!v.color} onClick={() => patch({ color: "" })}>{tx("Verde de WhatsApp")}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{tx("El icono y el texto pasan a blanco o negro según el contraste.")}</p>
      </div>

      <div className="space-y-1">
        <OwnSvgField key={v.iconSvg ?? ""} id="wa-svg" value={v.iconSvg ?? ""} onSave={(svg) => patch({ iconSvg: svg ?? "" })} />
        <p className="text-xs text-muted-foreground">{tx("Sustituye al icono de WhatsApp. Con «currentColor» toma el color que contrasta con el botón. Vacío: el de WhatsApp.")}</p>
      </div>

      <Segmented
        label={tx("Posición")}
        value={v.position}
        options={[{ value: "left", label: tx("Abajo a la izquierda") }, { value: "right", label: tx("Abajo a la derecha") }]}
        onChange={(x) => patch({ position: x as Form["position"] })}
      />

      <button type="button" aria-expanded={more} className="text-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setMore(!more)}>
        {more ? tx("Ocultar opciones avanzadas") : tx("Más opciones: tamaño, bordes, páginas y dispositivos")}
      </button>
      {more && (
        <div className="space-y-4">
          <Segmented label={tx("Tamaño")} value={v.size} options={[{ value: "s", label: tx("Pequeño") }, { value: "m", label: tx("Mediano") }, { value: "l", label: tx("Grande") }]} onChange={(x) => patch({ size: x as Form["size"] })} />
          <Segmented label={tx("Bordes")} value={v.corners} options={[{ value: "round", label: tx("Redondos") }, { value: "soft", label: tx("Suaves") }]} onChange={(x) => patch({ corners: x as Form["corners"] })} />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{tx("Separación de los bordes (píxeles)")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {range("offsetX", tx("Lateral"))}
              {range("offsetY", tx("Inferior"))}
              {range("mobileOffsetX", tx("Lateral en móvil"))}
              {range("mobileOffsetY", tx("Inferior en móvil"))}
            </div>
            <p className="text-xs text-muted-foreground">{tx("En móvil mandan los valores de móvil. Si hay aviso de cookies, el botón sube por encima.")}</p>
          </fieldset>
          <fieldset>
            <legend className="text-sm font-medium">{tx("Mostrar en")}</legend>
            {([["desktop", tx("Ordenador")], ["tablet", tx("Tableta")], ["mobile", tx("Móvil")]] as const).map(([d, label]) => (
              <label key={d} className={check}>
                <input type="checkbox" className="h-4 w-4" checked={!v.hideOn.includes(d)} onChange={(e) => patch({ hideOn: e.target.checked ? v.hideOn.filter((x) => x !== d) : [...v.hideOn, d] })} />
                {label}
              </label>
            ))}
          </fieldset>
          <Segmented label={tx("Páginas")} value={v.scope} options={[{ value: "all", label: tx("Todas") }, { value: "include", label: tx("Solo estas") }, { value: "exclude", label: tx("Todas menos") }]} onChange={(x) => patch({ scope: x as Form["scope"] })} />
          {v.scope !== "all" && (
            <fieldset className="max-h-56 overflow-y-auto rounded-lg border border-border p-2">
              <legend className="sr-only">{tx("Páginas elegidas")}</legend>
              {pages.map((p) => (
                <label key={p.id} className={check}>
                  <input type="checkbox" className="h-4 w-4" checked={pageChecked(p)} onChange={(e) => togglePage(p, e.target.checked)} />
                  <span className="min-w-0 break-words">{p.title} <span className="text-xs text-muted-foreground">{p.paths[0]}</span></span>
                </label>
              ))}
            </fieldset>
          )}
        </div>
      )}

      <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3">
        <p className="text-sm font-medium">{tx("A dónde lleva")}</p>
        {preview?.map(({ locale, target }) => (
          <div key={locale} className="space-y-0.5">
            <p className="break-all text-xs text-muted-foreground">{localeAutonym(locale)}: {target ? target.url : tx("Falta el destino")}</p>
            {target && (
              <a href={target.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 text-xs font-medium text-primary underline-offset-2 hover:underline">
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />{tx("Probar enlace")}<span className="sr-only"> ({localeAutonym(locale)})</span>
              </a>
            )}
          </div>
        ))}
      </div>

      <div className="sticky bottom-0 space-y-2 border-t border-border bg-background py-3">
        {dirty && <p role="status" className="text-xs text-warning">{tx("Cambios sin guardar: solo se ven en este editor.")}</p>}
        {!dirty && q.data?.pending && <p role="status" className="text-xs text-warning">{tx("Guardado en borrador: se ve en el lienzo y en Vista previa. Pulsa «Publicar» para verlo en tu web.")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={save.isPending || !dirty} onClick={() => { const { pages: _paths, ...input } = v; save.mutate(input); }}>
            {save.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />}{tx("Guardar botón de WhatsApp")}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={!dirty || save.isPending} onClick={() => { setV(q.data ? fromServer(q.data) : { ...DEFAULT_WHATSAPP_BUTTON, whatsapp: "" }); setDirty(false); }}>{tx("Descartar")}</Button>
          {!dirty && q.data?.pending && <Button type="button" size="sm" variant="ghost" disabled={discard.isPending} onClick={() => discard.mutate()}>{tx("Descartar cambios sin publicar")}</Button>}
        </div>
      </div>
    </section>
  );
}
