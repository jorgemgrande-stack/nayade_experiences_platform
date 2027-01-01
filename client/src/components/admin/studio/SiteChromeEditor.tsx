/**
 * Elephant Studio › Cabecera y pie: el botón destacado de la cabecera, el estilo, el texto y los datos de contacto del
 * pie, y los menús de la cabecera y del pie. Son comunes a todas las páginas: se guardan al momento (como el estilo
 * global), no esperan a «Publicar», salvo que se preparen en borrador. Todo pasa por `studioChromeDraft.*`, que sin
 * borrador hace lo mismo que `integrations.themeSave` y los menús del CMS, y con borrador lo guarda sin publicar.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useTenantTheme } from "@/components/TenantTheme";
import { primaryOf } from "@/lib/colorProbe";
import { DARK_TEXT, LIGHT_TEXT, MIN_TEXT_CONTRAST, bestTextColor, contrastRatio } from "@shared/studio/contrast";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { SiteUiEditor } from "@/components/admin/studio/SiteUiEditor";
import { ChromeAdvEditor } from "@/components/admin/studio/ChromeAdvEditor";
import { ChromeExtrasEditor } from "@/components/admin/studio/ChromeExtrasEditor";
import { Segmented } from "@/components/admin/studio/Inspector";
import ImageUploader from "@/components/ImageUploader";
import { FooterSocialEditor } from "@/components/admin/studio/FooterSocialEditor";
import { FooterTranslationsButton } from "@/components/admin/studio/FooterTranslationsPanel";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { draftIdentity, isStaleDraft, useChromeDraftState } from "@/components/admin/studio/ChromeDraftBar";
import { PAYMENT_LABELS, PAYMENT_METHODS, parseFooterPayments, parseFooterSocial } from "@shared/footer";
import { linkOrigins, type LinkOriginSource, type MenuLike } from "@shared/studio/linkOrigins";

const CHROME_KEYS = ["site_back_to_top", "site_back_to_top_side", "studio_site_ui", "site_header_cta", "site_header_cta_label", "site_header_cta_url", "site_header_style", "site_header_tone", "site_header_cta_text", "site_header_logo_light", "site_footer_style", "site_footer_text", "site_footer_contact", "site_footer_phone", "site_footer_social", "site_footer_payments", "site_finish", "site_header_cart", "site_header_brand", "site_header_phone", "site_header_contact", "site_header_overlay", "site_header_social", "site_header_bg_color", "site_header_text_color", "site_footer_bg_color", "site_footer_text_color"] as const;
type ChromeValues = Record<(typeof CHROME_KEYS)[number], string>;
const CTA_LABEL_MAX = 40;
const FOOTER_TEXT_MAX = 240;

export function SiteChromeEditor({ targets, onChanged, focusMenuItem, onOpenGlobalStyle }: { targets: LinkTarget[]; onChanged: () => void; focusMenuItem?: number | null; onOpenGlobalStyle?: () => void }) {
  const tx = useStudioText();
  const theme = trpc.integrations.themeGet.useQuery(undefined, { refetchOnWindowFocus: false });
  const save = trpc.studioChromeDraft.save.useMutation();
  const draftState = useChromeDraftState();
  const utils = trpc.useUtils();
  const [v, setV] = useState<ChromeValues | null>(null);
  /** Lo último guardado: «Deshacer» vuelve a ello */
  const lastSaved = useRef<ChromeValues | null>(null);
  /** El borrador (o ninguno) sobre el que se cargó el formulario: se envía en cada escritura */
  const [loadedDraft, setLoadedDraft] = useState<string | null>(null);
  /** Valores anteriores al último guardado: el botón «Deshacer el último guardado» vuelve a ellos (no depende del aviso, que en un panel modal no se puede pulsar) */
  const [undoTo, setUndoTo] = useState<ChromeValues | null>(null);
  /** Acento que de verdad tiene la web cuando no se ha elegido uno propio (el heredado de la marca) */
  const { theme: siteTheme } = useTenantTheme();
  const [probedAccent, setProbedAccent] = useState("");
  useEffect(() => { setProbedAccent(primaryOf(document.body, "--accent") ?? ""); }, [siteTheme]);

  useEffect(() => {
    // Con borrador se edita lo preparado: hay que saber si lo hay antes de cargar el formulario
    if (!theme.data || theme.isFetching || v || !draftState.isFetched || draftState.isFetching) return;
    const d = { ...(theme.data as Record<string, string>), ...(draftState.data?.active ? draftState.data.values : {}) };
    const loaded: ChromeValues = {
      site_header_cta: d.site_header_cta || "auto",
      site_header_cta_label: d.site_header_cta_label ?? "",
      site_header_cta_url: d.site_header_cta_url ?? "",
      site_header_style: d.site_header_style || "classic",
      site_header_tone: d.site_header_tone || "dark",
      site_header_cta_text: d.site_header_cta_text || "keep",
      site_header_logo_light: d.site_header_logo_light || "",
      site_footer_style: d.site_footer_style || "dark",
      site_finish: d.site_finish || "standard",
      site_footer_text: d.site_footer_text ?? "",
      site_footer_contact: d.site_footer_contact || "true",
      site_footer_phone: d.site_footer_phone || "true",
      site_footer_social: d.site_footer_social ?? "",
      site_footer_payments: d.site_footer_payments ?? "",
      site_header_cart: d.site_header_cart || "true",
      site_header_brand: d.site_header_brand || "logo_name",
      site_header_phone: d.site_header_phone || "false",
      site_header_contact: d.site_header_contact || "true",
      site_header_overlay: d.site_header_overlay || "false",
      site_header_social: d.site_header_social || "false",
      site_back_to_top: d.site_back_to_top || "false",
      site_back_to_top_side: d.site_back_to_top_side || "right",
      site_header_bg_color: d.site_header_bg_color ?? "",
      site_header_text_color: d.site_header_text_color ?? "",
      site_footer_bg_color: d.site_footer_bg_color ?? "",
      site_footer_text_color: d.site_footer_text_color ?? "",
      studio_site_ui: d.studio_site_ui ?? "",
    };
    lastSaved.current = loaded;
    setLoadedDraft(draftIdentity(draftState.data));
    setV(loaded);
  }, [theme.data, theme.isFetching, v, draftState.data, draftState.isFetched, draftState.isFetching]);

  if (!v) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />{" "}{tx("Cargando…")}</div>
    );
  }
  const set = (p: Partial<ChromeValues>) => setV({ ...v, ...p });
  // El borrador cambió en otra ventana: el formulario y los menús se vuelven a cargar con lo que hay ahora
  const reload = async () => {
    setV(null);
    setUndoTo(null);
    lastSaved.current = null;
    await Promise.all([utils.studioChromeDraft.invalidate(), utils.integrations.themeGet.invalidate()]);
    onChanged();
  };
  const customIncomplete = v.site_header_cta === "custom" && (!v.site_header_cta_label.trim() || !v.site_header_cta_url.trim());

  const onUndo = async () => {
    if (!undoTo) return;
    try {
      await save.mutateAsync({ values: undoTo, expectedDraft: loadedDraft });
      await utils.studioChromeDraft.invalidate();
      lastSaved.current = undoTo;
      setV(undoTo);
      setUndoTo(null);
      await utils.integrations.themeGet.invalidate();
      toast.success(tx("Se ha deshecho el último guardado."));
      onChanged();
    } catch (e) {
      toast.error((e as Error).message || tx("No se ha podido guardar"));
      if (isStaleDraft(e)) void reload();
    }
  };

  const onSave = async () => {
    if (customIncomplete) return toast.error(tx("Para un botón propio, escribe su texto y elige a dónde lleva."));
    try {
      const before = lastSaved.current;
      const r = await save.mutateAsync({ values: v, expectedDraft: loadedDraft });
      await utils.studioChromeDraft.invalidate();
      lastSaved.current = v;
      await utils.integrations.themeGet.invalidate();
      setUndoTo(before && JSON.stringify(before) !== JSON.stringify(v) ? before : null);
      toast.success(r.draft ? tx("Guardado en el borrador: la web no cambia hasta que lo publiques.") : tx("Cabecera y pie guardados: ya se ven en toda tu web."));
      onChanged();
    } catch (e) {
      toast.error((e as Error).message || tx("No se ha podido guardar"));
      if (isStaleDraft(e)) void reload();
    }
  };

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <h3 className="text-sm font-semibold">{tx("Cabecera")}</h3>
        <Segmented
          label={tx("Estilo de la cabecera")}
          value={v.site_header_style}
          options={[
            { value: "classic", label: tx("Barra de serie") },
            { value: "centered", label: tx("Logo centrado") },
          ]}
          onChange={(x) => set({ site_header_style: x })}
        />
        <p className="text-xs text-muted-foreground">
          {v.site_header_style === "centered"
            ? tx("El logotipo va al centro y el menú se reparte a ambos lados. Sobre una portada a todo el ancho la cabecera es transparente; al desplazarte se convierte en una barra compacta. Con este estilo no se muestran el botón destacado ni el enlace a la tienda.")
            : tx("Una barra fija con el logotipo a la izquierda, el menú y el botón destacado.")}
        </p>
        {v.site_header_style === "centered" && (
          <Segmented
            label={tx("Texto sobre la portada")}
            value={v.site_header_tone}
            options={[
              { value: "dark", label: tx("Oscuro (portada clara)") },
              { value: "light", label: tx("Claro (portada oscura)") },
            ]}
            onChange={(x) => set({ site_header_tone: x })}
          />
        )}
        {v.site_header_style === "centered" && v.site_header_tone === "light" && (
          <div className="space-y-1">
            <ImageUploader label={tx("Logotipo para fondo oscuro (opcional)")} value={v.site_header_logo_light} onChange={(u) => set({ site_header_logo_light: u })} />
            <p className="text-xs text-muted-foreground">{tx("Se usa solo sobre la portada, con la cabecera transparente. Debe ser el mismo logotipo con los tonos oscuros aclarados.")}</p>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="chrome-header-cart" className="font-normal">{tx("Mostrar el carrito (si tu web vende en línea)")}</Label>
          <Switch id="chrome-header-cart" checked={v.site_header_cart !== "false"} onCheckedChange={(x) => set({ site_header_cart: x ? "true" : "false" })} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="chrome-header-brand" className="font-normal">{tx("Solo el logotipo (ya incluye el nombre)")}</Label>
          <Switch id="chrome-header-brand" checked={v.site_header_brand === "logo"} onCheckedChange={(x) => set({ site_header_brand: x ? "logo" : "logo_name" })} />
        </div>
        <Segmented
          id="chrome-header-phone"
          label={tx("Teléfono en la cabecera")}
          value={v.site_header_phone}
          options={[
            { value: "false", label: tx("No") },
            { value: "true", label: tx("Con número") },
            { value: "icon", label: tx("Solo icono") },
          ]}
          onChange={(x) => set({ site_header_phone: x })}
        />
        {v.site_header_style === "classic" && (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="chrome-header-overlay" className="font-normal">{tx("Transparente sobre la portada")}</Label>
            <Switch id="chrome-header-overlay" checked={v.site_header_overlay === "true"} onCheckedChange={(x) => set({ site_header_overlay: x ? "true" : "false" })} />
          </div>
        )}
        {v.site_header_style === "classic" && v.site_header_overlay === "true" && (
          <>
            <Segmented
              label={tx("Texto sobre la portada")}
              value={v.site_header_tone}
              options={[
                { value: "dark", label: tx("Oscuro (portada clara)") },
                { value: "light", label: tx("Claro (portada oscura)") },
              ]}
              onChange={(x) => set({ site_header_tone: x })}
            />
            {v.site_header_tone === "light" && <ImageUploader label={tx("Logotipo para fondo oscuro (opcional)")} value={v.site_header_logo_light} onChange={(u) => set({ site_header_logo_light: u })} />}
          </>
        )}
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="chrome-header-contact" className="font-normal">{tx("Añadir «Contacto» si el menú no lo tiene")}</Label>
          <Switch id="chrome-header-contact" checked={v.site_header_contact !== "false"} onCheckedChange={(x) => set({ site_header_contact: x ? "true" : "false" })} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="chrome-header-social" className="font-normal">{tx("Mostrar las redes sociales en la cabecera y en el menú móvil")}</Label>
          <Switch id="chrome-header-social" checked={v.site_header_social === "true"} onCheckedChange={(x) => set({ site_header_social: x ? "true" : "false" })} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="chrome-back-to-top" className="font-normal">{tx("Botón flotante «Volver arriba»")}</Label>
          <Switch id="chrome-back-to-top" checked={v.site_back_to_top === "true"} onCheckedChange={(x) => set({ site_back_to_top: x ? "true" : "false" })} />
        </div>
        {v.site_back_to_top === "true" && (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="chrome-back-to-top-side" className="font-normal">{tx("Lado del botón «Volver arriba»")}</Label>
            <select id="chrome-back-to-top-side" value={v.site_back_to_top_side === "left" ? "left" : "right"} onChange={(e) => set({ site_back_to_top_side: e.target.value })} className="h-8 rounded border border-border bg-background px-2 text-sm">
              <option value="right">{tx("Derecha")}</option>
              <option value="left">{tx("Izquierda")}</option>
            </select>
          </div>
        )}
        <ChromeColor id="chrome-header-bg" label={tx("Fondo de la cabecera")} value={v.site_header_bg_color} onChange={(c) => set({ site_header_bg_color: c })} />
        <ChromeColor id="chrome-header-text" label={tx("Texto de la cabecera")} value={v.site_header_text_color} onChange={(c) => set({ site_header_text_color: c })} />
        <Segmented
          label={tx("Acabado de la web")}
          value={v.site_finish}
          options={[
            { value: "standard", label: tx("De serie") },
            { value: "editorial", label: tx("Editorial") },
          ]}
          onChange={(x) => set({ site_finish: x })}
        />
        <p className="text-xs text-muted-foreground">
          {v.site_finish === "editorial"
            ? tx("Botones rectos con letra espaciada, tarjetas con borde fino y elevación suave al pasar el cursor, titulares más ligeros y entrada gradual del contenido al desplazarte. No cambia ni el orden ni los textos.")
            : tx("Los botones, tarjetas y titulares de serie.")}
        </p>
        <Segmented
          label={tx("Botón destacado")}
          value={v.site_header_cta}
          options={[
            { value: "auto", label: tx("El de serie") },
            { value: "custom", label: tx("Uno propio") },
            { value: "none", label: tx("Ninguno") },
          ]}
          onChange={(x) => set({ site_header_cta: x })}
        />
        <p className="text-xs text-muted-foreground">
          {v.site_header_cta === "auto"
            ? tx("El de serie es «Pedir presupuesto» si tienes los presupuestos contratados.")
            : v.site_header_cta === "none"
              ? tx("La cabecera no mostrará ningún botón destacado.")
              : tx("Un botón con tu texto que lleva a la página o dirección que elijas.")}
        </p>
        {v.site_header_cta !== "none" && (() => {
          const accentRaw = String((theme.data as Record<string, string> | undefined)?.theme_accent_color || (theme.data as Record<string, string> | undefined)?.brand_accent_color || "");
          const isHex = (c: unknown): c is string => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c);
          const own = isHex(accentRaw) ? accentRaw : "";
          const accent = own || (isHex(siteTheme?.accentColor) ? siteTheme.accentColor : probedAccent);
          const textFor = (m: string) => (m === "dark" ? DARK_TEXT : m === "auto" && accent ? bestTextColor(accent) : LIGHT_TEXT);
          const shown = textFor(v.site_header_cta_text);
          const ratio = accent ? contrastRatio(shown, accent) : null;
          const low = ratio !== null && ratio < MIN_TEXT_CONTRAST;
          return (
            <div className="space-y-2 rounded-lg border border-border p-3" data-cta-contrast>
              <Segmented
                label={tx("Texto del botón destacado")}
                value={v.site_header_cta_text}
                options={[
                  { value: "keep", label: tx("Sin cambios") },
                  { value: "auto", label: tx("Automático") },
                  { value: "light", label: tx("Claro") },
                  { value: "dark", label: tx("Oscuro") },
                ]}
                onChange={(x) => set({ site_header_cta_text: x })}
              />
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{tx("Vista previa:")}</span>
                <span aria-hidden className="rounded-full px-4 py-1.5 text-sm font-semibold shadow-md" style={{ background: accent || "var(--accent)", color: shown }}>
                  {v.site_header_cta === "custom" && v.site_header_cta_label.trim() ? v.site_header_cta_label : tx("Pedir presupuesto")}
                </span>
                {ratio !== null && <span>{tx("Contraste: {n} a 1.", { n: ratio.toFixed(1) })}</span>}
              </div>
              {low && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {tx("Contraste bajo ({n} a 1): el texto del botón puede costar de leer.", { n: ratio!.toFixed(1) })}
                </p>
              )}
              {low && v.site_header_cta_text !== "auto" && (
                <Button type="button" size="sm" variant="outline" onClick={() => set({ site_header_cta_text: "auto" })}>
                  {tx("Probar «Automático»")}
                </Button>
              )}
              <p className="text-xs text-muted-foreground">{own ? tx("Se usa el color de acento que has elegido.") : accent ? tx("Se usa el acento heredado de tu marca ({c}); «Automático» lo recalcula al verse la web. No cambia la marca.", { c: accent }) : tx("Con el color de marca heredado, «Automático» calcula el texto al verse la web; no cambia la marca.")}</p>
              <p className="text-xs text-muted-foreground">{tx("Nada cambia en la web hasta que pulses «Guardar cabecera y pie». Después, «Deshacer el último guardado» lo revierte.")}</p>
            </div>
          );
        })()}
        {v.site_header_cta === "custom" && (
          <div className="space-y-3 rounded-lg border border-border p-3">
            <div className="space-y-1.5">
              <Label htmlFor="chrome-cta-label">{tx("Texto del botón")}</Label>
              <Input id="chrome-cta-label" value={v.site_header_cta_label} maxLength={CTA_LABEL_MAX} placeholder={tx("Reserva tu clase")} onChange={(e) => set({ site_header_cta_label: e.target.value })} />
            </div>
            <LinkPicker value={v.site_header_cta_url} onChange={(url) => set({ site_header_cta_url: url })} targets={targets} />
          </div>
        )}
        <MenuEditor expectedDraft={loadedDraft} onStale={() => void reload()} zone="header" title={tx("Menú de la cabecera")} targets={targets} onChanged={onChanged} />
      </section>

      <section className="space-y-4 border-t border-border pt-6">
        <h3 className="text-sm font-semibold">{tx("Pie de página")}</h3>
        <div className="space-y-1.5">
          <span className="text-sm font-medium">{tx("Estilo")}</span>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={tx("Estilo del pie")}>
            {[
              { value: "dark", label: tx("Oscuro"), swatch: "bg-[linear-gradient(#0f172a,#0f172a)]" },
              { value: "light", label: tx("Claro"), swatch: "bg-slate-100" },
              { value: "brand", label: tx("Color de marca"), swatch: "bg-primary" },
            ].map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={v.site_footer_style === o.value}
                onClick={() => set({ site_footer_style: o.value })}
                className={cn("flex flex-col items-center gap-1.5 rounded-lg border p-2 text-xs transition-colors", v.site_footer_style === o.value ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")}
              >
                <span className={cn("h-7 w-full rounded-md border border-border", o.swatch)} aria-hidden />
                {o.label}
              </button>
            ))}
          </div>
        </div>
        <ChromeColor id="chrome-footer-bg" label={tx("Fondo del pie")} value={v.site_footer_bg_color} onChange={(c) => set({ site_footer_bg_color: c })} />
        <ChromeColor id="chrome-footer-fg" label={tx("Color del texto del pie")} value={v.site_footer_text_color} onChange={(c) => set({ site_footer_text_color: c })} />
        <div className="space-y-1.5">
          <Label htmlFor="chrome-footer-text">{tx("Texto del pie (opcional)")}</Label>
          <Textarea id="chrome-footer-text" rows={2} maxLength={FOOTER_TEXT_MAX} value={v.site_footer_text} placeholder={tx("Escuela de esquí en Sierra Nevada desde 1998.")} onChange={(e) => set({ site_footer_text: e.target.value })} />
          <p className="text-xs text-muted-foreground">{tx("{vN} de {FOOTER_TEXT_MAX} caracteres", { vN: v.site_footer_text.length, FOOTER_TEXT_MAX: FOOTER_TEXT_MAX })}</p>
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="chrome-footer-contact" className="font-normal">{tx("Mostrar dirección, teléfono y correo")}</Label>
          <Switch id="chrome-footer-contact" checked={v.site_footer_contact !== "false"} onCheckedChange={(x) => set({ site_footer_contact: x ? "true" : "false" })} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="chrome-footer-phone" className="font-normal">{tx("Mostrar el teléfono en el pie")}</Label>
          <Switch id="chrome-footer-phone" checked={v.site_footer_phone !== "false"} disabled={v.site_footer_contact === "false"} onCheckedChange={(x) => set({ site_footer_phone: x ? "true" : "false" })} />
        </div>
        <p className="text-xs text-muted-foreground">{tx("Los datos de contacto y el logotipo se cambian en «Estilo global». Los textos legales se enlazan siempre.")}</p>
        <FooterSocialEditor value={v.site_footer_social} onChange={(json) => set({ site_footer_social: json })} />
        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">{tx("Métodos de pago que aceptas")}</legend>
          <div className="grid grid-cols-2 gap-1.5">
            {PAYMENT_METHODS.map((m) => {
              const on = parseFooterPayments(v.site_footer_payments).includes(m);
              return (
                <label key={m} className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={on} onChange={(e) => { const cur = new Set(parseFooterPayments(v.site_footer_payments)); if (e.target.checked) cur.add(m); else cur.delete(m); set({ site_footer_payments: JSON.stringify(PAYMENT_METHODS.filter((x) => cur.has(x))) }); }} />
                  {PAYMENT_LABELS[m]}
                </label>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">{tx("Se muestran como etiquetas en el pie. No cambian cómo cobras.")}</p>
        </fieldset>
        <MenuEditor expectedDraft={loadedDraft} onStale={() => void reload()} zone="footer" title={tx("Enlaces del pie")} targets={targets} onChanged={onChanged} focusItem={focusMenuItem ?? null} />
        <p className="text-xs text-muted-foreground">{tx("Para organizar el pie en columnas, crea en «Menús» del CMS (zona Pie) un elemento sin enlace como título de columna y cuelga de él sus enlaces: hasta 4 columnas. Los elementos con enlace de primer nivel forman la franja legal inferior.")}</p>
        <FooterTranslationsButton />
      </section>

      <SiteUiEditor value={v.studio_site_ui} onChange={(json) => set({ studio_site_ui: json })} targets={targets} />

      <ChromeAdvEditor value={v.studio_site_ui} onChange={(json) => set({ studio_site_ui: json })} targets={targets} />

      <ChromeExtrasEditor value={v.studio_site_ui} onChange={(json) => set({ studio_site_ui: json })} targets={targets} />

      <LinksOrigin v={v} onOpenGlobalStyle={onOpenGlobalStyle} />

      <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-border bg-background py-3">
        {undoTo && <Button type="button" variant="outline" onClick={onUndo} disabled={save.isPending}>{tx("Deshacer el último guardado")}</Button>}
        <Button onClick={onSave} disabled={save.isPending}>
          {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{" "}{tx("Guardar cabecera y pie")}</Button>
      </div>
    </div>
  );
}

/** Color opcional: vacío = el de la paleta o el de serie. */
function LinksOrigin({ v, onOpenGlobalStyle }: { v: ChromeValues; onOpenGlobalStyle?: () => void }) {
  const tx = useStudioText();
  const header = trpc.studioChromeDraft.menu.useQuery({ zone: "header" });
  const footer = trpc.studioChromeDraft.menu.useQuery({ zone: "footer" });
  const pub = trpc.public.getTheme.useQuery(undefined, { staleTime: 0, retry: false });
  const where: Record<LinkOriginSource, string> = {
    menuHeader: tx("Menú de la cabecera (arriba)"),
    menuFooter: tx("Enlaces del pie (arriba)"),
    autoLegal: tx("Automático: textos legales (se enlazan siempre)"),
    autoContact: tx("Automático: interruptor «Contacto» de la cabecera"),
    cta: tx("Botón destacado de la cabecera (arriba)"),
    phoneHeader: tx("Teléfono de la cabecera (arriba, «Teléfono en la cabecera»)"),
    phoneFooter: tx("Teléfono del pie (arriba, «Mostrar el teléfono en el pie»)"),
    poweredBy: tx("Fijo de la plataforma: lo gestiona Big Elephant según la licencia; no se quita desde aquí"),
    social: tx("Redes sociales del pie (arriba)"),
  };
  const rows = linkOrigins({
    header: (header.data ?? []) as MenuLike[],
    footer: (footer.data ?? []) as MenuLike[],
    ctaOn: v.site_header_cta === "custom",
    ctaLabel: v.site_header_cta_label,
    ctaUrl: v.site_header_cta_url,
    contactAuto: v.site_header_contact !== "false",
    phone: pub.data?.contact?.phone ?? null,
    headerPhone: v.site_header_phone,
    footerContact: v.site_footer_contact !== "false",
    footerPhone: v.site_footer_phone !== "false",
    poweredBy: pub.data?.poweredBy ?? null,
    social: parseFooterSocial(v.site_footer_social),
  });
  // Abre el campo en la hoja superior y, al cerrarla, devuelve el foco al botón que la abrió (teclado)
  const focusLater = (id: string, back: HTMLElement | null) => {
    let n = 0;
    const t = window.setInterval(() => {
      const el = document.getElementById(id);
      if (el || ++n > 20) {
        window.clearInterval(t);
        if (!el) return;
        el.scrollIntoView({ block: "center" });
        el.focus();
        const w = window.setInterval(() => {
          if (!document.getElementById(id)) { window.clearInterval(w); if (back?.isConnected) back.focus(); }
        }, 200);
      }
    }, 150);
  };
  const goTo = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
    el.classList.add("ring-2", "ring-primary");
    window.setTimeout(() => el.classList.remove("ring-2", "ring-primary"), 2500);
  };
  return (
    <section className="space-y-3 border-t border-border pt-6" aria-labelledby="origen-enlaces">
      <h3 id="origen-enlaces" className="text-sm font-semibold">{tx("Origen de los enlaces")}</h3>
      <p className="text-xs text-muted-foreground">{tx("De dónde sale cada enlace que ve el visitante y dónde se cambia. Es solo una lista: no modifica nada.")}</p>
      <ul className="divide-y divide-border rounded-lg border border-border text-sm">
        {rows.map((r, i) => (
          <li key={i} className="space-y-0.5 p-2.5">
            <div className="flex flex-wrap items-center gap-x-2">
              <span className="font-medium">{r.label}</span>
              {r.external && <span className="rounded bg-warning/15 px-1.5 text-xs text-warning">{tx("Web externa")}</span>}
              {r.fixed && <span className="rounded bg-muted px-1.5 text-xs text-muted-foreground">{tx("Restringido")}</span>}
              {r.note && <span className="rounded bg-muted px-1.5 text-xs text-muted-foreground">{tx("Ya enlazado en el menú: no se repite")}</span>}
            </div>
            <div className="break-all text-xs text-muted-foreground">{r.url}</div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-xs">{where[r.source]}</span>
              {r.target && <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => goTo(r.target)}>{r.source === "autoLegal" ? tx("Ir a enlazar el mío") : r.source === "phoneHeader" || r.source === "phoneFooter" ? tx("Ir al interruptor") : tx("Ir a editarlo")}</Button>}
              {r.editField && onOpenGlobalStyle && <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={(e) => { onOpenGlobalStyle(); focusLater(r.editField!, e.currentTarget); }}>{tx("Cambiar el número (Estilo global)")}</Button>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ChromeColor({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const tx = useStudioText();
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id} className="font-normal">{label}</Label>
      <div className="flex items-center gap-2">
        {value ? <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => onChange("")}>{tx("Quitar")}</Button> : <span className="text-xs text-muted-foreground">{tx("De serie")}</span>}
        <input id={id} type="color" value={/^#[0-9a-fA-F]{6}$/.test(value) ? value : "#ffffff"} onChange={(e) => onChange(e.target.value)} className="h-8 w-12 cursor-pointer rounded-md border border-input bg-transparent p-0.5" />
      </div>
    </div>
  );
}

type MenuRow = { id: number; label: string; url: string | null; parentId: number | null; sortOrder: number; isActive: boolean };

/** Enlaces de un menú y los de dentro de cada uno (columnas del pie, submenús): renombrar, cambiar a dónde llevan, ocultar, ordenar, quitar y añadir. */
function MenuEditor({ zone, title, targets, onChanged, expectedDraft, onStale, focusItem = null }: { expectedDraft: string | null; onStale: () => void; zone: "header" | "footer"; title: string; targets: LinkTarget[]; onChanged: () => void; focusItem?: number | null }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const q = trpc.studioChromeDraft.menu.useQuery({ zone });
  const done = async () => {
    await Promise.all([utils.studioChromeDraft.invalidate(), utils.cms.getMenuItems.invalidate({ zone })]);
    onChanged();
  };
  const onError = (e: { message: string }) => {
    toast.error(e.message || tx("No se ha podido guardar el menú"));
    if (isStaleDraft(e)) onStale();
  };
  const create = trpc.studioChromeDraft.createMenuItem.useMutation({ onSuccess: done, onError });
  const update = trpc.studioChromeDraft.updateMenuItem.useMutation({ onSuccess: done, onError });
  const remove = trpc.studioChromeDraft.deleteMenuItem.useMutation({ onSuccess: done, onError });
  const reorder = trpc.studioChromeDraft.reorderMenuItems.useMutation({ onSuccess: done, onError });
  const [confirmId, setConfirmId] = useState<number | null>(null);

  const all = (q.data ?? []) as MenuRow[];
  const byOrder = (a: MenuRow, b: MenuRow) => a.sortOrder - b.sortOrder;
  const rows = all.filter((m) => !m.parentId).sort(byOrder);
  const childrenOf = (id: number) => all.filter((m) => m.parentId === id).sort(byOrder);
  const busy = create.isPending || update.isPending || remove.isPending || reorder.isPending;
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [flash, setFlash] = useState<number | null>(null);
  // Un enlace elegido en el lienzo: se despliega su columna y se lleva a la vista
  useEffect(() => {
    if (focusItem == null || !q.data) return;
    const hit = all.find((m) => m.id === focusItem);
    if (!hit) return;
    if (hit.parentId) setOpen((s) => (s.has(hit.parentId as number) ? s : new Set(s).add(hit.parentId as number)));
    setFlash(focusItem);
    const t = setTimeout(() => document.querySelector(`[data-menu-row="${focusItem}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 80);
    const u = setTimeout(() => setFlash(null), 2500);
    return () => { clearTimeout(t); clearTimeout(u); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusItem, q.data]);
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // Un enlace que sale de la web se abre en pestaña nueva; uno interno, en la misma.
  const targetFor = (url: string) => (/^https?:\/\//i.test(url) ? "_blank" as const : "_self" as const);

  const move = (list: MenuRow[], i: number, dir: -1 | 1) => {
    const next = [...list];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    reorder.mutate({ expectedDraft, items: next.map((m, k) => ({ id: m.id, sortOrder: (k + 1) * 10 })) });
  };

  const renderRow = (m: MenuRow, list: MenuRow[], i: number, depth: 0 | 1) => {
    const kids = depth === 0 ? childrenOf(m.id) : [];
    const expanded = open.has(m.id);
    return (
      <div key={m.id} data-menu-row={m.id} className={cn("min-w-0 space-y-2 rounded-lg border border-border p-3", depth === 1 && "bg-muted/30", !m.isActive && "opacity-60", flash === m.id && "ring-2 ring-primary")}>
        <div className="flex flex-wrap items-center gap-2">
          {depth === 0 && (
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => toggle(m.id)} aria-expanded={expanded} aria-label={expanded ? tx("Ocultar sus enlaces") : tx("Ver sus enlaces")}>
              {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </Button>
          )}
          <Input
            id={`chrome-menu-${zone}-${m.id}-label`}
            aria-label={tx("Texto del enlace")}
            defaultValue={m.label}
            maxLength={60}
            className="h-8 min-w-[8rem] flex-1"
            onBlur={(e) => {
              const label = e.target.value.trim();
              if (label && label !== m.label) update.mutate({ expectedDraft, id: m.id, label });
              else if (!label) e.target.value = m.label;
            }}
          />
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={i === 0 || busy} onClick={() => move(list, i, -1)} aria-label={tx("Subir")}>
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={i === list.length - 1 || busy} onClick={() => move(list, i, 1)} aria-label={tx("Bajar")}>
            <ArrowDown className="h-4 w-4" />
          </Button>
          {confirmId === m.id ? (
            <Button type="button" variant="destructive" size="sm" className="h-8" disabled={busy} onClick={() => (remove.mutate({ expectedDraft, id: m.id }), setConfirmId(null))}>{tx("Quitar")}</Button>
          ) : (
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => setConfirmId(m.id)} aria-label={tx("Quitar este enlace")}>
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
        {confirmId === m.id && kids.length > 0 && (
          <p className="text-xs text-destructive">{tx("Se quitarán también sus {n} enlaces.", { n: kids.length })}</p>
        )}
        <LinkPicker
          value={m.url ?? ""}
          onChange={(url) => url !== (m.url ?? "") && update.mutate({ expectedDraft, id: m.id, url, target: targetFor(url) })}
          targets={targets}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
          <span>{depth === 0 && kids.length ? tx("{n} enlaces dentro", { n: kids.length }) : ""}</span>
          <label className="flex items-center gap-2">{tx("Visible")}<Switch checked={m.isActive} onCheckedChange={(x) => update.mutate({ expectedDraft, id: m.id, isActive: x })} aria-label={tx("Visible")} />
          </label>
        </div>
        {depth === 0 && expanded && (
          <div className="space-y-2 border-l-2 border-border pl-3">
            {kids.length === 0 && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{tx("Todavía no tiene enlaces dentro.")}</p>}
            {kids.map((c, k) => renderRow(c, kids, k, 1))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => create.mutate({ expectedDraft, label: tx("Nuevo enlace"), url: "/", parentId: m.id, menuZone: zone, sortOrder: ((kids.at(-1)?.sortOrder ?? 0) || kids.length * 10) + 10, target: "_self", isActive: true })}
            >
              <Plus className="mr-1.5 h-4 w-4" />{" "}{tx("Añadir enlace aquí dentro")}</Button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-2" id={`chrome-menu-${zone}`} tabIndex={-1}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{title}</span>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-label={tx("Guardando")} />}
      </div>
      {q.isLoading && <p className="text-xs text-muted-foreground">{tx("Cargando…")}</p>}
      {!q.isLoading && rows.length === 0 && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">{tx("Todavía no hay enlaces.")}</p>}
      {rows.map((m, i) => renderRow(m, rows, i, 0))}
      <Button
        id={`chrome-menu-${zone}-add`}
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => create.mutate({ expectedDraft, label: tx("Nuevo enlace"), url: "/", menuZone: zone, sortOrder: ((rows.at(-1)?.sortOrder ?? 0) || rows.length * 10) + 10, target: "_self", isActive: true })}
      >
        <Plus className="mr-1.5 h-4 w-4" />{" "}{tx("Añadir enlace")}</Button>
    </div>
  );
}
