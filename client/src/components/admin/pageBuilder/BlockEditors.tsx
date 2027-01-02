/**
 * Piezas comunes de los formularios del constructor de la web (inspector de Elephant Studio): el selector «A dónde
 * lleva» y el resumen de una línea de cada bloque. Solo nombres para cualquier persona: nada de HTML, direcciones
 * técnicas ni identificadores.
 */
import { htmlSummary } from "@shared/studio/htmlSummary";
import { useId, useState } from "react";
import { Label } from "@/components/ui/label";
// Campos que muestran los datos de la empresa ({{nombre}}…) como distintivos legibles
import { TokenInput as Input } from "./TokenFields";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BLOCK_HASH } from "@shared/studio/groups";
import { LINK_OTHER, linkMode, otherStartValue } from "@shared/studio/linkMode";
import { keepsCampaign, setCampaignMark, stripCampaignMark, supportsCampaign } from "@shared/studio/campaignLink";
import { Checkbox } from "@/components/ui/checkbox";
import type { PageBlock } from "@shared/pageBlocks";
import { useStudioText } from "@/components/admin/studio/useStudioText";

export interface LinkTarget {
  label: string;
  url: string;
  /** Una sección de la página que se está editando */
  section?: boolean;
}

const OTHER = LINK_OTHER;

/** «A dónde lleva»: una de las páginas de la web o una dirección escrita a mano (otra web, correo, teléfono). */
export function LinkPicker({ value: rawValue, onChange: rawOnChange, targets, label }: { value: string; onChange: (url: string) => void; targets: LinkTarget[]; label?: string }) {
  const tx = useStudioText();
  const id = useId();
  // CAP-24: la opción «conservar la campaña» viaja como una marca en la dirección; el selector trabaja con la dirección limpia
  const keep = keepsCampaign(rawValue);
  const value = keep ? stripCampaignMark(rawValue) : rawValue;
  const onChange = (url: string) => rawOnChange(keep ? setCampaignMark(url, true) : url);
  // Al escribir una dirección a mano (p. ej. «/precios») el modo no se reinterpreta por coincidir con una página
  const [custom, setCustom] = useState(false);
  const known = targets.some((t) => t.url === value);
  // Apuntaba a una sección que ya no está: se dice, en lugar de enseñar la dirección técnica
  const missing = !known && value.startsWith(BLOCK_HASH) && targets.some((t) => t.section);
  const mode = linkMode({ value, targets, custom, blockHash: BLOCK_HASH });
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label ?? tx("A dónde lleva")}</Label>
      <Select
        value={mode || undefined}
        onValueChange={(v) => {
          if (v === OTHER) {
            setCustom(true);
            onChange(otherStartValue(value, targets));
          } else {
            setCustom(false);
            onChange(v);
          }
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={tx("Elige una página de tu web")} />
        </SelectTrigger>
        <SelectContent>
          {targets.filter((t) => !t.section).map((t) => (
            <SelectItem key={t.url} value={t.url}>
              {t.label}
            </SelectItem>
          ))}
          {targets.some((t) => t.section) && (
            <SelectGroup>
              <SelectLabel>{tx("Una sección de esta página")}</SelectLabel>
              {targets.filter((t) => t.section).map((t) => (
                <SelectItem key={t.url} value={t.url}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          <SelectItem value={OTHER}>{tx("Otra dirección (otra web, correo o teléfono)")}</SelectItem>
        </SelectContent>
      </Select>
      {missing && <p role="alert" className="text-xs font-medium text-destructive">{tx("La sección a la que llevaba ya no está en la página. Elige otro destino.")}</p>}
      {mode === OTHER && (
        <Input
          aria-label={tx("Dirección del enlace")}
          value={value === "https://" ? "" : value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setCustom(true)}
          onBlur={() => setCustom(false)}
          placeholder={tx("www.otraweb.es, mailto:hola@tuempresa.es o tel:910000000")}
        />
      )}
      {supportsCampaign(value) && (
        <div className="flex items-start gap-2 pt-1">
          <Checkbox id={`${id}-utm`} checked={keep} onCheckedChange={(on) => rawOnChange(setCampaignMark(value, on === true))} />
          <div className="space-y-0.5">
            <Label htmlFor={`${id}-utm`} className="text-sm font-normal">{tx("Añadir los parámetros de campaña (utm_*) de la visita")}</Label>
            <p className="text-xs text-muted-foreground">{tx("Si la persona llegó desde un anuncio o un correo con campaña, el destino la recibe.")}</p>
          </div>
        </div>
      )}
    </div>
  );
}

/** Resumen de una línea del bloque (estructura de la página). */
function htmlBlockSummary(html: string, t: (es: string, params?: Record<string, string | number>) => string): string {
  const r = htmlSummary(html);
  if (r.text) return r.text;
  switch (r.kind) {
    case "empty": return t("Sin código todavía");
    case "style": return t("Código HTML: solo estilos");
    case "script": return t("Código HTML: solo un script");
    case "media": return t("Código HTML: contenido multimedia");
    default: return t("Código HTML sin texto visible");
  }
}

export function blockSummary(b: PageBlock, t: (es: string, params?: Record<string, string | number>) => string = (es, p) => es.replace(/\{(\w+)\}/g, (_, k) => String(p?.[k] ?? ""))): string {
  const strip = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  switch (b.type) {
    case "hero":
      return b.data.title;
    case "text":
      return b.data.title || strip(b.data.html);
    case "image":
      return b.data.url ? b.data.alt || b.data.caption || t("Imagen") : t("Sin imagen todavía");
    case "gallery":
      return `${t("{n} imágenes", { n: b.data.images.filter((i) => i.url).length })}${b.data.title ? ` · ${b.data.title}` : ""}`;
    case "button":
      return b.data.label;
    case "columns":
      return b.data.title || strip(b.data.html);
    case "contact_form":
      return b.data.title;
    case "separator":
      return b.data.kind === "line" ? t("Línea") : t("Espacio");
    case "heading":
      return b.data.title;
    case "features":
      return b.data.title || t("{n} elementos", { n: b.data.items.length });
    case "testimonials":
      return b.data.title || t("{n} opiniones", { n: b.data.items.length });
    case "faq":
      return b.data.title || t("{n} preguntas", { n: b.data.items.length });
    case "cta":
      return b.data.title;
    case "video":
      return b.data.title || (b.data.url ? t("Vídeo") : t("Sin vídeo todavía"));
    case "html":
      return htmlBlockSummary(b.data.html, t);
    case "products":
      return b.data.title || t("Productos de tu tienda");
    case "blog_posts":
      return b.data.title || t("Entradas del blog");
    case "upcoming_dates":
      return b.data.title || t("Próximas fechas");
    case "newsletter":
      return b.data.title || t("Newsletter");
    case "trial_signup":
      return b.data.title || t("Prueba gratuita");
    case "legal_doc":
      return `${b.data.title}${b.data.versionCode ? ` · ${b.data.versionCode}` : ""}`;
    case "contribution":
      return b.data.title || t("Aportación voluntaria");
    case "site_reviews":
      return b.data.title || t("Opiniones de clientes");
    case "slideshow":
      return `${t("{n} diapositivas", { n: b.data.slides.length })}${b.data.slides[0]?.title ? ` · ${b.data.slides[0].title}` : ""}`;
    case "carousel":
      return b.data.title || t("{n} imágenes", { n: b.data.images.length });
    case "map":
      return b.data.title || t("Mapa");
    case "global_ref":
      return b.data.name || b.data.globalKey || t("Bloque global");
    case "cards":
      return b.data.title || t("{n} tarjetas", { n: b.data.items.length });
    case "form":
      return `${b.data.title || t("Formulario")} · ${t("{n} campos", { n: b.data.fields.length })}`;
    case "pricing":
      return b.data.title || t("{n} planes", { n: b.data.plans.length });
    case "stats":
      return b.data.title || b.data.items.map((i) => i.value + i.suffix).join(" · ");
    case "before_after":
      return b.data.title || "Comparador antes y después";
    case "announcement":
      return b.data.text || "Barra de anuncio";
    case "countdown":
      return b.data.title || "Cuenta atrás";
    case "podcast":
      return b.data.title || "Audio y podcast";
    case "tabs":
      return b.data.title || b.data.items.map((i) => i.label).join(" · ");
    case "filter_list":
      return b.data.title || "Lista filtrable";
    case "collection_list":
      return b.data.title || "Listado de colección";
    case "timeline":
      return b.data.title || "Línea temporal";
    case "comparison":
      return b.data.title || "Comparativa de planes";
    case "quote":
      return b.data.title || "Cotizador";
    case "configurator":
      return b.data.title || "Configurador";
    case "icon":
      return b.data.label || b.data.alt || "Icono";
    case "breadcrumbs":
      return "Migas de pan automáticas";
    case "spacer":
      return "Espacio vertical";
    case "page_accent":
      return "Color de acento de la página";
    case "floating":
      return b.data.label || "Elemento flotante";
    case "pricebox":
      return b.data.title || "Caja de precio";
    case "button_group":
      return b.data.items.map((i) => i.label).filter(Boolean).join(" · ") || "Grupo de botones";
    case "accordion":
      return b.data.title || b.data.items.map((i) => i.title).join(" · ");
    case "logos":
      return b.data.title || t("{n} logos", { n: b.data.logos.length });
    case "section": {
      const n = b.data.columns.reduce((acc, c) => acc + c.blocks.length, 0);
      return `${t("{n} columnas", { n: b.data.columns.length })} · ${n === 1 ? t("1 módulo") : t("{n} módulos", { n })}`;
    }
    case "modal": {
      const n = b.data.columns.reduce((acc, c) => acc + c.blocks.length, 0);
      return `${b.data.title || b.data.slug} · #modal-${b.data.slug} · ${n === 1 ? t("1 módulo") : t("{n} módulos", { n })}`;
    }
  }
}
